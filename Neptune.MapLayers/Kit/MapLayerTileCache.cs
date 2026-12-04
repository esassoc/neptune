using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Neptune.MapLayers.Kit;

/// <summary>An encoded tile, and whether the feature cap cut it short.</summary>
public sealed record CachedTile(byte[] Bytes, bool Truncated);

/// <summary>
/// Encoded tiles kept in memory, so a tile is built from the database once per data version and not once
/// per request. The layer's version is part of the key: when the data changes the old entries are simply
/// never asked for again, and age out. Bounded by total size.
/// </summary>
public sealed class MapLayerTileCache : IDisposable
{
    private readonly MemoryCache? _cache;

    public MapLayerTileCache(IOptions<MapLayerOptions> options)
    {
        var megabytes = options.Value.TileCacheMegabytes;
        _cache = megabytes > 0 ? new MemoryCache(new MemoryCacheOptions { SizeLimit = megabytes * 1024L * 1024L }) : null;
    }

    public bool TryGet(string key, out CachedTile tile)
    {
        tile = null!;
        return _cache != null && _cache.TryGetValue(key, out tile!);
    }

    public void Set(string key, CachedTile tile, TimeSpan lifetime)
    {
        _cache?.Set(key, tile, new MemoryCacheEntryOptions { Size = EntrySize(key, tile), AbsoluteExpirationRelativeToNow = lifetime });
    }

    // Tiles being built right now, by key, so requests that arrive together share one build.
    private readonly ConcurrentDictionary<string, Lazy<Task<CachedTile>>> _building = new();

    /// <summary>
    /// The tile under a key: from memory when it is there, and otherwise built, kept and returned. Callers
    /// asking for the same missing tile at the same time wait for one build instead of each making their
    /// own. The second value is true when the tile came from memory.
    /// </summary>
    /// <param name="key">The tile's cache key.</param>
    /// <param name="lifetime">How long a built tile is kept.</param>
    /// <param name="build">Builds the tile. It is shared, so it must not depend on one caller's request being alive.</param>
    /// <param name="cancellationToken">Stops this caller waiting. The build carries on for the others.</param>
    public async Task<(CachedTile Tile, bool FromMemory)> GetOrBuildAsync(string key, TimeSpan lifetime, Func<Task<CachedTile>> build,
        CancellationToken cancellationToken)
    {
        if (TryGet(key, out var cached))
        {
            return (cached, true);
        }

        var shared = _building.GetOrAdd(key, _ => new Lazy<Task<CachedTile>>(() => BuildAndKeepAsync(key, lifetime, build)));
        return (await shared.Value.WaitAsync(cancellationToken), false);
    }

    private async Task<CachedTile> BuildAndKeepAsync(string key, TimeSpan lifetime, Func<Task<CachedTile>> build)
    {
        try
        {
            // Yield first, so the entry is in the dictionary before a build that finishes at once removes it.
            await Task.Yield();

            // A request can miss the cache while another's build is finishing, and get here just after that
            // build has kept its tile and left. Looking once more saves building the tile a second time.
            if (TryGet(key, out var builtMeanwhile))
            {
                return builtMeanwhile;
            }

            var tile = await build();
            Set(key, tile, lifetime);
            return tile;
        }
        finally
        {
            // A failed build is not kept either: the next request tries again.
            _building.TryRemove(key, out _);
        }
    }

    /// <summary>
    /// What an entry is counted as against the size limit: the tile, the key (two bytes a character) and
    /// an allowance for bookkeeping. The key is counted because it carries request text, so a flood of
    /// empty tiles under long keys is still bounded by the limit.
    /// </summary>
    public static long EntrySize(string key, CachedTile tile) => tile.Bytes.Length + key.Length * 2L + 256;

    /// <summary>
    /// The part of a cache key that comes from the request's filters. A long filter (a list of ids, say)
    /// is replaced by its hash, so no key is longer than a short filter's.
    /// </summary>
    public static string FilterKey(string filterQuery) => filterQuery.Length <= MaxFilterKeyLength
        ? filterQuery
        : "#" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(filterQuery)));

    public const int MaxFilterKeyLength = 128;

    public void Dispose() => _cache?.Dispose();
}
