using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Features;
using NetTopologySuite.IO.VectorTiles.Mapbox;

namespace Neptune.Tests;

/// <summary>
/// The map-layer endpoints against a real database: tiles, GeoJSON lookups, cache headers, the layer
/// version table and the read-only database role. Reads only, except where a test opens a transaction
/// and rolls it back.
/// </summary>
[TestClass]
public class MapLayerEndpointTests
{
    private sealed record KnownDelineation(int DelineationID, int? StormwaterJurisdictionID, double Longitude, double Latitude);

    private static KnownDelineation? _known;
    private string _tileFolder = null!;

    [ClassInitialize]
    public static void FindADelineation(TestContext _)
    {
        // A point guaranteed to lie on the shape (a centroid can fall outside a concave one).
        using var connection = new SqlConnection(TestDatabase.ConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            select top 1 DelineationID, StormwaterJurisdictionID,
                   DelineationGeometry.STPointOnSurface().STX, DelineationGeometry.STPointOnSurface().STY
            from dbo.vMapLayerDelineation
            where DelineationGeometry.STGeometryType() in ('Polygon', 'MultiPolygon') and DelineationGeometry.STArea() > 1e-9
            order by DelineationID
            """;
        using var reader = command.ExecuteReader();
        if (reader.Read())
        {
            _known = new KnownDelineation(reader.GetInt32(0), reader.IsDBNull(1) ? null : reader.GetInt32(1), reader.GetDouble(2), reader.GetDouble(3));
        }
    }

    [TestInitialize]
    public void Setup()
    {
        _tileFolder = Path.Combine(Path.GetTempPath(), "neptune-map-layer-tests", Guid.NewGuid().ToString("N"));
    }

    [TestCleanup]
    public void Cleanup()
    {
        if (Directory.Exists(_tileFolder))
        {
            Directory.Delete(_tileFolder, recursive: true);
        }
    }

    private static KnownDelineation Known()
    {
        if (_known == null)
        {
            Assert.Inconclusive("This database has no delineations to test against.");
        }

        return _known!;
    }

    private MapLayersController Controller(string queryString = "", Action<MapLayerOptions>? configure = null, MapLayerTileCache? tileCache = null)
    {
        var mapLayerOptions = new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString };
        configure?.Invoke(mapLayerOptions);
        var options = Options.Create(mapLayerOptions);
        var httpContext = new DefaultHttpContext();
        httpContext.Request.QueryString = new QueryString(queryString);
        return new MapLayersController(
            NeptuneMapLayers.CreateRegistry(),
            new MapLayerReader(options, NullLogger<MapLayerReader>.Instance),
            new MapLayerVersions(options, TimeProvider.System),
            new FolderMapLayerFileStore(_tileFolder),
            tileCache ?? new MapLayerTileCache(options),
            new MapLayerPmtilesReader(new FolderMapLayerFileStore(_tileFolder)),
            options)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext },
        };
    }

    private static (int X, int Y) TileAt(double longitude, double latitude, int z)
    {
        var tilesPerSide = Math.Pow(2, z);
        var x = (int)Math.Floor((longitude + 180d) / 360d * tilesPerSide);
        var latitudeRadians = latitude * Math.PI / 180d;
        var y = (int)Math.Floor((1d - Math.Log(Math.Tan(latitudeRadians) + 1d / Math.Cos(latitudeRadians)) / Math.PI) / 2d * tilesPerSide);
        return (x, y);
    }

    private static List<IFeature> DecodeTile(IActionResult result, int z, int x, int y, string layerKey = nameof(MapLayerKey.Delineations))
    {
        var file = (FileContentResult)result;
        Assert.AreEqual(MapLayersController.VectorTileContentType, file.ContentType);
        using var stream = new MemoryStream(file.FileContents);
        var tile = new MapboxTileReader().Read(stream, new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, z), VectorTileEncoder.FeatureIDAttribute);
        Assert.AreEqual(1, tile.Layers.Count);
        Assert.AreEqual(layerKey, tile.Layers[0].Name);
        return tile.Layers[0].Features.ToList();
    }

    private static List<int> IDs(IEnumerable<IFeature> features, string attribute) =>
        features.Select(f => Convert.ToInt32(f.Attributes[attribute])).ToList();

    // ---- tiles ----

    [TestMethod]
    public async Task Tile_HoldsAKnownDelineationWithOnlyTheLayersTileAttributes()
    {
        var known = Known();
        const int z = 14;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var features = DecodeTile(await Controller().GetTile("Delineations", z, x, y, CancellationToken.None), z, x, y);

        CollectionAssert.Contains(IDs(features, "DelineationID"), known.DelineationID);
        var allowed = NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.Delineations).TileAttributes
            .Append(VectorTileEncoder.FeatureIDAttribute).ToHashSet();
        foreach (var name in features.SelectMany(f => f.Attributes.GetNames()).Distinct())
        {
            Assert.IsTrue(allowed.Contains(name), $"\"{name}\" is in the tile but is not a declared tile attribute.");
        }
    }

    [TestMethod]
    public async Task Tile_HonoursADeclaredFilter()
    {
        var known = Known();
        if (known.StormwaterJurisdictionID == null)
        {
            Assert.Inconclusive("The sample delineation has no jurisdiction.");
        }

        const int z = 14;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var matching = await Controller($"?jurisdictionID={known.StormwaterJurisdictionID}").GetTile("Delineations", z, x, y, CancellationToken.None);
        CollectionAssert.Contains(IDs(DecodeTile(matching, z, x, y), "DelineationID"), known.DelineationID);

        var other = await Controller("?jurisdictionID=-1").GetTile("Delineations", z, x, y, CancellationToken.None);
        Assert.IsInstanceOfType<NoContentResult>(other, "No delineation belongs to jurisdiction -1, so the tile is empty.");
    }

    [TestMethod]
    public async Task Tile_UnknownLayerIsNotFound()
    {
        Assert.IsInstanceOfType<NotFoundResult>(await Controller().GetTile("Person", 14, 2817, 6556, CancellationToken.None));
        Assert.IsInstanceOfType<NotFoundResult>(await Controller().GetTile("1", 14, 2817, 6556, CancellationToken.None));
    }

    [TestMethod]
    public async Task Tile_BadTileAddressIsABadRequest()
    {
        Assert.IsInstanceOfType<BadRequestObjectResult>(await Controller().GetTile("Delineations", 2, 4, 0, CancellationToken.None));
        Assert.IsInstanceOfType<BadRequestObjectResult>(await Controller().GetTile("Delineations", 23, 0, 0, CancellationToken.None));
    }

    [TestMethod]
    public async Task Tile_UndeclaredOrMalformedParameterIsABadRequest()
    {
        Assert.IsInstanceOfType<BadRequestObjectResult>(await Controller("?colour=red").GetTile("Delineations", 14, 2817, 6556, CancellationToken.None));
        Assert.IsInstanceOfType<BadRequestObjectResult>(await Controller("?jurisdictionID=1%20or%201=1").GetTile("Delineations", 14, 2817, 6556, CancellationToken.None));
        Assert.IsInstanceOfType<BadRequestObjectResult>(await Controller("?status=Deleted").GetTile("Delineations", 14, 2817, 6556, CancellationToken.None));
    }

    [TestMethod]
    public async Task Tile_BelowTheLayersMinimumZoomIsEmpty()
    {
        var known = Known();
        var minZoom = NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.Delineations).MinZoom;
        var z = minZoom - 1;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        Assert.IsInstanceOfType<NoContentResult>(await Controller().GetTile("Delineations", z, x, y, CancellationToken.None));
    }

    [TestMethod]
    public async Task Tile_FlagsAResultCutShortByTheFeatureCap()
    {
        var known = Known();
        var z = NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.Delineations).MinZoom;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var uncapped = Controller();
        var all = DecodeTile(await uncapped.GetTile("Delineations", z, x, y, CancellationToken.None), z, x, y);
        if (all.Count < 2)
        {
            Assert.Inconclusive("Need a tile with at least two delineations.");
        }

        Assert.IsFalse(uncapped.Response.Headers.ContainsKey(MapLayersController.TruncatedHeader));

        var capped = Controller(configure: o => o.MaxFeaturesPerTile = 1);
        var one = DecodeTile(await capped.GetTile("Delineations", z, x, y, CancellationToken.None), z, x, y);

        Assert.AreEqual(1, one.Count);
        Assert.AreEqual("true", capped.Response.Headers[MapLayersController.TruncatedHeader].ToString());
    }

    [TestMethod]
    public async Task Read_FlagsACutShortResultWhenARowWithoutAShapeWasPassedOver()
    {
        // Transect lines, because many assessment areas have none: two areas without a line and two with
        // one, read with a cap of three. The statement asks for four rows and gets all four, so it cannot
        // tell whether more were waiting, and the result has to be reported as cut short. Only two
        // features are kept, under the cap, whatever order the rows come in, so counting the features
        // kept would never report it.
        var ids = new List<int>();
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = """
                select OnlandVisualTrashAssessmentAreaID from
                    (select top 2 OnlandVisualTrashAssessmentAreaID from dbo.OnlandVisualTrashAssessmentArea
                     where TransectLine4326 is null order by OnlandVisualTrashAssessmentAreaID) withoutLine
                union all
                select OnlandVisualTrashAssessmentAreaID from
                    (select top 2 OnlandVisualTrashAssessmentAreaID from dbo.OnlandVisualTrashAssessmentArea
                     where TransectLine4326 is not null order by OnlandVisualTrashAssessmentAreaID) withLine
                """;
            await using var row = await command.ExecuteReaderAsync();
            while (await row.ReadAsync())
            {
                ids.Add(row.GetInt32(0));
            }
        }

        if (ids.Count < 4)
        {
            Assert.Inconclusive("Need two assessment areas without a transect line and two that have one.");
        }

        var transects = NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.OnlandVisualTrashAssessmentAreas) with
        {
            View = "dbo.OnlandVisualTrashAssessmentArea",
            GeometryColumn = "TransectLine4326",
            TileAttributes = [],
            FeatureAttributes = [],
            Overview = null,
            Where = null,
        };
        var reader = new MapLayerReader(
            Options.Create(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString, MaxFeaturesPerResponse = 3 }),
            NullLogger<MapLayerReader>.Instance);

        var result = await reader.ReadByIDsAsync(transects, ids, CancellationToken.None);

        Assert.AreEqual(2, result.Features.Count);
        Assert.AreEqual(2, result.SkippedRows);
        Assert.IsTrue(result.Truncated, "The statement returned every row it was allowed, so the result is reported as cut short.");
    }

    [TestMethod]
    [DataRow("LandUseBlocks", "StormwaterJurisdictionID", true)]
    [DataRow("WaterQualityManagementPlans", "StormwaterJurisdictionID", true)]
    [DataRow("Delineations", "IsAnalyzedInModelingModule", true)]
    // A unit outside every regional subbasin has none to carry.
    [DataRow("LoadGeneratingUnits", "RegionalSubbasinID", false)]
    [DataRow("TrashGeneratingUnits", "StormwaterJurisdictionID", true)]
    [DataRow("TrashGeneratingUnits", "TrashCaptureStatus", true)]
    // The loading-rate maps colour the dots by these; a unit with no land use block has no rate.
    [DataRow("TrashGeneratingUnits", "CurrentLoadingRate", false)]
    [DataRow("TrashGeneratingUnits", "LoadingRateDelta", false)]
    [DataRow("OnlandVisualTrashAssessmentAreas", "StormwaterJurisdictionID", true)]
    public async Task Tile_ZoomedOutDotsCarryWhatPagesFilterTheLayerBy(string layerKey, string attribute, bool onEveryDot)
    {
        // Pages keep part of a layer by filtering it in the browser: the caller's jurisdictions on the
        // Land Use Block and WQMP lists, the modeled delineations on the modeling maps, one subbasin's
        // units on its own page, one jurisdiction's units and areas on the trash map. A dot without the
        // attribute would be filtered out with the rest.
        var known = Known();
        const int z = 10;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var result = await Controller().GetTile(layerKey, z, x, y, CancellationToken.None);
        if (result is NoContentResult)
        {
            Assert.Inconclusive($"Need a zoomed-out {layerKey} tile with something in it.");
        }

        var features = DecodeTile(result, z, x, y, layerKey);

        var dots = features.Where(f => f.Geometry is NetTopologySuite.Geometries.Point).ToList();
        if (dots.Count == 0)
        {
            Assert.Inconclusive($"Need a zoomed-out {layerKey} tile with shapes small enough to be sent as dots.");
        }

        var carrying = dots.Count(dot => dot.Attributes.Exists(attribute));
        if (onEveryDot)
        {
            Assert.AreEqual(dots.Count, carrying, $"Every {layerKey} dot carries {attribute}.");
        }
        else
        {
            Assert.IsTrue(carrying > 0, $"{layerKey} dots carry {attribute} where the shape has one.");
        }
    }

    [TestMethod]
    public async Task Tile_ZoomedOutSendsSmallDelineationsAsDotsAndLargeOnesAsOutlines()
    {
        var known = Known();
        const int z = 9;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var features = DecodeTile(await Controller().GetTile("Delineations", z, x, y, CancellationToken.None), z, x, y);

        var dots = features.Where(f => f.Geometry is NetTopologySuite.Geometries.Point).ToList();
        var outlines = features.Where(f => f.Geometry is not NetTopologySuite.Geometries.Point).ToList();
        if (dots.Count == 0 || outlines.Count == 0)
        {
            Assert.Inconclusive("Need a county-level tile with both small and large delineations.");
        }

        foreach (var dot in dots)
        {
            CollectionAssert.IsSubsetOf(dot.Attributes.GetNames(), new[] { "DelineationType", "DelineationStatus", "IsAnalyzedInModelingModule" },
                "A dot carries only what colours it and what pages filter it by: no id, so dots on the same spot can be sent once.");
        }

        foreach (var outline in outlines)
        {
            Assert.IsTrue(outline.Attributes.Exists("DelineationID"), "An outline can be clicked, so it keeps its id.");
        }

        // Fewer features than delineations in the area: dots on the same spot were merged.
        var lookup = Controller(configure: o =>
        {
            o.MaxBboxDegrees = 5;
            o.MaxFeaturesPerResponse = 100000;
        });
        var everything = Collection(await lookup.GetFeaturesIn("Delineations", BoxOf(z, x, y), CancellationToken.None));
        Assert.IsTrue(features.Count < everything.Count, $"The tile has {features.Count} features for {everything.Count} delineations in its area.");
    }

    [TestMethod]
    public async Task Tile_ZoomedInSendsEveryDelineationAsAnOutline()
    {
        var known = Known();
        const int z = 14;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);

        var features = DecodeTile(await Controller().GetTile("Delineations", z, x, y, CancellationToken.None), z, x, y);

        Assert.IsFalse(features.Any(f => f.Geometry is NetTopologySuite.Geometries.Point));
        Assert.IsTrue(features.All(f => f.Attributes.Exists("DelineationID")));
    }

    private static string BoxOf(int z, int x, int y)
    {
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);
        return FormattableString.Invariant($"{tile.MinX},{tile.MinY},{tile.MaxX},{tile.MaxY}");
    }

    // ---- cache headers ----

    [TestMethod]
    public async Task Tile_LiveLayerIsCachedForMinutesAtItsCurrentVersionAndBrieflyOtherwise()
    {
        long current;
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            current = await MapLayerVersions.ReadCurrentAsync(connection, MapLayerKey.Delineations);
        }

        var atCurrent = Controller($"?v={current}");
        await atCurrent.GetTile("Delineations", 14, 2817, 6556, CancellationToken.None);
        Assert.AreEqual("public, max-age=300", atCurrent.Response.Headers.CacheControl.ToString(),
            "Bounded, not immutable: a save that failed to raise the version must not be hidden for a day.");

        var atOther = Controller($"?v={current + 1000}");
        await atOther.GetTile("Delineations", 14, 2817, 6556, CancellationToken.None);
        Assert.AreEqual("public, max-age=30", atOther.Response.Headers.CacheControl.ToString());
    }

    [TestMethod]
    public async Task Tile_IsBuiltOncePerVersionAndFilterThenServedFromMemory()
    {
        var known = Known();
        const int z = 14;
        var (x, y) = TileAt(known.Longitude, known.Latitude, z);
        var cache = new MapLayerTileCache(Options.Create(new MapLayerOptions()));

        var first = Controller(tileCache: cache);
        var firstBytes = ((FileContentResult)await first.GetTile("Delineations", z, x, y, CancellationToken.None)).FileContents;
        Assert.AreEqual("miss", first.Response.Headers[MapLayersController.CacheHeader].ToString());

        var second = Controller("?v=7", tileCache: cache);
        var secondBytes = ((FileContentResult)await second.GetTile("Delineations", z, x, y, CancellationToken.None)).FileContents;
        Assert.AreEqual("hit", second.Response.Headers[MapLayersController.CacheHeader].ToString(), "The version in the URL isn't part of what the tile holds.");
        CollectionAssert.AreEqual(firstBytes, secondBytes);

        var filtered = Controller("?status=Verified", tileCache: cache);
        await filtered.GetTile("Delineations", z, x, y, CancellationToken.None);
        Assert.AreEqual("miss", filtered.Response.Headers[MapLayersController.CacheHeader].ToString(), "A different filter is a different tile.");

        var off = new MapLayerTileCache(Options.Create(new MapLayerOptions { TileCacheMegabytes = 0 }));
        await Controller(tileCache: off).GetTile("Delineations", z, x, y, CancellationToken.None);
        var again = Controller(tileCache: off);
        await again.GetTile("Delineations", z, x, y, CancellationToken.None);
        Assert.AreEqual("miss", again.Response.Headers[MapLayersController.CacheHeader].ToString(), "Zero megabytes turns the cache off.");
    }

    [TestMethod]
    [DataRow(MapLayerKey.LoadGeneratingUnits, 12)]
    [DataRow(MapLayerKey.OnlandVisualTrashAssessmentAreas, 12)]
    public async Task ZoomedOutTile_ReadFromStoredColumnsHoldsWhatTheIntersectionTestFinds(MapLayerKey key, int z)
    {
        var fromStoredColumns = NeptuneMapLayers.CreateRegistry().Get(key);
        Assert.IsNotNull(fromStoredColumns.Overview?.StoredShape, "This test is for a layer whose zoomed-out tiles are read from stored columns.");
        var byIntersection = fromStoredColumns with { Overview = fromStoredColumns.Overview! with { StoredShape = null } };

        // The tile that holds the layer's first shape.
        double longitude, latitude;
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = $"select top 1 [{fromStoredColumns.GeometryColumn}].STPointN(1).STX, [{fromStoredColumns.GeometryColumn}].STPointN(1).STY " +
                                  $"from {fromStoredColumns.View} where [{fromStoredColumns.GeometryColumn}] is not null order by [{fromStoredColumns.IDColumn}]";
            await using var row = await command.ExecuteReaderAsync();
            if (!await row.ReadAsync())
            {
                Assert.Inconclusive($"This database has no {key} to test against.");
            }

            (longitude, latitude) = (row.GetDouble(0), row.GetDouble(1));
        }

        var (x, y) = TileAt(longitude, latitude, z);
        var reader = new MapLayerReader(Options.Create(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString }), NullLogger<MapLayerReader>.Instance);
        var stored = await reader.ReadTileAsync(fromStoredColumns, z, x, y, [], CancellationToken.None);
        var intersected = await reader.ReadTileAsync(byIntersection, z, x, y, [], CancellationToken.None);

        HashSet<int> Shapes(MapLayerReadResult result) => result.Features
            .Where(f => f.Geometry is not NetTopologySuite.Geometries.Point)
            .Select(f => Convert.ToInt32(f.Attributes[fromStoredColumns.IDColumn]))
            .ToHashSet();
        var storedShapes = Shapes(stored);
        var intersectedShapes = Shapes(intersected);

        Assert.IsTrue(intersectedShapes.Count > 0, "The tile should hold shapes big enough to draw at this zoom.");
        Assert.IsTrue(intersectedShapes.IsSubsetOf(storedShapes), "Every shape the intersection test finds, the stored columns find too.");
        // A shape's box is a looser test than the shape, so the stored columns can take in a few
        // neighbours whose box reaches the tile. The encoder clips those away.
        Assert.IsTrue(storedShapes.Count <= intersectedShapes.Count * 1.5 + 5,
            $"The stored columns found {storedShapes.Count} shapes against {intersectedShapes.Count}.");
        Assert.AreEqual(intersected.Features.Any(f => f.Geometry is NetTopologySuite.Geometries.Point), stored.Features.Any(f => f.Geometry is NetTopologySuite.Geometries.Point),
            "Shapes too small to draw come back as points either way.");
    }

    [TestMethod]
    public async Task Tile_VersionedLayerIsCachedLongOnlyAtItsCurrentVersion()
    {
        long current;
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            current = await MapLayerVersions.ReadCurrentAsync(connection, MapLayerKey.Parcels);
        }

        var atCurrent = Controller($"?v={current}");
        await atCurrent.GetTile("Parcels", 5, 5, 12, CancellationToken.None);
        StringAssert.Contains(atCurrent.Response.Headers.CacheControl.ToString(), "immutable");

        var atOld = Controller($"?v={current + 1000}");
        await atOld.GetTile("Parcels", 5, 5, 12, CancellationToken.None);
        Assert.AreEqual("public, max-age=30", atOld.Response.Headers.CacheControl.ToString());

        var unversioned = Controller();
        await unversioned.GetTile("Parcels", 5, 5, 12, CancellationToken.None);
        Assert.AreEqual("public, max-age=30", unversioned.Response.Headers.CacheControl.ToString());
    }

    // ---- GeoJSON ----

    private static FeatureCollection Collection(ActionResult<FeatureCollection> result)
    {
        var content = (ContentResult)result.Result!;
        Assert.AreEqual("application/json", content.ContentType);
        return MapLayerGeoJson.Deserialize(content.Content!);
    }

    [TestMethod]
    public async Task Features_ReturnsTheWholeFeatureByID()
    {
        var known = Known();

        var collection = Collection(await Controller().GetFeatures("Delineations", $"{known.DelineationID}", CancellationToken.None));

        Assert.AreEqual(1, collection.Count);
        var feature = collection[0];
        Assert.AreEqual(known.DelineationID, Convert.ToInt32(feature.Attributes["DelineationID"]));
        Assert.AreEqual(4326, feature.Geometry.SRID);
        Assert.IsTrue(feature.Geometry.Area > 0);
        CollectionAssert.AreEquivalent(
            NeptuneMapLayers.CreateRegistry().Get(MapLayerKey.Delineations).FeatureAttributes.ToList(),
            feature.Attributes.GetNames().ToList(),
            "Only the layer's declared feature attributes are returned.");
    }

    [TestMethod]
    public async Task Features_MatchTheShapeTheAPIDescriptionGives()
    {
        // The API description, and so the generated client, takes the response's shape from
        // MapLayerFeatureCollectionDto. The endpoint writes the GeoJSON itself, so check the two agree.
        var known = Known();
        var content = (ContentResult)(await Controller().GetFeatures("Delineations", $"{known.DelineationID}", CancellationToken.None)).Result!;

        var described = JsonSerializer.Deserialize<MapLayerFeatureCollectionDto>(content.Content!)!;

        Assert.AreEqual("FeatureCollection", described.Type);
        Assert.AreEqual(1, described.Features.Count);
        var feature = described.Features[0];
        Assert.AreEqual("Feature", feature.Type);
        Assert.IsNotNull(feature.Geometry);
        Assert.AreEqual(known.DelineationID, ((JsonElement)feature.Properties["DelineationID"]!).GetInt32());
    }

    [TestMethod]
    public void ParcelLayers_ReadableWithoutSigningIn_CarryNoAddress()
    {
        // A parcel's address is read from the signed-in parcel endpoint (GET parcels/{parcelID}), never
        // from a layer anyone can read.
        string[] addressColumns = ["ParcelAddress", "ParcelCityState", "ParcelZipCode"];
        var registry = NeptuneMapLayers.CreateRegistry();

        foreach (var key in new[] { MapLayerKey.Parcels, MapLayerKey.ParcelsWithWaterQualityManagementPlans })
        {
            var layer = registry.Get(key);
            Assert.AreEqual(LayerAccess.Anonymous, layer.Access, $"{key} is expected to be readable without signing in.");
            var served = layer.TileAttributes.Concat(layer.FeatureAttributes).Concat(layer.PublicAttributes ?? []).ToList();
            foreach (var column in addressColumns)
            {
                CollectionAssert.DoesNotContain(served, column, $"{key} must not serve {column}.");
            }
        }
    }

    [TestMethod]
    public async Task Features_PostTakesTheSameIDsInABody()
    {
        var known = Known();

        var collection = Collection(await Controller().PostFeatures("Delineations", new MapLayerFeatureIDsDto { IDs = [known.DelineationID, known.DelineationID] }, CancellationToken.None));

        Assert.AreEqual(1, collection.Count);
    }

    [TestMethod]
    public async Task Features_RejectsBadIDLists()
    {
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeatures("Delineations", "1,two", CancellationToken.None)).Result);
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeatures("Delineations", "", CancellationToken.None)).Result);
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().PostFeatures("Delineations", new MapLayerFeatureIDsDto(), CancellationToken.None)).Result);
        Assert.IsInstanceOfType<NotFoundResult>((await Controller().GetFeatures("Person", "1", CancellationToken.None)).Result);
    }

    [TestMethod]
    public async Task At_FindsTheFeatureUnderAPoint()
    {
        var known = Known();

        var collection = Collection(await Controller().GetFeaturesAt("Delineations", known.Longitude, known.Latitude, CancellationToken.None));

        CollectionAssert.Contains(IDs(collection, "DelineationID"), known.DelineationID);
    }

    [TestMethod]
    public async Task At_RejectsCoordinatesOutOfRange()
    {
        // Latitude and longitude swapped, the mistake the old point lookups made.
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesAt("Delineations", 33.7, -117.8, CancellationToken.None)).Result);
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesAt("Delineations", null, 33.7, CancellationToken.None)).Result);
    }

    [TestMethod]
    public async Task In_FindsFeaturesInASmallBoxAndRejectsALargeOne()
    {
        var known = Known();
        FormattableString small = $"{known.Longitude - 0.001},{known.Latitude - 0.001},{known.Longitude + 0.001},{known.Latitude + 0.001}";
        var bbox = FormattableString.Invariant(small);

        var collection = Collection(await Controller().GetFeaturesIn("Delineations", bbox, CancellationToken.None));
        CollectionAssert.Contains(IDs(collection, "DelineationID"), known.DelineationID);

        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesIn("Delineations", "-119,33,-117,34", CancellationToken.None)).Result);
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesIn("Delineations", "not,a,box", CancellationToken.None)).Result);
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesIn("Delineations", "-117,34,-119,33", CancellationToken.None)).Result);
    }

    [TestMethod]
    [DataRow("NaN,33.7,-117.8,33.8")]
    [DataRow("-117.9,NaN,-117.8,33.8")]
    [DataRow("-117.9,33.7,NaN,33.8")]
    [DataRow("-117.9,33.7,-117.8,NaN")]
    [DataRow("-Infinity,33.7,-117.8,33.8")]
    [DataRow("-117.9,33.7,-117.8,Infinity")]
    public async Task In_RejectsABoxWithANumberThatIsNotFinite(string bbox)
    {
        // "NaN" parses as a number, and every range comparison on it is false.
        Assert.IsInstanceOfType<BadRequestObjectResult>((await Controller().GetFeaturesIn("Delineations", bbox, CancellationToken.None)).Result);
    }

    // ---- manifest and PMTiles ----

    [TestMethod]
    public async Task Manifest_ListsEveryLayerAndOnlyOffersPmtilesWhenAFileIsCurrent()
    {
        var manifest = (MapLayerManifestDto)((OkObjectResult)(await Controller().GetManifest(CancellationToken.None)).Result!).Value!;

        CollectionAssert.AreEquivalent(Enum.GetValues<MapLayerKey>(), manifest.Layers.Select(l => l.Key).ToArray());
        foreach (var layer in manifest.Layers)
        {
            StringAssert.Contains(layer.TilesUrl, $"map-layers/{layer.Key}/tiles/{{z}}/{{x}}/{{y}}.pbf?v={layer.Version}");
            Assert.AreEqual(layer.Serving == ServingMode.Pmtiles, layer.PmtilesUrl != null, $"{layer.Key}: a PMTiles URL is given exactly when the layer is served as PMTiles.");
        }

        var delineations = manifest.Layers.Single(l => l.Key == MapLayerKey.Delineations);
        Assert.AreEqual(ServingMode.Tiles, delineations.Serving);
        Assert.AreEqual("DelineationID", delineations.IDAttribute);
    }

    [TestMethod]
    public async Task Pmtiles_ServesABuiltFileWithRangeSupportAndNothingElse()
    {
        const long version = 424242;
        var store = new FolderMapLayerFileStore(_tileFolder);
        using (var content = new MemoryStream([1, 2, 3, 4, 5, 6, 7, 8]))
        {
            await store.WriteAsync(MapLayerKey.Parcels, version, content, CancellationToken.None);
        }

        var controller = Controller();
        var result = await controller.GetPmtiles("Parcels", version, CancellationToken.None);

        var file = (FileStreamResult)result;
        using (file.FileStream)
        {
            Assert.AreEqual(MapLayerFiles.ContentType, file.ContentType);
            Assert.IsTrue(file.EnableRangeProcessing, "The PMTiles reader fetches byte ranges.");
            Assert.IsTrue(file.FileStream.CanSeek);
            Assert.AreEqual(8, file.FileStream.Length);
            Assert.IsNotNull(file.EntityTag);
            StringAssert.Contains(controller.Response.Headers.CacheControl.ToString(), "immutable");
        }

        Assert.IsInstanceOfType<NotFoundResult>(await Controller().GetPmtiles("Parcels", version + 1, CancellationToken.None), "No file was built for that version.");
        Assert.IsInstanceOfType<NotFoundResult>(await Controller().GetPmtiles("Delineations", version, CancellationToken.None), "Delineations is not a PMTiles layer.");
        Assert.IsInstanceOfType<NotFoundResult>(await Controller().GetPmtiles("Person", version, CancellationToken.None));
    }

    [TestMethod]
    public async Task FileStore_DeletesOnlyOlderVersions()
    {
        var store = new FolderMapLayerFileStore(_tileFolder);
        foreach (var version in new long[] { 1, 2, 3 })
        {
            using var content = new MemoryStream([(byte)version]);
            await store.WriteAsync(MapLayerKey.Parcels, version, content, CancellationToken.None);
        }

        await store.DeleteOlderThanAsync(MapLayerKey.Parcels, keepFromVersion: 2, CancellationToken.None);

        Assert.IsNull(await store.OpenReadAsync(MapLayerKey.Parcels, 1, CancellationToken.None));
        foreach (var kept in new long[] { 2, 3 })
        {
            var file = await store.OpenReadAsync(MapLayerKey.Parcels, kept, CancellationToken.None);
            Assert.IsNotNull(file);
            await file!.Content.DisposeAsync();
        }
    }

    // ---- versions ----

    [TestMethod]
    public async Task Version_BumpGoesUpAndABuiltFileIsCurrentOnlyAtItsOwnVersion()
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync();
        try
        {
            var before = await MapLayerVersions.ReadCurrentAsync(connection, MapLayerKey.Parcels, transaction);

            var first = await MapLayerVersions.BumpAsync(connection, MapLayerKey.Parcels, transaction);
            var second = await MapLayerVersions.BumpAsync(connection, MapLayerKey.Parcels, transaction);

            Assert.IsTrue(first > before);
            Assert.IsTrue(second > first);
            Assert.AreEqual(second, await MapLayerVersions.ReadCurrentAsync(connection, MapLayerKey.Parcels, transaction));

            await MapLayerVersions.RecordPmtilesBuiltAsync(connection, MapLayerKey.Parcels, second, transaction);
            Assert.IsTrue((await ReadRowAsync(connection, transaction)).HasCurrentPmtiles);

            // The data changes again: the file is now for an older version, so the layer falls back to tiles.
            await MapLayerVersions.BumpAsync(connection, MapLayerKey.Parcels, transaction);
            Assert.IsFalse((await ReadRowAsync(connection, transaction)).HasCurrentPmtiles);
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }

    [TestMethod]
    public async Task Version_AfterARestoreFromAnOlderBackup_DoesNotReuseAVersionAlreadyServed()
    {
        // Tile and file URLs carry the version, and browsers keep a PMTiles file for a year. A database restored
        // from an older backup has an older, lower version; counting up from it would reach versions that were
        // already served, with other data behind them. So a new version is never below the seconds since 2026-12-01,
        // which is past every version handed out in an earlier second.
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync();
        try
        {
            long now;
            await using (var clock = connection.CreateCommand())
            {
                clock.Transaction = transaction;
                clock.CommandText = "select datediff_big(second, '2026-12-01', getutcdate())";
                now = (long)(await clock.ExecuteScalarAsync())!;
            }

            await using (var restore = connection.CreateCommand())
            {
                restore.Transaction = transaction;
                restore.CommandText = "update dbo.MapLayerVersion set [Version] = 9, PmtilesVersion = 9 where MapLayerKey = 'Parcels'";
                await restore.ExecuteNonQueryAsync();
            }

            var afterRestore = await MapLayerVersions.BumpAsync(connection, MapLayerKey.Parcels, transaction);
            Assert.IsTrue(afterRestore >= now, $"Version {afterRestore} after the restore counted on from the restored 9.");
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }

    private static async Task<MapLayerVersion> ReadRowAsync(SqlConnection connection, SqlTransaction transaction)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "select [Version], PmtilesVersion from dbo.MapLayerVersion where MapLayerKey = 'Parcels'";
        await using var reader = await command.ExecuteReaderAsync();
        Assert.IsTrue(await reader.ReadAsync());
        return new MapLayerVersion(reader.GetInt64(0), reader.IsDBNull(1) ? null : reader.GetInt64(1));
    }

    // ---- the read-only role ----

    [TestMethod]
    public async Task ReaderRole_IsGrantedExactlyTheRegisteredViewsAndTheVersionTable()
    {
        var expected = NeptuneMapLayers.CreateRegistry().Layers.Select(l => l.View).Concat(NeptuneOgcCollections.All.Select(c => c.View)).Append("dbo.MapLayerVersion")
            .Select(v => v.ToLowerInvariant()).OrderBy(v => v).ToList();

        var granted = new List<string>();
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            select schema_name(o.schema_id) + '.' + o.name, p.permission_name, p.state_desc
            from sys.database_permissions p
            join sys.database_principals r on p.grantee_principal_id = r.principal_id
            join sys.objects o on p.major_id = o.object_id
            where r.name = 'MapLayerReader' and p.class = 1
            """;
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            Assert.AreEqual("SELECT", reader.GetString(1), $"MapLayerReader holds {reader.GetString(1)} on {reader.GetString(0)}; it may only SELECT.");
            Assert.AreEqual("GRANT", reader.GetString(2));
            granted.Add(reader.GetString(0).ToLowerInvariant());
        }

        if (granted.Count == 0)
        {
            Assert.Inconclusive("This database has no MapLayerReader role yet (deploy Neptune.Database).");
        }

        CollectionAssert.AreEqual(expected, granted.OrderBy(v => v).ToList(),
            "Security/MapLayerReader.sql must grant SELECT on every registered layer view and published collection view, and on nothing else.");
    }

