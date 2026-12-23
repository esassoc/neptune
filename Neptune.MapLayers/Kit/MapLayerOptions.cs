using Microsoft.AspNetCore.Http;

namespace Neptune.MapLayers.Kit;

/// <summary>Settings the host application supplies to the map-layer kit.</summary>
public sealed class MapLayerOptions
{
    /// <summary>
    /// The connection the kit reads layers with. It is the kit's own, separate from the application's main
    /// connection, so it can be opened as a principal that may only read the map-layer views.
    /// </summary>
    public string ConnectionString { get; set; } = "";

    /// <summary>
    /// Refuse to read when <see cref="ConnectionString"/> signs in as a principal that can change data
    /// (a member of db_owner, db_datawriter and the like). Set it wherever the endpoints are public; leave
    /// it off for local development, where the kit shares the application's connection.
    /// </summary>
    public bool RequireReadOnlyConnection { get; set; }

    /// <summary>Seconds a single layer query may run before it is cancelled.</summary>
    public int CommandTimeoutSeconds { get; set; } = 20;

    /// <summary>Most features one tile may hold. A tile that hits the cap is flagged as truncated.</summary>
    public int MaxFeaturesPerTile { get; set; } = 20000;

    /// <summary>Most features one GeoJSON response may hold.</summary>
    public int MaxFeaturesPerResponse { get; set; } = 2000;

    /// <summary>Largest box, in degrees on a side, the bbox endpoint accepts.</summary>
    public double MaxBboxDegrees { get; set; } = 0.25;

    /// <summary>
    /// How far outlines may be simplified in tiles below a layer's highest zoom, in tile-grid units
    /// (8 to a screen pixel). The default is a quarter of a pixel.
    /// </summary>
    public double LowerZoomSimplifyToleranceInTileUnits { get; set; } = 2;

    /// <summary>
    /// For layers with an overview: dots standing in for small shapes are merged when they share
    /// attributes and fall in the same square of this many tile-grid units (16 is two screen pixels).
    /// </summary>
    public double OverviewPointMergeInTileUnits { get; set; } = 16;

    /// <summary>
    /// Seconds the data versions are cached in process. A change made by another process (a job host, a
    /// second replica) shows up after at most this long.
    /// </summary>
    public int VersionCacheSeconds { get; set; } = 5;

    /// <summary>Memory given to encoded tiles, in megabytes. Zero turns the tile cache off.</summary>
    public int TileCacheMegabytes { get; set; } = 64;

    /// <summary>
    /// Seconds a tile of a live-edited layer may be reused, by the browser and by the tile cache, under
    /// the version it was built for. This bounds how long a change that failed to raise the layer's
    /// version could stay invisible.
    /// </summary>
    public int LiveTileCacheSeconds { get; set; } = 300;

    /// <summary>
    /// The rows of a layer the caller may read, for layers whose rows the host limits by caller (each user's
    /// own jurisdictions, say). Return null for a layer read whole by anyone its <see cref="LayerAccess"/>
    /// lets in. Called for every request to a layer, so it should be quick: cache what it looks up.
    ///
    /// A limited layer's tiles, features and files are read through the scope; its tile URLs carry the
    /// scope's <see cref="MapLayerScope.UrlToken"/>; a browser may keep its responses but no shared cache
    /// may; and its PMTiles file, which holds every row, goes only to a caller whose scope is
    /// <see cref="MapLayerScope.Everything"/>. Unset, no layer is limited.
    /// </summary>
    public Func<HttpContext, MapLayer, CancellationToken, Task<MapLayerScope?>>? ResolveScope { get; set; }
}
