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
        // The size counts the key and bookkeeping too, so a flood of empty tiles is still bounded.
        _cache?.Set(key, tile, new MemoryCacheEntryOptions { Size = tile.Bytes.Length + 256, AbsoluteExpirationRelativeToNow = lifetime });
    }

    public void Dispose() => _cache?.Dispose();
}