    [TestMethod]
    public async Task ReaderRole_CanReadEveryLayerAndNothingOutsideThem()
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync();
        try
        {
            async Task ExecuteAsync(string sql)
            {
                await using var command = connection.CreateCommand();
                command.Transaction = transaction;
                command.CommandText = sql;
                await command.ExecuteNonQueryAsync();
            }

            if (await ScalarAsync(connection, transaction, "select count(*) from sys.database_principals where name = 'MapLayerReader' and type = 'R'") == 0)
            {
                Assert.Inconclusive("This database has no MapLayerReader role yet (deploy Neptune.Database).");
            }

            await ExecuteAsync("create user [MapLayerReaderRoleTest] without login; alter role [MapLayerReader] add member [MapLayerReaderRoleTest];");
            await ExecuteAsync("execute as user = 'MapLayerReaderRoleTest';");
            try
            {
                foreach (var layer in NeptuneMapLayers.CreateRegistry().Layers)
                {
                    // The same shape of statement the tile endpoint runs.
                    await ExecuteAsync($"select top (1) [{layer.IDColumn}], [{layer.GeometryColumn}].STAsBinary() from {layer.View}");
                }

                foreach (var collection in NeptuneOgcCollections.All)
                {
                    await ExecuteAsync($"select top (1) [{collection.IDColumn}], [{collection.GeometryColumn}].STAsBinary() from {collection.View}");
                }

                await ExecuteAsync("select [Version] from dbo.MapLayerVersion");
                Assert.AreEqual(0, await ScalarAsync(connection, transaction, MapLayerConnections.CanWriteSql),
                    "A member of MapLayerReader alone passes the kit's read-only check.");

                foreach (var forbidden in new[]
                         {
                             "select top (1) PersonID from dbo.Person",
                             "select top (1) TreatmentBMPID from dbo.TreatmentBMP",
                             "update dbo.MapLayerVersion set [Version] = [Version]",
                             "insert dbo.MapLayerVersion (MapLayerKey, [Version], UpdatedAt) values ('x', 1, getutcdate())",
                         })
                {
                    var denied = await Assert.ThrowsExactlyAsync<SqlException>(() => ExecuteAsync(forbidden), $"MapLayerReader must not be able to run: {forbidden}");
                    Assert.AreEqual(229, denied.Number, $"Expected a permission-denied error for: {forbidden}");
                }
            }
            finally
            {
                await ExecuteAsync("revert;");
            }
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }

