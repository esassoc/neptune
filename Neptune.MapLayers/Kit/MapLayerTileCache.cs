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
