using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;
using NetTopologySuite.IO.VectorTiles.Mapbox;

namespace Neptune.Tests;

/// <summary>
/// The parts of the map-layer kit that need no database: tile maths and encoding, the typed filter
/// binder, geometry parsing and the layer registry.
/// </summary>
[TestClass]
public class MapLayerKitTests
{
    private static readonly GeometryFactory Wgs84 = new(new PrecisionModel(), 4326);

    private static MapLayer TestLayer(params MapLayerFilter[] filters) => new(
        Key: MapLayerKey.Delineations,
        View: "dbo.vSomething",
        IDColumn: "ThingID",
        GeometryColumn: "ThingGeometry",
        Refresh: RefreshPattern.Live,
        Serving: ServingMode.Tiles,
        TileAttributes: ["ThingID"],
        FeatureAttributes: ["ThingID"],
        PublicAttributes: null,
        MinZoom: 10,
        MaxZoom: 16,
        Filters: filters,
        Access: LayerAccess.Anonymous);

    private static IQueryCollection Query(params (string Name, string Value)[] pairs) =>
        new QueryCollection(pairs.ToDictionary(x => x.Name, x => new StringValues(x.Value)));

    // ---- tile maths ----

    [TestMethod]
    public void IsValidTile_AcceptsTilesInRangeOnly()
    {
        Assert.IsTrue(VectorTileEncoder.IsValidTile(0, 0, 0));
        Assert.IsTrue(VectorTileEncoder.IsValidTile(14, 2817, 6556));
        Assert.IsTrue(VectorTileEncoder.IsValidTile(22, (1 << 22) - 1, (1 << 22) - 1));
        Assert.IsFalse(VectorTileEncoder.IsValidTile(-1, 0, 0));
        Assert.IsFalse(VectorTileEncoder.IsValidTile(23, 0, 0));
        Assert.IsFalse(VectorTileEncoder.IsValidTile(2, 4, 0), "x is one past the last column at zoom 2.");
        Assert.IsFalse(VectorTileEncoder.IsValidTile(2, 0, -1));
    }

    [TestMethod]
    public void TileEnvelope_ZoomZeroCoversTheWebMercatorWorld()
    {
        var world = VectorTileEncoder.TileEnvelope(0, 0, 0);
        Assert.AreEqual(-180d, world.MinX, 1e-9);
        Assert.AreEqual(180d, world.MaxX, 1e-9);
        Assert.AreEqual(85.0511287798, world.MaxY, 1e-6);
        Assert.AreEqual(-85.0511287798, world.MinY, 1e-6);
    }

    [TestMethod]
    public void TileEnvelope_NeighbouringTilesShareAnEdge()
    {
        var left = VectorTileEncoder.TileEnvelope(14, 2817, 6556);
        var right = VectorTileEncoder.TileEnvelope(14, 2818, 6556);
        var below = VectorTileEncoder.TileEnvelope(14, 2817, 6557);
        Assert.AreEqual(left.MaxX, right.MinX, 1e-12);
        Assert.AreEqual(left.MinY, below.MaxY, 1e-12);
    }

    [TestMethod]
    public void BufferedTilePolygon_IsOneSixteenthLargerOnEverySide()
    {
        var tile = VectorTileEncoder.TileEnvelope(14, 2817, 6556);
        var buffered = VectorTileEncoder.BufferedTilePolygon(14, 2817, 6556).EnvelopeInternal;
        Assert.AreEqual(tile.Width * (1 + 2d / 16d), buffered.Width, 1e-12);
        Assert.AreEqual(tile.Height * (1 + 2d / 16d), buffered.Height, 1e-12);
        Assert.AreEqual(4326, VectorTileEncoder.BufferedTilePolygon(14, 2817, 6556).SRID);
    }

    // ---- encoding ----

    private static Feature SquareIn(Envelope tile, double fromFraction, double toFraction, int id)
    {
        var box = new Envelope(
            tile.MinX + tile.Width * fromFraction, tile.MinX + tile.Width * toFraction,
            tile.MinY + tile.Height * fromFraction, tile.MinY + tile.Height * toFraction);
        return new Feature(Wgs84.ToGeometry(box), new AttributesTable
        {
            { "ThingID", id },
            { "Status", "Verified" },
            { VectorTileEncoder.FeatureIDAttribute, id },
        });
    }

