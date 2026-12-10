using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Serves every registered map layer: vector tiles, whole features as GeoJSON, and built PMTiles files.
/// The endpoints are generic. Adding a layer means a registry entry, not a new action.
/// </summary>
[ApiController]
[Route("map-layers")]
[AllowAnonymous] // Each action checks the layer's own Access, which every registry entry must state.
public class MapLayersController(
    MapLayerRegistry registry,
    MapLayerReader reader,
    MapLayerVersions versions,
    IMapLayerFileStore fileStore,
    MapLayerTileCache tileCache,
    IOptions<MapLayerOptions> options) : ControllerBase
{
    public const string VectorTileContentType = "application/vnd.mapbox-vector-tile";
    public const string GeoJsonContentType = "application/json";
    public const string TruncatedHeader = "X-Map-Layer-Truncated";

    private const string VersionParameter = "v";
    public const string CacheHeader = "X-Map-Layer-Cache";
    private const string CurrentVersionCacheControl = "public, max-age=86400, immutable";
    private const string OtherVersionCacheControl = "public, max-age=30";
    private const string PmtilesCacheControl = "public, max-age=31536000, immutable";

    /// <summary>The layers the map can add, with each one's current version and URLs.</summary>
    [HttpGet]
    public async Task<ActionResult<MapLayerManifestDto>> GetManifest(CancellationToken cancellationToken)
    {
        var allVersions = await versions.GetAllAsync(cancellationToken);
        var manifest = new MapLayerManifestDto();
        foreach (var layer in registry.Layers.Where(CallerMayRead).OrderBy(x => x.Key.ToString()))
        {
            var version = allVersions.GetValueOrDefault(layer.Key);
            var servedAsPmtiles = layer.Serving == ServingMode.Pmtiles && version.HasCurrentPmtiles;
            var key = layer.Key.ToString();
            var versionText = version.Version.ToString(CultureInfo.InvariantCulture);
            manifest.Layers.Add(new MapLayerManifestItemDto
            {
                Key = layer.Key,
                SourceLayer = layer.SourceLayerName,
                Refresh = layer.Refresh,
                Serving = servedAsPmtiles ? ServingMode.Pmtiles : ServingMode.Tiles,
                Version = version.Version,
                MinZoom = layer.MinZoom,
                MaxZoom = layer.MaxZoom,
                IDAttribute = layer.IDColumn,
                TilesUrl = $"map-layers/{key}/tiles/{{z}}/{{x}}/{{y}}.pbf?{VersionParameter}={versionText}",
                PmtilesUrl = servedAsPmtiles ? $"map-layers/{key}/pmtiles?{VersionParameter}={versionText}" : null,
            });
        }

        // Always asked for afresh: it is how a map learns a layer's version moved, and it costs one
        // briefly-cached read of a small table.
        Response.Headers.CacheControl = "no-cache";
        return Ok(manifest);
    }

    /// <summary>
    /// One vector tile of a layer. Empty tiles, and tiles below the layer's minimum zoom, return 204.
    /// A tile above the layer's maximum zoom is a 400: the map magnifies the maximum zoom's tiles instead.
    /// </summary>
    // Declared for the API description only. [Produces] would also force that content type onto the 400
    // responses, which then fail content negotiation and go out as 406.
    [HttpGet("{layerKey}/tiles/{z:int}/{x:int}/{y:int}.pbf")]
    [ProducesResponseType(typeof(FileContentResult), StatusCodes.Status200OK, VectorTileContentType)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(string), StatusCodes.Status400BadRequest, "text/plain")]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetTile([FromRoute] string layerKey, [FromRoute] int z, [FromRoute] int x, [FromRoute] int y,
        CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        if (!VectorTileEncoder.IsValidTile(z, x, y))
        {
            return BadRequest("Not a valid z/x/y tile.");
        }

        if (!MapLayerFilterBinder.TryBind(Request.Query, layer, [VersionParameter], out var filters, out var error))
        {
            return BadRequest(error);
        }

        // A map never asks above a layer's highest zoom: it magnifies the tiles it has from there. Building
        // one would be a database read and a cache entry for a tile nobody draws.
        if (z > layer.MaxZoom)
        {
            return BadRequest($"{layer.Key} has tiles up to zoom {layer.MaxZoom.ToString(CultureInfo.InvariantCulture)}. Beyond that, magnify those.");
        }

        var current = await versions.GetAsync(layer.Key, cancellationToken);
        Response.Headers.CacheControl = TileCacheControl(layer, current.Version);
        if (z < layer.MinZoom)
        {
            return NoContent();
        }

        // The data version is part of the key, so a tile is built once per version however many people ask,
        // including people who ask for it at the same moment: they wait for the one build.
        var cacheKey = $"{layer.Key}|{current.Version.ToString(CultureInfo.InvariantCulture)}|{z}/{x}/{y}|{MapLayerTileCache.FilterKey(FilterQuery())}";
        var lifetime = layer.Refresh == RefreshPattern.Live ? TimeSpan.FromSeconds(options.Value.LiveTileCacheSeconds) : TimeSpan.FromDays(1);
        var (tile, fromMemory) = await tileCache.GetOrBuildAsync(cacheKey, lifetime, async () =>
        {
            // Not this request's cancellation token: other requests may be waiting on the same build, and
            // the tile is worth keeping even if the first to ask has gone. The command timeout bounds it.
            var result = await reader.ReadTileAsync(layer, z, x, y, filters, CancellationToken.None);

            // Tiles at the layer's highest zoom keep full detail, because the map magnifies them from there on.
            // A layer can say how hard its own zoomed-out tiles are simplified.
            var lowerZoomTolerance = layer.UsesOverviewAt(z)
                ? layer.Overview!.SimplifyToleranceInTileUnits ?? options.Value.LowerZoomSimplifyToleranceInTileUnits
                : options.Value.LowerZoomSimplifyToleranceInTileUnits;
            var tolerance = z < layer.MaxZoom ? lowerZoomTolerance : 0.5;
            var mergePoints = layer.UsesOverviewAt(z) ? options.Value.OverviewPointMergeInTileUnits : 0;
            return new CachedTile(VectorTileEncoder.Encode(z, x, y, layer.SourceLayerName, result.Features, tolerance, mergePoints), result.Truncated);
        }, cancellationToken);
        Response.Headers[CacheHeader] = fromMemory ? "hit" : "miss";

        if (tile.Truncated)
        {
            Response.Headers[TruncatedHeader] = "true";
        }

        return tile.Bytes.Length == 0 ? NoContent() : File(tile.Bytes, VectorTileContentType);
    }

    // The request's filter parameters in a fixed order, so the same filters always make the same cache key.
    private string FilterQuery() => string.Join("&", Request.Query
        .Where(x => !string.Equals(x.Key, VersionParameter, StringComparison.OrdinalIgnoreCase))
        .OrderBy(x => x.Key, StringComparer.OrdinalIgnoreCase)
        .Select(x => $"{x.Key.ToLowerInvariant()}={x.Value}"));

    /// <summary>Whole features by id, as GeoJSON. Use it for highlighting, zooming to and editing a feature.</summary>
    // The response type on this and the three actions below is declared for the API description only.
    // Left to the return type, the description shows a bare list of features, and so does a generated client.
    [HttpGet("{layerKey}/features")]
    [ProducesResponseType(typeof(MapLayerFeatureCollectionDto), StatusCodes.Status200OK, GeoJsonContentType)]
    public async Task<ActionResult<FeatureCollection>> GetFeatures([FromRoute] string layerKey, [FromQuery] string ids,
        CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        if (!MapLayerFilterBinder.TryParseIntList(ids, nameof(ids), out var idList, out var error))
        {
            return BadRequest(error);
        }

        return await FeaturesAsync(layer, idList, cancellationToken);
    }

    /// <summary>Whole features by id, for lists too long for a query string.</summary>
    [HttpPost("{layerKey}/features")]
    [ProducesResponseType(typeof(MapLayerFeatureCollectionDto), StatusCodes.Status200OK, GeoJsonContentType)]
    public async Task<ActionResult<FeatureCollection>> PostFeatures([FromRoute] string layerKey, [FromBody] MapLayerFeatureIDsDto request,
        CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        var idList = (request?.IDs ?? []).Distinct().ToList();
        if (idList.Count == 0 || idList.Count > MapLayerFilterBinder.MaxListLength)
        {
            return BadRequest($"Send between 1 and {MapLayerFilterBinder.MaxListLength} ids.");
        }

        return await FeaturesAsync(layer, idList, cancellationToken);
    }

    /// <summary>Whole features under a point, as GeoJSON.</summary>
    [HttpGet("{layerKey}/at")]
    [ProducesResponseType(typeof(MapLayerFeatureCollectionDto), StatusCodes.Status200OK, GeoJsonContentType)]
    public async Task<ActionResult<FeatureCollection>> GetFeaturesAt([FromRoute] string layerKey, [FromQuery] double? longitude,
        [FromQuery] double? latitude, CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        if (longitude is not (>= -180 and <= 180) || latitude is not (>= -90 and <= 90))
        {
            return BadRequest("longitude must be between -180 and 180, and latitude between -90 and 90.");
        }

        if (!MapLayerFilterBinder.TryBind(Request.Query, layer, [nameof(longitude), nameof(latitude)], out var filters, out var error))
        {
            return BadRequest(error);
        }

        var result = await reader.ReadAtAsync(layer, longitude.Value, latitude.Value, filters, cancellationToken);
        return ToFeatureCollection(result);
    }

    /// <summary>Whole features meeting a box given as <c>west,south,east,north</c>, as GeoJSON.</summary>
    [HttpGet("{layerKey}/in")]
    [ProducesResponseType(typeof(MapLayerFeatureCollectionDto), StatusCodes.Status200OK, GeoJsonContentType)]
    public async Task<ActionResult<FeatureCollection>> GetFeaturesIn([FromRoute] string layerKey, [FromQuery] string bbox,
        CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        if (!TryParseBox(bbox, out var box, out var error))
        {
            return BadRequest(error);
        }

        if (!MapLayerFilterBinder.TryBind(Request.Query, layer, [nameof(bbox)], out var filters, out error))
        {
            return BadRequest(error);
        }

        var result = await reader.ReadInBoxAsync(layer, box, filters, cancellationToken);
        return ToFeatureCollection(result);
    }

    /// <summary>The PMTiles file built for a version of a layer. Supports byte-range requests.</summary>
    [HttpGet("{layerKey}/pmtiles")]
    [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK, MapLayerFiles.ContentType)]
    [ProducesResponseType(StatusCodes.Status206PartialContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetPmtiles([FromRoute] string layerKey, [FromQuery(Name = VersionParameter)] long? v,
        CancellationToken cancellationToken)
    {
        if (!TryGetLayer(layerKey, out var layer, out var failure))
        {
            return failure!;
        }

        if (layer.Serving != ServingMode.Pmtiles)
        {
            return NotFound();
        }

        var version = await versions.GetAsync(layer.Key, cancellationToken);
        var requested = v ?? version.PmtilesVersion;
        if (!requested.HasValue || requested.Value < 1)
        {
            return NotFound();
        }

        var file = await fileStore.OpenReadAsync(layer.Key, requested.Value, cancellationToken);
        if (file == null)
        {
            return NotFound();
        }

        // The URL carries the version, so a given URL always names the same bytes.
        Response.Headers.CacheControl = PmtilesCacheControl;
        var entityTag = new EntityTagHeaderValue($"\"{layer.Key}-{requested.Value.ToString(CultureInfo.InvariantCulture)}\"");
        return File(file.Content, MapLayerFiles.ContentType, file.LastModified, entityTag, enableRangeProcessing: true);
    }

    private async Task<ActionResult<FeatureCollection>> FeaturesAsync(MapLayer layer, List<int> ids, CancellationToken cancellationToken)
    {
        var result = await reader.ReadByIDsAsync(layer, ids, cancellationToken);
        return ToFeatureCollection(result);
    }

    private ActionResult<FeatureCollection> ToFeatureCollection(MapLayerReadResult result)
    {
        if (result.Truncated)
        {
            Response.Headers[TruncatedHeader] = "true";
        }

        Response.Headers.CacheControl = "no-cache";
        var collection = new FeatureCollection();
        foreach (var feature in result.Features)
        {
            collection.Add(feature);
        }

        // Serialized here, with the kit's own settings, so the output doesn't depend on how the host
        // application configured JSON.
        return Content(MapLayerGeoJson.Serialize(collection), GeoJsonContentType);
    }

    private string TileCacheControl(MapLayer layer, long currentVersion)
    {
        // Long-lived only when the URL names the version the data is at now. A URL with no version, or an
        // old one, could otherwise pin stale tiles in a browser.
        var requested = Request.Query.TryGetValue(VersionParameter, out var value)
                        && long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : (long?)null;
        if (requested != currentVersion)
        {
            return OtherVersionCacheControl;
        }

        // A live-edited layer's version is raised by the code that saves an edit. The cap on how long its
        // tiles are reused is what limits the damage if some write path forgets to.
        return layer.Refresh == RefreshPattern.Live
            ? $"public, max-age={options.Value.LiveTileCacheSeconds.ToString(CultureInfo.InvariantCulture)}"
            : CurrentVersionCacheControl;
    }

    private bool TryGetLayer(string layerKey, out MapLayer layer, out ActionResult? failure)
    {
        failure = null;
        if (!registry.TryGet(layerKey, out layer))
        {
            failure = NotFound();
            return false;
        }

        if (!CallerMayRead(layer))
        {
            failure = User.Identity?.IsAuthenticated == true ? Forbid() : Unauthorized();
            return false;
        }

        return true;
    }

    private bool CallerMayRead(MapLayer layer) => layer.Access switch
    {
        LayerAccess.AnonymousAccess => true,
        LayerAccess.AuthenticatedAccess => User.Identity?.IsAuthenticated == true,
        _ => false,
    };

    private bool TryParseBox(string? bbox, out Envelope box, out string? error)
    {
        box = new Envelope();
        error = "bbox must be west,south,east,north in degrees.";
        var parts = (bbox ?? "").Split(',');
        if (parts.Length != 4)
        {
            return false;
        }

        var numbers = new double[4];
        for (var i = 0; i < 4; i++)
        {
            // TryParse reads "NaN", and every comparison below is false for it, so it is turned away here.
            if (!double.TryParse(parts[i], NumberStyles.Float, CultureInfo.InvariantCulture, out numbers[i]) || !double.IsFinite(numbers[i]))
            {
                return false;
            }
        }

        var (west, south, east, north) = (numbers[0], numbers[1], numbers[2], numbers[3]);
        if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north)
        {
            return false;
        }

        var limit = options.Value.MaxBboxDegrees;
        if (east - west > limit || north - south > limit)
        {
            error = $"bbox may be at most {limit.ToString(CultureInfo.InvariantCulture)} degrees on a side.";
            return false;
        }

        box = new Envelope(west, east, south, north);
        error = null;
        return true;
    }
}
