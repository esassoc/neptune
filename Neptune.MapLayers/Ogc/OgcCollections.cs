using System.Collections.Concurrent;
using System.Text;
using Microsoft.Extensions.Logging;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Geometries;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// The registry's layers that are published to outside consumers, each as an OGC collection. A layer is
/// published only when its entry lists <see cref="MapLayer.PublicAttributes"/>; those columns, and the
/// layer's id, are all a collection ever serves.
/// </summary>
public sealed class OgcCollections(MapLayerRegistry registry)
{
    /// <summary>The published layers, in the order of their ids.</summary>
    public IReadOnlyList<MapLayer> Published { get; } =
        registry.Layers.Where(IsPublished).OrderBy(x => x.Key.ToString(), StringComparer.Ordinal).ToList();

    /// <summary>
    /// A layer is a collection when its entry says what is published, anyone may read it, and it is not
    /// split between tenants: these endpoints take no sign-in and know nothing of tenants.
    /// </summary>
    public static bool IsPublished(MapLayer layer) =>
        layer.PublicAttributes != null && layer.Access is LayerAccess.AnonymousAccess && layer.TenantColumn == null;

    /// <summary>A collection's id in a URL: the layer's key.</summary>
    public static string IdOf(MapLayer layer) => layer.Key.ToString();

    /// <summary>A collection's title: the layer's key as words, "LandUseBlocks" as "Land Use Blocks".</summary>
    public static string TitleOf(MapLayer layer)
    {
        var key = layer.Key.ToString();
        var title = new StringBuilder(key.Length + 4);
        for (var i = 0; i < key.Length; i++)
        {
            // A new word starts at a capital that follows a lower-case letter, or that ends a run of capitals ("BMPPins" as "BMP Pins").
            var startsWord = i > 0 && char.IsUpper(key[i])
                             && (char.IsLower(key[i - 1]) || (i + 1 < key.Length && char.IsLower(key[i + 1])));
            if (startsWord)
            {
                title.Append(' ');
            }

            title.Append(key[i]);
        }

        return title.ToString();
    }

    /// <summary>Finds a published layer by the collection id in a URL.</summary>
    public bool TryGet(string? collectionId, out MapLayer layer) => registry.TryGet(collectionId, out layer) && IsPublished(layer);
}

/// <summary>
/// The box around each published layer, worked out once for each version of the layer's data. A layer
/// whose box can't be read (the database is away, the statement runs out of time) is served without one,
/// and asked about again after a minute. Reading a box takes in the whole layer, so one request reads it
/// for each layer at a time and the requests that arrive meanwhile wait for that answer.
/// </summary>
public sealed class OgcCollectionExtents
{
    private static readonly TimeSpan RetryAfterFailure = TimeSpan.FromMinutes(1);

    private sealed record Entry(long? Version, Envelope? Box, DateTimeOffset RetryAt);

    private readonly Func<MapLayer, CancellationToken, Task<Envelope?>> _readExtent;
    private readonly Func<MapLayerKey, CancellationToken, Task<long>> _readVersion;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<OgcCollectionExtents> _logger;

    private readonly ConcurrentDictionary<MapLayerKey, Entry> _entries = new();
    private readonly ConcurrentDictionary<MapLayerKey, SemaphoreSlim> _reads = new();

    public OgcCollectionExtents(MapLayerReader reader, MapLayerVersions versions, TimeProvider timeProvider, ILogger<OgcCollectionExtents> logger)
        : this(reader.ReadExtentAsync, async (key, cancellationToken) => (await versions.GetAsync(key, cancellationToken)).Version, timeProvider, logger)
    {
    }

    /// <summary>For a caller that reads a layer's box and version some other way; a test counts the reads with it.</summary>
    public OgcCollectionExtents(Func<MapLayer, CancellationToken, Task<Envelope?>> readExtent, Func<MapLayerKey, CancellationToken, Task<long>> readVersion,
        TimeProvider timeProvider, ILogger<OgcCollectionExtents> logger)
    {
        _readExtent = readExtent;
        _readVersion = readVersion;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    public async Task<Envelope?> GetAsync(MapLayer layer, CancellationToken cancellationToken)
    {
        // A failed read is not tried again straight away: every request for the collection would wait on it.
        if (IsWaitingToRetry(layer.Key))
        {
            return null;
        }

        long version;
        try
        {
            version = await _readVersion(layer.Key, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            return Failed(layer, exception);
        }

        if (TryGetBox(layer.Key, version, out var box))
        {
            return box;
        }

        var read = _reads.GetOrAdd(layer.Key, _ => new SemaphoreSlim(1, 1));
        await read.WaitAsync(cancellationToken);
        try
        {
            // While this request waited, another may have read the box, or failed to.
            if (TryGetBox(layer.Key, version, out box))
            {
                return box;
            }

            if (IsWaitingToRetry(layer.Key))
            {
                return null;
            }

            try
            {
                box = await _readExtent(layer, cancellationToken);
                _entries[layer.Key] = new Entry(version, box, default);
                return box;
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                return Failed(layer, exception);
            }
        }
        finally
        {
            read.Release();
        }
    }

    // Versions only go up, so a box read for a later version than this request saw is the newer answer.
    private bool TryGetBox(MapLayerKey key, long version, out Envelope? box)
    {
        if (_entries.TryGetValue(key, out var entry) && entry.Version >= version)
        {
            box = entry.Box;
            return true;
        }

        box = null;
        return false;
    }

    private bool IsWaitingToRetry(MapLayerKey key) =>
        _entries.TryGetValue(key, out var entry) && entry.Version == null && _timeProvider.GetUtcNow() < entry.RetryAt;

    private Envelope? Failed(MapLayer layer, Exception exception)
    {
        _logger.LogWarning(exception, "Map layer {MapLayerKey}: could not read the layer's extent; its collection is served without one.", layer.Key);
        _entries[layer.Key] = new Entry(null, null, _timeProvider.GetUtcNow() + RetryAfterFailure);
        return null;
    }
}