    [TestMethod]
    [DataRow("grant execute to [MapLayerReadOnlyCheckTest]", DisplayName = "May run every stored procedure, as a role of the application's own might allow")]
    [DataRow("grant execute on dbo.pDelineationMakeValid to [MapLayerReadOnlyCheckTest]", DisplayName = "May run one stored procedure")]
    [DataRow("grant insert on dbo.MapLayerVersion to [MapLayerReadOnlyCheckTest]", DisplayName = "May insert into one table")]
    [DataRow("grant update ([Version]) on dbo.MapLayerVersion to [MapLayerReadOnlyCheckTest]", DisplayName = "May update one column of one table")]
    [DataRow("create role [MapLayerReadOnlyCheckRole]; grant update to [MapLayerReadOnlyCheckRole]; alter role [MapLayerReadOnlyCheckRole] add member [MapLayerReadOnlyCheckTest]",
        DisplayName = "May update any table, through a role that is not one of the fixed ones")]
    public async Task ReadOnlyCheck_CatchesAPrincipalThatCanChangeThings_HoweverItCameByThat(string grant)
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync();
        try
        {
            async Task ExecuteAsync(string sql)
            {
                await using var command = connection.CreateCommand();
                command.Transaction = transaction;
                command.CommandText = sql;
                await command.ExecuteNonQueryAsync();
            }

            if (await ScalarAsync(connection, transaction, "select count(*) from sys.database_principals where name = 'MapLayerReader' and type = 'R'") == 0)
            {
                Assert.Inconclusive("This database has no MapLayerReader role yet (deploy Neptune.Database).");
            }

            // A reader that has also been given something more. None of these is a fixed database role.
            await ExecuteAsync("create user [MapLayerReadOnlyCheckTest] without login; alter role [MapLayerReader] add member [MapLayerReadOnlyCheckTest];");
            await ExecuteAsync(grant);
            await ExecuteAsync("execute as user = 'MapLayerReadOnlyCheckTest';");
            try
            {
                Assert.AreEqual(1, await ScalarAsync(connection, transaction, MapLayerConnections.CanWriteSql));
            }
            finally
            {
                await ExecuteAsync("revert;");
            }
        }
        finally
        {
            await transaction.RollbackAsync();
        }
    }

    [TestMethod]
    public async Task AConnectionThatCanWriteIsRefusedWhenAReadOnlyOneIsRequired()
    {
        // The tests' own connection can write, which makes it the wrong one for a public map endpoint.
        var refused = await Assert.ThrowsExactlyAsync<InvalidOperationException>(() =>
            MapLayerConnections.OpenAsync(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString, RequireReadOnlyConnection = true }, CancellationToken.None));
        StringAssert.Contains(refused.Message, "can change data");

        await using var allowed = await MapLayerConnections.OpenAsync(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString }, CancellationToken.None);
        Assert.AreEqual(System.Data.ConnectionState.Open, allowed.State, "Local development shares the application's connection.");
    }

    private static async Task<int> ScalarAsync(SqlConnection connection, SqlTransaction transaction, string sql)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        return Convert.ToInt32(await command.ExecuteScalarAsync());
    }
}
