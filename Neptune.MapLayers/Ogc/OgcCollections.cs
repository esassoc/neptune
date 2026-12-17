using System.Collections.Concurrent;
using System.Text;
using Microsoft.Extensions.Logging;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Geometries;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// What is published to outside consumers, each as an OGC collection: the registry's layers whose entry
/// lists <see cref="MapLayer.PublicAttributes"/>, and the host's own collections of views no map draws
/// (<see cref="OgcFeaturesOptions.Collections"/>). A collection's columns, and its id, are all it ever serves.
/// </summary>
public sealed class OgcCollections
{
    private readonly Dictionary<string, OgcCollection> _byID;

    public OgcCollections(MapLayerRegistry registry, Microsoft.Extensions.Options.IOptions<OgcFeaturesOptions> options)
        : this(registry, options.Value.Collections)
    {
    }

    public OgcCollections(MapLayerRegistry registry, IEnumerable<OgcCollection> additional)
    {
        var additionalList = additional.ToList();

        // An additional collection may not take a map layer's key as its id, published or not: a layer is
        // published through its PublicAttributes, where its access and tenant rules are checked.
        var clash = additionalList.FirstOrDefault(x => registry.TryGet(x.Id, out _));
        if (clash != null)
        {
            throw new InvalidOperationException($"The OGC collection \"{clash.Id}\" has a map layer's key as its id: publish the layer through its PublicAttributes instead.");
        }

        var collections = registry.Layers.Where(IsPublished).Select(OgcCollection.FromMapLayer).Concat(additionalList).ToList();
        _byID = new Dictionary<string, OgcCollection>(StringComparer.OrdinalIgnoreCase);
        foreach (var collection in collections)
        {
            collection.Validate();
            if (!_byID.TryAdd(collection.Id, collection))
            {
                throw new InvalidOperationException($"Two OGC collections have the id \"{collection.Id}\".");
            }
        }

        Published = collections.OrderBy(x => x.Id, StringComparer.Ordinal).ToList();
    }

    /// <summary>The published collections, in the order of their ids.</summary>
    public IReadOnlyList<OgcCollection> Published { get; }

    /// <summary>
    /// A layer is a collection when its entry says what is published, anyone may read it, and it is not
    /// split between tenants: these endpoints take no sign-in and know nothing of tenants.
    /// </summary>
    public static bool IsPublished(MapLayer layer) =>
        layer.PublicAttributes != null && layer.Access is LayerAccess.AnonymousAccess && layer.TenantColumn == null;

    /// <summary>A title made of a key's words: "LandUseBlocks" as "Land Use Blocks".</summary>
    public static string TitleOf(string key)
    {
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

    /// <summary>Finds a published collection by its id in a URL.</summary>
    public bool TryGet(string? collectionId, [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out OgcCollection? collection)
    {
        collection = null;
        return collectionId != null && _byID.TryGetValue(collectionId, out collection);
    }
}

/// <summary>
/// The box around each published collection, worked out once for each version of the map layer's data it
/// follows (<see cref="OgcCollection.VersionKey"/>), or once an hour for a collection that follows none. A
/// collection whose box can't be read (the database is away, the statement runs out of time) is served
/// without one, and asked about again after a minute. Reading a box takes in the whole view, so one request
/// reads it for each collection at a time and the requests that arrive meanwhile wait for that answer.
/// </summary>
public sealed class OgcCollectionExtents
{
    private static readonly TimeSpan RetryAfterFailure = TimeSpan.FromMinutes(1);

    private sealed record Entry(long? Version, Envelope? Box, DateTimeOffset RetryAt);

    private readonly Func<OgcCollection, CancellationToken, Task<Envelope?>> _readExtent;
    private readonly Func<OgcCollection, CancellationToken, Task<long>> _readVersion;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<OgcCollectionExtents> _logger;

    private readonly ConcurrentDictionary<string, Entry> _entries = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _reads = new();

    public OgcCollectionExtents(MapLayerReader reader, MapLayerVersions versions, TimeProvider timeProvider, ILogger<OgcCollectionExtents> logger)
        : this(reader.ReadExtentAsync, async (collection, cancellationToken) => collection.VersionKey is { } key
            ? (await versions.GetAsync(key, cancellationToken)).Version
            : HourVersion(timeProvider), timeProvider, logger)
    {
    }

    /// <summary>The version of a collection that follows no map layer: the hour, so its box is read again every hour.</summary>
    public static long HourVersion(TimeProvider timeProvider) => timeProvider.GetUtcNow().ToUnixTimeSeconds() / 3600;

    /// <summary>For a caller that reads a collection's box and version some other way; a test counts the reads with it.</summary>
    public OgcCollectionExtents(Func<OgcCollection, CancellationToken, Task<Envelope?>> readExtent, Func<OgcCollection, CancellationToken, Task<long>> readVersion,
        TimeProvider timeProvider, ILogger<OgcCollectionExtents> logger)
    {
        _readExtent = readExtent;
        _readVersion = readVersion;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    public async Task<Envelope?> GetAsync(OgcCollection layer, CancellationToken cancellationToken)
    {
        // A failed read is not tried again straight away: every request for the collection would wait on it.
        if (IsWaitingToRetry(layer.Id))
        {
            return null;
        }

        long version;
        try
        {
            version = await _readVersion(layer, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            return Failed(layer, exception);
        }

        if (TryGetBox(layer.Id, version, out var box))
        {
            return box;
        }

        var read = _reads.GetOrAdd(layer.Id, _ => new SemaphoreSlim(1, 1));
        await read.WaitAsync(cancellationToken);
        try
        {
            // While this request waited, another may have read the box, or failed to.
            if (TryGetBox(layer.Id, version, out box))
            {
                return box;
            }

            if (IsWaitingToRetry(layer.Id))
            {
                return null;
            }

            try
            {
                box = await _readExtent(layer, cancellationToken);
                _entries[layer.Id] = new Entry(version, box, default);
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
    private bool TryGetBox(string key, long version, out Envelope? box)
    {
        if (_entries.TryGetValue(key, out var entry) && entry.Version >= version)
        {
            box = entry.Box;
            return true;
        }

        box = null;
        return false;
    }

    private bool IsWaitingToRetry(string key) =>
        _entries.TryGetValue(key, out var entry) && entry.Version == null && _timeProvider.GetUtcNow() < entry.RetryAt;

    private Envelope? Failed(OgcCollection layer, Exception exception)
    {
        _logger.LogWarning(exception, "OGC collection {CollectionID}: could not read its extent; it is served without one.", layer.Id);
        _entries[layer.Id] = new Entry(null, null, _timeProvider.GetUtcNow() + RetryAfterFailure);
        return null;
    }
}