    private static NetTopologySuite.IO.VectorTiles.VectorTile Decode(byte[] bytes, int z, int x, int y)
    {
        using var stream = new MemoryStream(bytes);
        return new MapboxTileReader().Read(stream, new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, z), VectorTileEncoder.FeatureIDAttribute);
    }

    [TestMethod]
    public void Encode_WritesTheLayerItsFeaturesAndTheirAttributes()
    {
        const int z = 14, x = 2817, y = 6556;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);

        var bytes = VectorTileEncoder.Encode(z, x, y, "Things", [SquareIn(tile, 0.25, 0.5, 42), SquareIn(tile, 0.6, 0.8, 43)]);

        Assert.IsTrue(bytes.Length > 0);
        var decoded = Decode(bytes, z, x, y);
        Assert.AreEqual(1, decoded.Layers.Count);
        Assert.AreEqual("Things", decoded.Layers[0].Name);
        Assert.AreEqual(2, decoded.Layers[0].Features.Count);
        var ids = decoded.Layers[0].Features.Select(f => Convert.ToInt32(f.Attributes["ThingID"])).OrderBy(i => i).ToList();
        CollectionAssert.AreEqual(new[] { 42, 43 }, ids);
        Assert.AreEqual("Verified", decoded.Layers[0].Features[0].Attributes["Status"]);
        Assert.AreEqual(42, Convert.ToInt32(decoded.Layers[0].Features.First(f => Convert.ToInt32(f.Attributes["ThingID"]) == 42).Attributes[VectorTileEncoder.FeatureIDAttribute]),
            "The record id must travel as the tile feature id.");
    }

    [TestMethod]
    public void Encode_WritesADecimalAttributeAsANumber()
    {
        // A decimal column (a loading rate) is what a map colours a layer by. The tile format has no
        // decimal type, and a value the writer can't place is left out of the tile without a word.
        const int z = 14, x = 2817, y = 6556;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);
        var square = SquareIn(tile, 0.25, 0.5, 42);
        square.Attributes.Add("Rate", 7.5m);
        var dot = new Feature(Wgs84.CreatePoint(tile.Centre), new AttributesTable { { "Rate", -2.5m }, { "Status", "Verified" } });

        var decoded = Decode(VectorTileEncoder.Encode(z, x, y, "Things", [square, dot]), z, x, y);

        var shape = decoded.Layers[0].Features.Single(f => f.Geometry is IPolygonal);
        var point = decoded.Layers[0].Features.Single(f => f.Geometry is Point);
        Assert.AreEqual(7.5d, Convert.ToDouble(shape.Attributes["Rate"]), 1e-9);
        Assert.AreEqual(-2.5d, Convert.ToDouble(point.Attributes["Rate"]), 1e-9);
        Assert.AreEqual(42, Convert.ToInt32(shape.Attributes["ThingID"]), "The other attributes are untouched.");
        Assert.AreEqual(7.5m, square.Attributes["Rate"], "The caller's feature is left as it was.");
    }

    [TestMethod]
    public void Encode_DrawsThePolygonsOfAMixedCollection()
    {
        // What SQL Server's MakeValid returns for a polygon with a spike: the polygon, plus a line.
        const int z = 14, x = 2817, y = 6556;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);
        var square = SquareIn(tile, 0.25, 0.5, 42);
        var spike = Wgs84.CreateLineString([new Coordinate(tile.MinX + tile.Width * 0.5, tile.MinY + tile.Height * 0.5), new Coordinate(tile.MinX + tile.Width * 0.7, tile.MinY + tile.Height * 0.7)]);
        var mixed = new Feature(Wgs84.CreateGeometryCollection([square.Geometry, spike]), square.Attributes);

        var decoded = Decode(VectorTileEncoder.Encode(z, x, y, "Things", [mixed]), z, x, y);

        Assert.AreEqual(1, decoded.Layers[0].Features.Count, "The shape must not vanish from the map.");
        Assert.IsInstanceOfType<IPolygonal>(decoded.Layers[0].Features[0].Geometry);
        Assert.AreEqual(42, Convert.ToInt32(decoded.Layers[0].Features[0].Attributes["ThingID"]));
    }

    [TestMethod]
    public void SingleKind_KeepsTheHighestDimensionOfAMixedCollectionAndLeavesTheRestAlone()
    {
        var polygon = Wgs84.ToGeometry(new Envelope(0, 1, 0, 1));
        var line = Wgs84.CreateLineString([new Coordinate(1, 1), new Coordinate(2, 2)]);
        var point = Wgs84.CreatePoint(new Coordinate(3, 3));

        Assert.AreSame(polygon, VectorTileEncoder.SingleKind(polygon));
        var multiPolygon = Wgs84.CreateMultiPolygon([(Polygon)polygon]);
        Assert.AreSame(multiPolygon, VectorTileEncoder.SingleKind(multiPolygon), "A multipolygon is already one kind.");

        Assert.IsInstanceOfType<MultiPolygon>(VectorTileEncoder.SingleKind(Wgs84.CreateGeometryCollection([polygon, line, point])));
        Assert.IsInstanceOfType<MultiLineString>(VectorTileEncoder.SingleKind(Wgs84.CreateGeometryCollection([line, point])));
        Assert.IsInstanceOfType<MultiPoint>(VectorTileEncoder.SingleKind(Wgs84.CreateGeometryCollection([point])));
    }

    // ---- tile cache ----

    [TestMethod]
    public void TileCache_CountsTheKeyAgainstTheSizeLimit()
    {
        var empty = new CachedTile([], false);
        var shortKey = "Parcels|3|14/1/1|";
        var longKey = shortKey + new string('7', 8000);

        Assert.IsTrue(MapLayerTileCache.EntrySize(longKey, empty) >= MapLayerTileCache.EntrySize(shortKey, empty) + 16000,
            "An empty tile under a long key takes the key's memory, so it must count for it.");
    }

    [TestMethod]
    public void TileCache_ALongFilterBecomesAShortKeyThatStillTellsFiltersApart()
    {
        var oneList = "ids=" + string.Join(",", Enumerable.Range(1, 1500));
        var anotherList = "ids=" + string.Join(",", Enumerable.Range(2, 1500));

        Assert.AreEqual("status=Verified", MapLayerTileCache.FilterKey("status=Verified"), "A short filter is kept readable.");
        Assert.IsTrue(MapLayerTileCache.FilterKey(oneList).Length <= MapLayerTileCache.MaxFilterKeyLength);
        Assert.AreEqual(MapLayerTileCache.FilterKey(oneList), MapLayerTileCache.FilterKey(oneList));
        Assert.AreNotEqual(MapLayerTileCache.FilterKey(oneList), MapLayerTileCache.FilterKey(anotherList));
    }

    [TestMethod]
    public async Task TileCache_RequestsForTheSameMissingTileShareOneBuild()
    {
        var cache = new MapLayerTileCache(Microsoft.Extensions.Options.Options.Create(new MapLayerOptions()));
        var builds = 0;
        var release = new System.Threading.Tasks.TaskCompletionSource();
        async System.Threading.Tasks.Task<CachedTile> Build()
        {
            System.Threading.Interlocked.Increment(ref builds);
            await release.Task;
            return new CachedTile([1, 2, 3], false);
        }

        var waiting = Enumerable.Range(0, 5)
            .Select(_ => cache.GetOrBuildAsync("Delineations|4|14/1/1|", TimeSpan.FromMinutes(1), Build, System.Threading.CancellationToken.None))
            .ToList();
        // One of the five gives up; the build carries on for the rest.
        using var gaveUp = new System.Threading.CancellationTokenSource();
        var impatient = cache.GetOrBuildAsync("Delineations|4|14/1/1|", TimeSpan.FromMinutes(1), Build, gaveUp.Token);
        await gaveUp.CancelAsync();
        await Assert.ThrowsAsync<OperationCanceledException>(() => impatient);

        release.SetResult();
        var results = await System.Threading.Tasks.Task.WhenAll(waiting);

        Assert.AreEqual(1, builds, "Five requests for one tile are one database read, not five.");
        Assert.IsTrue(results.All(x => !x.FromMemory && x.Tile.Bytes.Length == 3));
        var later = await cache.GetOrBuildAsync("Delineations|4|14/1/1|", TimeSpan.FromMinutes(1), Build, System.Threading.CancellationToken.None);
        Assert.IsTrue(later.FromMemory);
        Assert.AreEqual(1, builds);
    }

    [TestMethod]
    public async Task TileCache_AFailedBuildIsNotKept()
    {
        var cache = new MapLayerTileCache(Microsoft.Extensions.Options.Options.Create(new MapLayerOptions()));
        var attempts = 0;
        System.Threading.Tasks.Task<CachedTile> Build()
        {
            attempts++;
            return attempts == 1
                ? System.Threading.Tasks.Task.FromException<CachedTile>(new InvalidOperationException("The database was away."))
                : System.Threading.Tasks.Task.FromResult(new CachedTile([9], false));
        }

        await Assert.ThrowsAsync<InvalidOperationException>(() => cache.GetOrBuildAsync("k", TimeSpan.FromMinutes(1), Build, System.Threading.CancellationToken.None));
        var second = await cache.GetOrBuildAsync("k", TimeSpan.FromMinutes(1), Build, System.Threading.CancellationToken.None);

        Assert.AreEqual(2, attempts, "The next request tries again.");
        Assert.AreEqual(1, second.Tile.Bytes.Length);
    }

    // ---- built files ----

    [TestMethod]
    [DataRow(5L, 7L, 5L, DisplayName = "The file in use is kept, even when it isn't numbered just below the new one")]
    [DataRow(6L, 7L, 6L, DisplayName = "The usual case: the previous version's file")]
    [DataRow(null, 7L, 7L, DisplayName = "No file before this one")]
    [DataRow(7L, 7L, null, DisplayName = "The same version built again: the file kept before it is still in use, so nothing is deleted")]
    [DataRow(9L, 7L, null, DisplayName = "A build older than the one recorded deletes nothing")]
    public void KeepFromVersion_IsTheFileTheMapWasUsing(long? previousFileVersion, long builtVersion, long? expected)
    {
        Assert.AreEqual(expected, MapLayerFiles.KeepFromVersion(previousFileVersion, builtVersion));
    }

    [TestMethod]
    public void Encode_ReturnsNothingForATileWithNoFeatures()
    {
        Assert.AreEqual(0, VectorTileEncoder.Encode(14, 2817, 6556, "Things", []).Length);

        // A feature well outside the tile and its buffer contributes nothing either.
        var elsewhere = VectorTileEncoder.TileEnvelope(14, 2900, 6556);
        Assert.AreEqual(0, VectorTileEncoder.Encode(14, 2817, 6556, "Things", [SquareIn(elsewhere, 0.25, 0.5, 1)]).Length);
    }

    [TestMethod]
    public void Encode_ClipsAFeatureThatRunsPastTheTileToTheBuffer()
    {
        const int z = 14, x = 2817, y = 6556;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);

        // From the middle of this tile to three tiles to the east.
        var wide = new Envelope(tile.MinX + tile.Width * 0.5, tile.MaxX + tile.Width * 3, tile.MinY + tile.Height * 0.4, tile.MinY + tile.Height * 0.6);
        var feature = new Feature(Wgs84.ToGeometry(wide), new AttributesTable { { "ThingID", 7 }, { VectorTileEncoder.FeatureIDAttribute, 7 } });

        var decoded = Decode(VectorTileEncoder.Encode(z, x, y, "Things", [feature]), z, x, y);

        var clipped = decoded.Layers[0].Features.Single().Geometry.EnvelopeInternal;
        var buffer = VectorTileEncoder.BufferedTilePolygon(z, x, y).EnvelopeInternal;
        Assert.IsTrue(clipped.MaxX <= buffer.MaxX + tile.Width / VectorTileEncoder.Extent, "The feature must stop at the tile's buffer.");
        Assert.IsTrue(clipped.MaxX > tile.MaxX, "The feature must reach into the buffer, so its outline joins the next tile's.");
    }

    [TestMethod]
    public void Encode_SkipsEmptyGeometry()
    {
        const int z = 14, x = 2817, y = 6556;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);
        var empty = new Feature(Wgs84.CreatePolygon(), new AttributesTable { { "ThingID", 1 } });

        var decoded = Decode(VectorTileEncoder.Encode(z, x, y, "Things", [empty, SquareIn(tile, 0.2, 0.4, 2)]), z, x, y);

        Assert.AreEqual(1, decoded.Layers[0].Features.Count);
    }

    // ---- overview: shapes too small to see, sent as dots ----

    private static Feature DotIn(Envelope tile, double xFraction, double yFraction, string status) =>
        new(Wgs84.CreatePoint(new Coordinate(tile.MinX + tile.Width * xFraction, tile.MinY + tile.Height * yFraction)),
            new AttributesTable { { "Status", status } });

    [TestMethod]
    public void Encode_SendsDotsOnTheSameSpotWithTheSameAttributesOnce()
    {
        const int z = 9, x = 88, y = 204;
        var tile = VectorTileEncoder.TileEnvelope(z, x, y);
        var twoPixels = 16d / VectorTileEncoder.Extent;

        // 0.501, not 0.5: the middle of the tile falls exactly on the edge between two squares, where the
        // last bit of the arithmetic decides which square a dot is in (and differs between platforms).
        const double spot = 0.501;
        Feature[] dots =
        [
            DotIn(tile, spot, spot, "Verified"),
            DotIn(tile, spot + twoPixels / 8, spot + twoPixels / 8, "Verified"),   // same two-pixel square, same colour: merged
            DotIn(tile, spot + twoPixels / 8, spot + twoPixels / 8, "Provisional"), // same square, different colour: kept
            DotIn(tile, 0.7, 0.7, "Verified"),                                       // elsewhere: kept
        ];

        var merged = Decode(VectorTileEncoder.Encode(z, x, y, "Things", dots, mergePointsWithinTileUnits: 16), z, x, y);
        var unmerged = Decode(VectorTileEncoder.Encode(z, x, y, "Things", dots), z, x, y);

        Assert.AreEqual(3, merged.Layers[0].Features.Count);
        Assert.AreEqual(4, unmerged.Layers[0].Features.Count, "Merging happens only when asked for.");
    }

    [TestMethod]
    public void Encode_DropsADotOutsideTheTile()
    {
        const int z = 9, x = 88, y = 204;
        var elsewhere = VectorTileEncoder.TileEnvelope(z, x + 3, y);

        Assert.AreEqual(0, VectorTileEncoder.Encode(z, x, y, "Things", [DotIn(elsewhere, 0.5, 0.5, "Verified")], mergePointsWithinTileUnits: 16).Length);
    }

    [TestMethod]
    public void MinimumArea_QuartersWithEachZoomLevel()
    {
        // The same row of tiles one zoom in: a pixel covers half the distance, so a quarter of the area.
        var zoom9 = MapLayerReader.MinimumAreaInSquareDegrees(9, 204, 4);
        var zoom10 = MapLayerReader.MinimumAreaInSquareDegrees(10, 408, 4);

        Assert.AreEqual(4d, zoom9 / zoom10, 0.01);
        Assert.AreEqual(4d, MapLayerReader.MinimumAreaInSquareDegrees(9, 204, 8) / zoom9, 1e-9, "Twice the pixels on a side is four times the area.");
    }

    [TestMethod]
    public void Overview_AppliesUpToItsZoomAndNeverAtTheLayersHighestZoom()
    {
        var layer = TestLayer() with { TileAttributes = ["ThingID", "Status"], Overview = new MapLayerOverview(4, ["Status"], UpToZoom: 12) };

        Assert.IsTrue(layer.UsesOverviewAt(9));
        Assert.IsTrue(layer.UsesOverviewAt(12));
        Assert.IsFalse(layer.UsesOverviewAt(13));
        Assert.IsFalse((layer with { Overview = new MapLayerOverview(4, ["Status"], UpToZoom: 22) }).UsesOverviewAt(16), "Highest-zoom tiles keep every shape; the map magnifies them from there.");
        Assert.IsFalse(TestLayer().UsesOverviewAt(9));
        Assert.ThrowsExactly<InvalidOperationException>(() => new MapLayerRegistry([layer with { Overview = new MapLayerOverview(4, ["NotATileAttribute"], 12) }]));
    }

    // ---- geometry parsing ----

    [TestMethod]
    public void TryRead_ParsesGoodBytesAndStampsTheSrid()
    {
        var wkb = new WKBWriter().Write(Wgs84.ToGeometry(new Envelope(-118, -117.9, 33.5, 33.6)));

        Assert.IsTrue(MapLayerGeometry.TryRead(new WKBReader(), wkb, out var geometry, out var failure));
        Assert.IsNull(failure);
        Assert.AreEqual(4326, geometry.SRID);
        Assert.AreEqual("Polygon", geometry.GeometryType);
    }

    [TestMethod]
    public void TryRead_RejectsUnreadableBytesWithoutThrowing()
    {
        Assert.IsFalse(MapLayerGeometry.TryRead(new WKBReader(), [0x01, 0x03, 0x00, 0x00, 0x00, 0xFF, 0xFF], out _, out var failure));
        Assert.IsNotNull(failure, "The reason is returned so the caller can log which row was skipped.");

        Assert.IsFalse(MapLayerGeometry.TryRead(new WKBReader(), null, out _, out failure));
        Assert.IsNull(failure);
        Assert.IsFalse(MapLayerGeometry.TryRead(new WKBReader(), [], out _, out _));
    }

    [TestMethod]
    public void TryRead_RejectsEmptyGeometry()
    {
        var wkb = new WKBWriter().Write(Wgs84.CreatePolygon());
        Assert.IsFalse(MapLayerGeometry.TryRead(new WKBReader(), wkb, out _, out _));
    }

    // ---- filter binder ----

    [TestMethod]
    public void Bind_AcceptsDeclaredParametersAndParsesEachToItsType()
    {
        var layer = TestLayer(Filter.Int("jurisdictionID", "StormwaterJurisdictionID"), Filter.IntList("ids", "ThingID"),
            Filter.OneOf("status", "Status", "Verified", "Provisional"));

        var bound = MapLayerFilterBinder.TryBind(Query(("jurisdictionID", "12"), ("ids", "3, 1,2,3"), ("status", "verified"), ("v", "9")),
            layer, ["v"], out var filters, out var error);

        Assert.IsTrue(bound, error);
        Assert.AreEqual(3, filters.Count);
        var byColumn = filters.ToDictionary(f => f.Sql.Split(']')[0].TrimStart('['), f => f);
        Assert.AreEqual(12, byColumn["StormwaterJurisdictionID"].Parameters.Single().Value);
        Assert.AreEqual("3,1,2", byColumn["ThingID"].Parameters.Single().Value, "Duplicates are dropped; the ids travel as one parameter.");
        Assert.AreEqual("Verified", byColumn["Status"].Parameters.Single().Value, "The declared spelling is used, not the caller's.");
    }

    [TestMethod]
    public void Bind_NeverPutsRequestTextIntoTheSql()
    {
        var layer = TestLayer(Filter.Int("jurisdictionID", "StormwaterJurisdictionID"), Filter.OneOf("status", "Status", "Verified"));

        MapLayerFilterBinder.TryBind(Query(("jurisdictionID", "12"), ("status", "Verified")), layer, [], out var filters, out _);

        foreach (var filter in filters)
        {
            Assert.IsFalse(filter.Sql.Contains("12") || filter.Sql.Contains("Verified"), $"Value found in SQL text: {filter.Sql}");
        }
    }

    [TestMethod]
    [DataRow("colour", "red", DisplayName = "a parameter the layer doesn't declare")]
    [DataRow("jurisdictionID", "twelve", DisplayName = "not a number")]
    [DataRow("jurisdictionID", "1 or 1=1", DisplayName = "an injection attempt in a number")]
    [DataRow("jurisdictionID", "", DisplayName = "an empty value")]
    [DataRow("ids", "1,2,x", DisplayName = "a non-number in a list")]
    [DataRow("ids", "1;drop table x", DisplayName = "an injection attempt in a list")]
    [DataRow("status", "Deleted", DisplayName = "a value outside the allowed list")]
    [DataRow("status", "Verified' or '1'='1", DisplayName = "an injection attempt in a string")]
    public void Bind_RejectsAnythingElse(string name, string value)
    {
        var layer = TestLayer(Filter.Int("jurisdictionID", "StormwaterJurisdictionID"), Filter.IntList("ids", "ThingID"),
            Filter.OneOf("status", "Status", "Verified", "Provisional"));

        Assert.IsFalse(MapLayerFilterBinder.TryBind(Query((name, value)), layer, ["v"], out _, out var error));
        Assert.IsFalse(string.IsNullOrWhiteSpace(error));
    }

    [TestMethod]
    public void Bind_RejectsAnIDListOverTheCap()
    {
        var layer = TestLayer(Filter.IntList("ids", "ThingID"));
        var tooMany = string.Join(",", Enumerable.Range(1, MapLayerFilterBinder.MaxListLength + 1));

        Assert.IsFalse(MapLayerFilterBinder.TryBind(Query(("ids", tooMany)), layer, [], out _, out var error));
        StringAssert.Contains(error, MapLayerFilterBinder.MaxListLength.ToString());
    }

    // ---- registry ----

    [TestMethod]
    public void Registry_EveryNeptuneLayerIsValidAndStatesItsAccess()
    {
        var registry = NeptuneMapLayers.CreateRegistry();

        Assert.IsTrue(registry.Layers.Count > 0);
        foreach (var layer in registry.Layers)
        {
            layer.Validate();
            Assert.IsNotNull(layer.Access, $"{layer.Key} must state its Access.");
            CollectionAssert.Contains(layer.TileAttributes.ToList(), layer.IDColumn, $"{layer.Key}: the id must be a tile attribute so the map can filter and select by it.");
            Assert.IsNull(layer.TenantColumn, "Neptune has no tenant boundary.");
        }

        Assert.AreEqual(Enum.GetValues<MapLayerKey>().Length, registry.Layers.Count, "Every MapLayerKey must have exactly one registry entry.");
    }

    [TestMethod]
    public void Registry_FindsLayersByNameOnly()
    {
        var registry = NeptuneMapLayers.CreateRegistry();

        Assert.IsTrue(registry.TryGet("Delineations", out var layer));
        Assert.AreEqual(MapLayerKey.Delineations, layer.Key);
        Assert.IsTrue(registry.TryGet("delineations", out _), "Keys in URLs are not case-sensitive.");
        Assert.IsFalse(registry.TryGet("Person", out _));
        Assert.IsFalse(registry.TryGet("0", out _), "The enum's numeric value is not a key.");
        Assert.IsFalse(registry.TryGet("1", out _));
        Assert.IsFalse(registry.TryGet("", out _));
        Assert.IsFalse(registry.TryGet(null, out _));
        Assert.IsFalse(registry.TryGet("Delineations;drop", out _));
    }

    [TestMethod]
    [DataRow("dbo.vThing; drop table x", "ThingID", "ThingGeometry", DisplayName = "a view that isn't schema.name")]
    [DataRow("vThing", "ThingID", "ThingGeometry", DisplayName = "a view with no schema")]
    [DataRow("dbo.vThing", "Thing ID", "ThingGeometry", DisplayName = "an id column with a space")]
    [DataRow("dbo.vThing", "ThingID", "Geom]--", DisplayName = "a geometry column with a bracket")]
    public void Registry_RefusesEntriesWhoseNamesArentPlainIdentifiers(string view, string idColumn, string geometryColumn)
    {
        var layer = TestLayer() with { View = view, IDColumn = idColumn, GeometryColumn = geometryColumn, TileAttributes = [idColumn] };

        Assert.ThrowsExactly<InvalidOperationException>(() => new MapLayerRegistry([layer]));
    }

    [TestMethod]
    public void Registry_RefusesTheSameKeyTwice()
    {
        Assert.ThrowsExactly<InvalidOperationException>(() => new MapLayerRegistry([TestLayer(), TestLayer()]));
    }
}
