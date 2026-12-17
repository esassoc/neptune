using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using Neptune.MapLayers.Ogc;

namespace Neptune.Tests;

/// <summary>
/// OGC API – Features over the map-layer registry, through the real HTTP pipeline and against a real
/// database. The hosts here are arranged the way an application hosts the endpoints: it registers them
/// and maps them itself. Reads only.
///
/// No layer of Neptune's own registry is published, so the tests publish a few themselves.
/// </summary>
[TestClass]
public class MapLayerOgcFeaturesTests
{
    private static readonly string[] PublishedDelineationColumns = ["DelineationType", "DelineationStatus"];

    private sealed record KnownDelineation(int DelineationID, double Longitude, double Latitude);

    private static IHost _host = null!;
    private static HttpClient _client = null!;
    private static KnownDelineation? _known;
    private static int _delineationCount;

    /// <summary>
    /// Delineations and assessment areas published; parcels not; and a layer that lists public columns
    /// but needs sign-in, which is therefore not published either.
    /// </summary>
    private static MapLayerRegistry TestRegistry()
    {
        var real = NeptuneMapLayers.CreateRegistry();
        return new MapLayerRegistry(
        [
            real.Get(MapLayerKey.Delineations) with { PublicAttributes = PublishedDelineationColumns },
            real.Get(MapLayerKey.OnlandVisualTrashAssessmentAreas) with { PublicAttributes = ["OnlandVisualTrashAssessmentAreaName"] },
            real.Get(MapLayerKey.Parcels) with { PublicAttributes = null },
            real.Get(MapLayerKey.Jurisdictions) with { PublicAttributes = ["StormwaterJurisdictionID"], Access = LayerAccess.Authenticated },
        ]);
    }

    private static async Task<IHost> StartHostAsync(MapLayerRegistry registry, int requestsPerMinute = 0, Action<OgcFeaturesOptions>? configure = null,
        Action<IServiceCollection>? services = null, Action<WebApplication>? endpoints = null)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.Services.AddCors();
        builder.Services.AddAuthentication();
        builder.Services.AddAuthorization();
        builder.Services.AddMapLayers(o => o.ConnectionString = TestDatabase.ConnectionString);
        builder.Services.AddSingleton(registry);
        builder.Services.AddOgcFeatures(o =>
        {
            o.Title = "Test layers";
            o.ServiceDescriptionPath = "/openapi/v1.json";
            o.ServiceDocumentationPath = "/docs";
            configure?.Invoke(o);
        });
        builder.Services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            o.AddOgcFeaturesPolicy(requestsPerMinute);
        });
        services?.Invoke(builder.Services);

        var app = builder.Build();
        app.UseRouting();
        app.UseCors();
        // The order the external API uses: the limit comes before authentication.
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapOgcFeatures().RequireRateLimiting(OgcFeaturesEndpoints.RateLimitPolicy);
        endpoints?.Invoke(app);
        await app.StartAsync();
        return app;
    }

    [ClassInitialize]
    public static async Task StartHost(TestContext _)
    {
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = """
                select top 1 DelineationID, DelineationGeometry.STPointOnSurface().STX, DelineationGeometry.STPointOnSurface().STY
                from dbo.vMapLayerDelineation
                where DelineationGeometry.STGeometryType() in ('Polygon', 'MultiPolygon') and DelineationGeometry.STArea() > 1e-9
                order by DelineationID;
                select count(*) from dbo.vMapLayerDelineation;
                """;
            await using var reader = await command.ExecuteReaderAsync();
            if (await reader.ReadAsync())
            {
                _known = new KnownDelineation(reader.GetInt32(0), reader.GetDouble(1), reader.GetDouble(2));
            }

            await reader.NextResultAsync();
            await reader.ReadAsync();
            _delineationCount = reader.GetInt32(0);
        }

        _host = await StartHostAsync(TestRegistry());
        _client = _host.GetTestClient();
    }

    [ClassCleanup]
    public static async Task StopHost()
    {
        _client.Dispose();
        await _host.StopAsync();
        _host.Dispose();
    }

    private static KnownDelineation Known()
    {
        if (_known == null)
        {
            Assert.Inconclusive("This database has no delineations to test against.");
        }

        return _known!;
    }

    private static async Task<JsonDocument> GetJsonAsync(HttpClient client, string url, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var response = await client.GetAsync(url);
        var body = await response.Content.ReadAsStringAsync();
        Assert.AreEqual(expected, response.StatusCode, $"{url}: {body}");
        return JsonDocument.Parse(body);
    }

    private static string Link(JsonElement element, string rel) =>
        element.GetProperty("links").EnumerateArray().Single(l => l.GetProperty("rel").GetString() == rel).GetProperty("href").GetString()!;

    private static bool HasLink(JsonElement element, string rel) =>
        element.GetProperty("links").EnumerateArray().Any(l => l.GetProperty("rel").GetString() == rel);

    private static List<int> FeatureIDs(JsonElement collection) =>
        collection.GetProperty("features").EnumerateArray().Select(f => f.GetProperty("id").GetInt32()).ToList();

    // ---- landing page, conformance, collections ----

    [TestMethod]
    public async Task LandingPage_LinksToTheDefinitionTheConformanceAndTheCollections()
    {
        var response = await _client.GetAsync("ogc");
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.AreEqual("application/json", response.Content.Headers.ContentType!.MediaType);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.AreEqual("Test layers", json.RootElement.GetProperty("title").GetString());
        Assert.AreEqual("http://localhost/ogc", Link(json.RootElement, "self"));
        Assert.AreEqual("http://localhost/openapi/v1.json", Link(json.RootElement, "service-desc"));
        Assert.AreEqual("http://localhost/docs", Link(json.RootElement, "service-doc"));
        Assert.AreEqual("http://localhost/ogc/conformance", Link(json.RootElement, "conformance"));
        Assert.AreEqual("http://localhost/ogc/collections", Link(json.RootElement, "data"));
    }

    [TestMethod]
    public async Task Conformance_DeclaresCoreAndGeoJson()
    {
        using var json = await GetJsonAsync(_client, "ogc/conformance");

        var classes = json.RootElement.GetProperty("conformsTo").EnumerateArray().Select(x => x.GetString()).ToList();
        CollectionAssert.AreEquivalent(new[]
        {
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
            "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
        }, classes);
    }

    [TestMethod]
    public async Task Collections_ListOnlyLayersThatArePublishedAndOpenToAnyone()
    {
        using var json = await GetJsonAsync(_client, "ogc/collections");

        var ids = json.RootElement.GetProperty("collections").EnumerateArray().Select(c => c.GetProperty("id").GetString()).ToList();
        CollectionAssert.AreEqual(new[] { "Delineations", "OnlandVisualTrashAssessmentAreas" }, ids,
            "Parcels lists no public columns, and Jurisdictions needs sign-in in this registry: neither is a collection.");
        Assert.AreEqual("http://localhost/ogc/collections", Link(json.RootElement, "self"));
    }

    /// <summary>
    /// What Neptune publishes: the GeoServer layers outside GIS users read, by collection id, with the fields
    /// GeoServer served, in its order. Parcels leave out the address and zip code. Changing this list is a
    /// decision about what outside consumers may read.
    /// </summary>
    private static readonly Dictionary<string, string[]> NeptunesCollections = new()
    {
        ["Delineations"] =
        [
            "PrimaryKey", "DelineationID", "WaterQualityManagementPlanID", "DelineationType", "TreatmentBMPID", "StormwaterJurisdictionID",
            "TreatmentBMPName", "OrganizationName", "DelineationStatus", "IsAnalyzedInModelingModule",
        ],
        ["Jurisdictions"] = ["StormwaterJurisdictionID", "OrganizationID", "StateProvinceID"],
        ["LandUseBlocks"] = ["PrimaryKey", "LandUseBlockID", "PriorityLandUseTypeID", "LandUseDescription", "PermitTypeID", "StormwaterJurisdictionID"],
        ["LoadGeneratingUnits"] =
        [
            "LoadGeneratingUnitID", "ModelBasinID", "RegionalSubbasinID", "DelineationID", "WaterQualityManagementPlanID", "IsEmptyResponseFromHRUService",
            "DateHRURequested",
        ],
        ["MaskLayers"] = [],
        ["OCTAPrioritizations"] =
        [
            "OCTAPrioritizationID", "OCTAPrioritizationKey", "CatchIDN", "Watershed", "TransportationNexusScore", "LandUseBasedWaterQualityNeedScore",
            "ReceivingWaterScore", "StrategicallyEffectiveAreaScore", "PC_BAC_PCT", "PC_MET_PCT", "PC_NUT_PCT", "PC_TSS_PCT", "PC_VOL_PCT",
        ],
        ["OnlandVisualTrashAssessmentAreas"] =
        [
            "OnlandVisualTrashAssessmentAreaID", "OnlandVisualTrashAssessmentAreaName", "StormwaterJurisdictionID", "StormwaterJurisdictionName",
            "Score", "BaselineScore", "ProgressScore", "OnlandVisualTrashAssessmentID", "CompletedDate", "IsProgressAssessment",
        ],
        ["Parcels"] = ["ParcelID", "ParcelNumber", "ParcelArea", "WQMPCount"],
        ["RegionalSubbasins"] = ["RegionalSubbasinID", "OCSurveyCatchmentID", "OCSurveyDownstreamCatchmentID", "DrainID", "Watershed", "Area"],
        ["TrashGeneratingUnits"] =
        [
            "TrashGeneratingUnitID", "TreatmentBMPID", "TreatmentBMPName", "StormwaterJurisdictionID", "OrganizationID", "OrganizationName",
            "PriorityLandUseTypeDisplayName", "PriorityLandUseTypeID", "CurrentLoadingRate", "ProgressLoadingRate", "LoadingRateDelta", "LandUseBlockID",
            "TrashCaptureStatus", "TrashCaptureStatusSortOrder", "AssessmentScore", "IsPriorityLandUse",
        ],
        ["PlanningTreatmentBMPDelineations"] = ["PrimaryKey", "TreatmentBMPID", "TreatmentBMPName", "ProjectName"],
        ["PlanningTreatmentBMPPointLocations"] = ["PrimaryKey", "TreatmentBMPName", "ProjectName"],
        ["WaterQualityManagementPlans"] =
        [
            "PrimaryKey", "WaterQualityManagementPlanID", "StormwaterJurisdictionID", "OrganizationName", "TrashCaptureEffectiveness",
            "TrashCaptureStatusTypeDisplayName", "TrashCaptureStatusTypeID", "TrashCaptureStatusTypeColorCode",
        ],
        ["Watersheds"] = ["WatershedID", "WatershedName"],
    };

    private const string Epsg2230 = "http://www.opengis.net/def/crs/EPSG/0/2230";

    /// <summary>Neptune's own settings, as the external API makes them.</summary>
    private static void NeptunesOptions(OgcFeaturesOptions options)
    {
        foreach (var collection in NeptuneOgcCollections.All)
        {
            options.Collections.Add(collection);
        }

        options.AdditionalCrs.Add(NeptuneOgcCollections.CaliforniaZone6Feet);
    }

    [TestMethod]
    public async Task Collections_OfNeptune_AreTheGeoServerLayersWithTheirFields()
    {
        var host = await StartHostAsync(NeptuneMapLayers.CreateRegistry(), configure: NeptunesOptions);
        try
        {
            using var client = host.GetTestClient();
            using var json = await GetJsonAsync(client, "ogc/collections");
            var ids = json.RootElement.GetProperty("collections").EnumerateArray().Select(c => c.GetProperty("id").GetString()).ToList();
            CollectionAssert.AreEqual(NeptunesCollections.Keys.OrderBy(x => x, StringComparer.Ordinal).ToList(), ids);
            Assert.AreEqual(HttpStatusCode.NotFound, (await client.GetAsync("ogc/collections/ParcelsWithWaterQualityManagementPlans")).StatusCode,
                "A layer that lists no public columns is not published.");

            // One feature of each, read through the real view: the published fields, and nothing else, in order.
            foreach (var (id, fields) in NeptunesCollections)
            {
                using var page = await GetJsonAsync(client, $"ogc/collections/{id}/items?limit=1");
                var features = page.RootElement.GetProperty("features");
                if (features.GetArrayLength() == 0)
                {
                    continue;
                }

                var names = features[0].GetProperty("properties").EnumerateObject().Select(p => p.Name).ToList();
                CollectionAssert.AreEqual(fields, names, id);
            }
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    [TestMethod]
    public async Task Crs_NeptunesCollections_CanBeReadInCaliforniaZone6Feet()
    {
        var known = Known();
        var host = await StartHostAsync(NeptuneMapLayers.CreateRegistry(), configure: NeptunesOptions);
        try
        {
            using var client = host.GetTestClient();
            using (var conformance = await GetJsonAsync(client, "ogc/conformance"))
            {
                CollectionAssert.Contains(conformance.RootElement.GetProperty("conformsTo").EnumerateArray().Select(x => x.GetString()).ToList(),
                    OgcFeaturesEndpoints.CrsConformanceClass);
            }

            using (var collection = await GetJsonAsync(client, "ogc/collections/Delineations"))
            {
                CollectionAssert.AreEqual(new[] { OgcFeaturesEndpoints.Crs84, Epsg2230 },
                    collection.RootElement.GetProperty("crs").EnumerateArray().Select(x => x.GetString()).ToList());
                Assert.AreEqual(OgcFeaturesEndpoints.Crs84, collection.RootElement.GetProperty("storageCrs").GetString());
            }

            // A box of 20 feet around a point inside the known delineation, given in feet, finds it; and its
            // shape comes back in feet, near that point.
            var point = NeptuneOgcCollections.CaliforniaZone6Feet.FromCrs84()(
                new NetTopologySuite.Geometries.Point(known.Longitude, known.Latitude)).Coordinate;
            var box = string.Join(",", new[] { point.X - 10, point.Y - 10, point.X + 10, point.Y + 10 }.Select(x => x.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            var response = await client.GetAsync($"ogc/collections/Delineations/items?bbox={box}&bbox-crs={Uri.EscapeDataString(Epsg2230)}&crs=%5BEPSG:2230%5D&limit=1000");
            var body = await response.Content.ReadAsStringAsync();
            Assert.AreEqual(HttpStatusCode.OK, response.StatusCode, body);
            Assert.AreEqual($"<{Epsg2230}>", string.Join("", response.Headers.GetValues("Content-Crs")));
            using (var page = JsonDocument.Parse(body))
            {
                var feature = page.RootElement.GetProperty("features").EnumerateArray().Single(f => f.GetProperty("id").GetInt32() == known.DelineationID);
                var coordinates = feature.GetProperty("geometry").GetRawText();
                var first = JsonSerializer.Deserialize<NetTopologySuite.Geometries.Geometry>(coordinates, MapLayerGeoJson.Options)!;
                Assert.IsTrue(first.EnvelopeInternal.Contains(point), $"The shape in feet should hold the point it was found by: {first.EnvelopeInternal} and {point}.");
            }

            // A box with no width, a line in feet, is read as a sliver and not refused by the database.
            var line = string.Join(",", new[] { point.X, point.Y - 10, point.X, point.Y + 10 }.Select(x => x.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            var lineResponse = await client.GetAsync($"ogc/collections/Delineations/items?bbox={line}&bbox-crs=%5BEPSG:2230%5D&limit=1000");
            var lineBody = await lineResponse.Content.ReadAsStringAsync();
            Assert.AreEqual(HttpStatusCode.OK, lineResponse.StatusCode, lineBody);
            using (var page = JsonDocument.Parse(lineBody))
            {
                Assert.IsTrue(page.RootElement.GetProperty("features").EnumerateArray().Any(f => f.GetProperty("id").GetInt32() == known.DelineationID),
                    "A line through the delineation finds it.");
            }

            // The next page asks for the same system.
            using (var page = await GetJsonAsync(client, "ogc/collections/Delineations/items?limit=1&crs=%5BEPSG:2230%5D"))
            {
                if (HasLink(page.RootElement, "next"))
                {
                    StringAssert.Contains(Link(page.RootElement, "next"), "crs=%5BEPSG%3A2230%5D");
                }
            }

            // One feature, in feet.
            var item = await client.GetAsync($"ogc/collections/Delineations/items/{known.DelineationID}?crs={Uri.EscapeDataString(Epsg2230)}");
            Assert.AreEqual(HttpStatusCode.OK, item.StatusCode);
            Assert.AreEqual($"<{Epsg2230}>", string.Join("", item.Headers.GetValues("Content-Crs")));

            // A system the collection does not offer is refused.
            Assert.AreEqual(HttpStatusCode.BadRequest, (await client.GetAsync("ogc/collections/Delineations/items?crs=http://www.opengis.net/def/crs/EPSG/0/4326")).StatusCode);
            Assert.AreEqual(HttpStatusCode.BadRequest, (await client.GetAsync("ogc/collections/Delineations/items?bbox=1,2,3,4&bbox-crs=%5BEPSG:2771%5D")).StatusCode);
            Assert.AreEqual(HttpStatusCode.BadRequest, (await client.GetAsync($"ogc/collections/Delineations/items/{known.DelineationID}?crs=%5BEPSG:2771%5D")).StatusCode);
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    [TestMethod]
    public void Crs_CaliforniaZone6Feet_GivesWhatGeoServerGave()
    {
        // A BMP's location as GeoServer served it on 2026-12-16, in degrees and in EPSG:2230.
        var degrees = new NetTopologySuite.Geometries.Point(-117.68979939, 33.62487928);
        var feet = NeptuneOgcCollections.CaliforniaZone6Feet.FromCrs84()(degrees).Coordinate;
        Assert.AreEqual(6123384.2728965, feet.X, 0.05);
        Assert.AreEqual(2174023.19824211, feet.Y, 0.05);

        var back = NeptuneOgcCollections.CaliforniaZone6Feet.ToCrs84()(new NetTopologySuite.Geometries.Point(feet.X, feet.Y)).Coordinate;
        Assert.AreEqual(degrees.X, back.X, 1e-6);
        Assert.AreEqual(degrees.Y, back.Y, 1e-6);
    }

    [TestMethod]
    public void Collections_ACollectionWithAMapLayersKey_IsRefused()
    {
        var registry = NeptuneMapLayers.CreateRegistry();
        var clash = new OgcCollection("Delineations", "Delineations", "dbo.vMapLayerDelineation", "DelineationID", "DelineationGeometry", ["DelineationType"]);
        Assert.ThrowsExactly<InvalidOperationException>(() => new OgcCollections(registry, [clash]));
        Assert.ThrowsExactly<InvalidOperationException>(() => new OgcCollections(registry, [clash with { VersionKey = MapLayerKey.Delineations }]));

        // Nor the key of a layer that is not published, whatever its extent follows.
        var unpublished = new OgcCollection("ParcelsWithWaterQualityManagementPlans", "Parcels", "dbo.vMapLayerParcel", "ParcelID", "ParcelGeometry", ["ParcelNumber"],
            VersionKey: MapLayerKey.Delineations);
        Assert.ThrowsExactly<InvalidOperationException>(() => new OgcCollections(registry, [unpublished]));
        Assert.ThrowsExactly<InvalidOperationException>(() => new OgcCollections(registry, [NeptuneOgcCollections.All[0], NeptuneOgcCollections.All[0]]));
        Assert.ThrowsExactly<InvalidOperationException>(() => new OgcCollections(registry, [NeptuneOgcCollections.All[0] with { View = "dbo.v; drop table x" }]));
    }

    [TestMethod]
    public async Task Collection_HasItsTitleItsExtentAndTheLinkToItsItems()
    {
        Known();
        using var json = await GetJsonAsync(_client, "ogc/collections/Delineations");
        var collection = json.RootElement;

        Assert.AreEqual("Delineations", collection.GetProperty("id").GetString());
        Assert.AreEqual("http://localhost/ogc/collections/Delineations/items", Link(collection, "items"));
        Assert.AreEqual(OgcFeaturesEndpoints.Crs84, collection.GetProperty("extent").GetProperty("spatial").GetProperty("crs").GetString());
        var box = collection.GetProperty("extent").GetProperty("spatial").GetProperty("bbox")[0].EnumerateArray().Select(x => x.GetDouble()).ToArray();
        Assert.AreEqual(4, box.Length);
        Assert.IsTrue(box[0] < box[2] && box[1] < box[3], "West is left of east and south is below north.");
        Assert.IsTrue(box[0] <= Known().Longitude && Known().Longitude <= box[2] && box[1] <= Known().Latitude && Known().Latitude <= box[3],
            "The extent takes in a known delineation.");
    }

    [TestMethod]
    public async Task Collection_ReadsItsExtentFromStoredColumnsWhereTheLayerHasThem()
    {
        using var json = await GetJsonAsync(_client, "ogc/collections/OnlandVisualTrashAssessmentAreas");

        Assert.AreEqual("Onland Visual Trash Assessment Areas", json.RootElement.GetProperty("title").GetString());
        if (!json.RootElement.TryGetProperty("extent", out var extent))
        {
            Assert.Inconclusive("This database has no assessment areas with a shape.");
        }

        var box = extent.GetProperty("spatial").GetProperty("bbox")[0].EnumerateArray().Select(x => x.GetDouble()).ToArray();
        Assert.IsTrue(box[0] < box[2] && box[1] < box[3]);
        Assert.IsTrue(box[0] > -119 && box[2] < -117 && box[1] > 33 && box[3] < 34.5, "The areas are in and around Orange County.");
    }

    [TestMethod]
    public async Task Collection_ThatIsNotPublished_IsNotFound()
    {
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Parcels")).StatusCode, "Registered, not published.");
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Parcels/items")).StatusCode);
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Parcels/items/1")).StatusCode);
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Jurisdictions/items")).StatusCode, "Lists public columns but needs sign-in.");
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Person/items")).StatusCode, "Not a layer at all.");
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/1/items")).StatusCode, "A layer's number is not its name.");

        using var json = await GetJsonAsync(_client, "ogc/collections/Parcels", HttpStatusCode.NotFound);
        Assert.AreEqual("NotFound", json.RootElement.GetProperty("code").GetString());
    }

    // ---- items ----

    [TestMethod]
    public async Task Items_AreGeoJsonCarryingOnlyThePublishedColumns()
    {
        Known();
        var response = await _client.GetAsync("ogc/collections/Delineations/items?limit=25");
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.AreEqual("application/geo+json", response.Content.Headers.ContentType!.MediaType);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var collection = json.RootElement;
        Assert.AreEqual("FeatureCollection", collection.GetProperty("type").GetString());
        var features = collection.GetProperty("features").EnumerateArray().ToList();
        Assert.AreEqual(features.Count, collection.GetProperty("numberReturned").GetInt32());
        Assert.IsTrue(features.Count > 0);
        Assert.IsTrue(DateTimeOffset.TryParse(collection.GetProperty("timeStamp").GetString(), out _));
        Assert.AreEqual("http://localhost/ogc/collections/Delineations", Link(collection, "collection"));
        Assert.AreEqual("http://localhost/ogc/collections/Delineations/items?limit=25", Link(collection, "self"));

        foreach (var feature in features)
        {
            Assert.AreEqual("Feature", feature.GetProperty("type").GetString());
            Assert.AreEqual(JsonValueKind.Number, feature.GetProperty("id").ValueKind);
            StringAssert.Contains(feature.GetProperty("geometry").GetProperty("type").GetString(), "Polygon");
            var names = feature.GetProperty("properties").EnumerateObject().Select(p => p.Name).ToList();
            CollectionAssert.AreEqual(PublishedDelineationColumns, names,
                "A feature carries the published columns and no others: not the BMP, not the jurisdiction, not the names the map's own endpoints serve.");
        }
    }

    [TestMethod]
    public async Task Items_AreInLongitudeAndLatitude()
    {
        var known = Known();
        using var json = await GetJsonAsync(_client, $"ogc/collections/Delineations/items/{known.DelineationID}");

        // The first corner of the first ring, whatever the shape.
        var coordinates = json.RootElement.GetProperty("geometry").GetProperty("coordinates");
        while (coordinates[0].ValueKind == JsonValueKind.Array)
        {
            coordinates = coordinates[0];
        }

        Assert.AreEqual(known.Longitude, coordinates[0].GetDouble(), 1.0, "Longitude comes first.");
        Assert.AreEqual(known.Latitude, coordinates[1].GetDouble(), 1.0, "Latitude comes second.");
    }

    [TestMethod]
    public async Task Items_BboxKeepsWhatMeetsTheBox()
    {
        var known = Known();
        FormattableString around = $"{known.Longitude - 0.0005},{known.Latitude - 0.0005},{known.Longitude + 0.0005},{known.Latitude + 0.0005}";
        var bbox = FormattableString.Invariant(around);

        using var inside = await GetJsonAsync(_client, $"ogc/collections/Delineations/items?bbox={bbox}&limit=2000");
        CollectionAssert.Contains(FeatureIDs(inside.RootElement), known.DelineationID);
        Assert.IsTrue(FeatureIDs(inside.RootElement).Count < _delineationCount, "A box a hundred metres across holds a few delineations, not all of them.");

        using var withHeights = await GetJsonAsync(_client,
            $"ogc/collections/Delineations/items?bbox={FormattableString.Invariant($"{known.Longitude - 0.0005},{known.Latitude - 0.0005},0,{known.Longitude + 0.0005},{known.Latitude + 0.0005},100")}&limit=2000");
        CollectionAssert.AreEqual(FeatureIDs(inside.RootElement), FeatureIDs(withHeights.RootElement), "Six numbers are a box with heights, which are ignored.");

        using var elsewhere = await GetJsonAsync(_client, "ogc/collections/Delineations/items?bbox=0,0,1,1");
        Assert.AreEqual(0, elsewhere.RootElement.GetProperty("features").GetArrayLength());
        Assert.AreEqual(0, elsewhere.RootElement.GetProperty("numberReturned").GetInt32());
        Assert.IsFalse(HasLink(elsewhere.RootElement, "next"));

        using var acrossTheAntimeridian = await GetJsonAsync(_client, "ogc/collections/Delineations/items?bbox=170,-10,-170,10");
        Assert.AreEqual(0, acrossTheAntimeridian.RootElement.GetProperty("features").GetArrayLength(), "West of east is a box across the antimeridian, not an error.");
    }

    [TestMethod]
    public async Task Items_PageByLimitAndTheNextLink()
    {
        Known();
        if (_delineationCount < 5)
        {
            Assert.Inconclusive("This database has too few delineations to page through.");
        }

        using var first = await GetJsonAsync(_client, "ogc/collections/Delineations/items?limit=2");
        var firstIDs = FeatureIDs(first.RootElement);
        Assert.AreEqual(2, firstIDs.Count);
        var next = Link(first.RootElement, "next");
        StringAssert.StartsWith(next, "http://localhost/ogc/collections/Delineations/items?limit=2&after=");

        using var second = await GetJsonAsync(_client, next);
        var secondIDs = FeatureIDs(second.RootElement);
        Assert.AreEqual(2, secondIDs.Count);
        CollectionAssert.AreEqual(firstIDs.Concat(secondIDs).OrderBy(x => x).ToList(), firstIDs.Concat(secondIDs).ToList(), "Pages come in id order.");
        Assert.AreEqual(4, firstIDs.Concat(secondIDs).Distinct().Count(), "No feature is on two pages.");
    }

    [TestMethod]
    public async Task Items_NextLinkKeepsTheBoxAndTheLastPageHasNone()
    {
        var known = Known();
        var bbox = FormattableString.Invariant($"{known.Longitude - 0.02},{known.Latitude - 0.02},{known.Longitude + 0.02},{known.Latitude + 0.02}");
        using var all = await GetJsonAsync(_client, $"ogc/collections/Delineations/items?bbox={bbox}&limit=2000");
        var expected = FeatureIDs(all.RootElement);
        Assert.IsFalse(HasLink(all.RootElement, "next"), "Everything fitted on one page, so there is no next page.");
        if (expected.Count < 3)
        {
            Assert.Inconclusive("Too few delineations near the known one to page through.");
        }

        // Walk the same box three at a time and collect what comes back.
        var walked = new List<int>();
        var url = $"ogc/collections/Delineations/items?bbox={bbox}&limit=3";
        for (var pages = 0; url != null && pages < 1000; pages++)
        {
            using var page = await GetJsonAsync(_client, url);
            walked.AddRange(FeatureIDs(page.RootElement));
            url = HasLink(page.RootElement, "next") ? Link(page.RootElement, "next") : null;
            if (url != null)
            {
                StringAssert.Contains(url, "bbox=", "The next link asks for the same box.");
            }
        }

        CollectionAssert.AreEqual(expected, walked, "Page by page gives the same features, in the same order, as one large page.");
    }

    [TestMethod]
    public async Task Items_LimitAboveTheMaximumGetsTheMaximum()
    {
        Known();
        var host = await StartHostAsync(TestRegistry(), configure: o => o.MaxLimit = 3);
        try
        {
            using var client = host.GetTestClient();
            using var json = await GetJsonAsync(client, "ogc/collections/Delineations/items?limit=100000");
            Assert.AreEqual(Math.Min(3, _delineationCount), json.RootElement.GetProperty("features").GetArrayLength());

            using var byDefault = await GetJsonAsync(client, "ogc/collections/Delineations/items");
            Assert.AreEqual(Math.Min(3, _delineationCount), byDefault.RootElement.GetProperty("features").GetArrayLength(), "The default page is no larger than the maximum.");
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    [TestMethod]
    [DataRow("bbox=1,2,3")]
    [DataRow("bbox=a,b,c,d")]
    [DataRow("bbox=-118,34,-117,33")] // south above north
    [DataRow("bbox=-200,33,-117,34")]
    [DataRow("bbox=")]
    [DataRow("limit=0")]
    [DataRow("limit=-5")]
    [DataRow("limit=ten")]
    [DataRow("limit=1.5")]
    [DataRow("after=abc")]
    [DataRow("datetime=yesterday")]
    [DataRow("datetime=../..")]
    [DataRow("datetime=2026-01-31")] // a date alone is not an RFC 3339 date-time
    [DataRow("datetime=2026-01-31/2026-02-28")]
    [DataRow("datetime=2026-01-31T00:00:00")] // no offset
    [DataRow("datetime=2030-01-01T00:00:00Z/2020-01-01T00:00:00Z")] // ends before it starts
    [DataRow("datetime=2026-01-31T01:00:00%2B01:00/2026-01-30T23:59:59Z")] // ends before it starts once the offsets are counted
    [DataRow("f=html")]
    [DataRow("jurisdictionID=3")] // a filter of the map's own endpoints, not of these
    [DataRow("bbox-crs=http://www.opengis.net/def/crs/EPSG/0/3857")]
    public async Task Items_BadOrUnknownParametersAreBadRequests(string query)
    {
        using var json = await GetJsonAsync(_client, $"ogc/collections/Delineations/items?{query}", HttpStatusCode.BadRequest);

        Assert.IsFalse(string.IsNullOrWhiteSpace(json.RootElement.GetProperty("description").GetString()));
        StringAssert.StartsWith(json.RootElement.GetProperty("code").GetString(), "InvalidParameter");
    }

    [TestMethod]
    [DataRow("datetime=2026-01-31T00:00:00Z")]
    [DataRow("datetime=2026-01-31t00:00:00.123456789z")]
    [DataRow("datetime=2020-01-01T00:00:00Z/..")]
    [DataRow("datetime=../2030-01-01T00:00:00%2B01:00")]
    [DataRow("datetime=2020-01-01T00:00:00Z/2030-01-01T00:00:00Z")]
    [DataRow("datetime=2026-01-31T00:00:00Z/2026-01-31T00:00:00Z")]
    [DataRow("datetime=2026-01-31T01:00:00%2B01:00/2026-01-31T00:00:00Z")] // the same instant, written two ways
    [DataRow("f=json")]
    [DataRow("f=geojson")]
    public async Task Items_AcceptADateTimeAndTheJsonFormat(string query)
    {
        Known();
        using var json = await GetJsonAsync(_client, $"ogc/collections/Delineations/items?limit=1&{query}");

        Assert.AreEqual(1, json.RootElement.GetProperty("features").GetArrayLength(), "The layers carry no dates, so a date selects every feature.");
    }

    [TestMethod]
    public async Task Item_IsOneFeatureWithLinksAndAMissingOneIsNotFound()
    {
        var known = Known();
        var response = await _client.GetAsync($"ogc/collections/Delineations/items/{known.DelineationID}");
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.AreEqual("application/geo+json", response.Content.Headers.ContentType!.MediaType);

        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.AreEqual("Feature", json.RootElement.GetProperty("type").GetString());
        Assert.AreEqual(known.DelineationID, json.RootElement.GetProperty("id").GetInt32());
        CollectionAssert.AreEqual(PublishedDelineationColumns, json.RootElement.GetProperty("properties").EnumerateObject().Select(p => p.Name).ToList());
        Assert.AreEqual($"http://localhost/ogc/collections/Delineations/items/{known.DelineationID}", Link(json.RootElement, "self"));
        Assert.AreEqual("http://localhost/ogc/collections/Delineations", Link(json.RootElement, "collection"));

        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Delineations/items/-1")).StatusCode);
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("ogc/collections/Delineations/items/abc")).StatusCode);
    }

    // ---- how the endpoints sit in a host ----

    [TestMethod]
    public async Task Head_AnswersAsGetDoesWithoutABody()
    {
        var response = await _client.SendAsync(new HttpRequestMessage(HttpMethod.Head, "ogc/collections"));

        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.AreEqual("application/json", response.Content.Headers.ContentType!.MediaType);
        Assert.AreEqual(0, (await response.Content.ReadAsByteArrayAsync()).Length);
    }

    [TestMethod]
    public async Task ABrowserOnAnySiteMayRead_ButOnlyRead()
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "ogc/collections");
        request.Headers.Add("Origin", "https://maps.example.org");
        var response = await _client.SendAsync(request);
        Assert.AreEqual("*", response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.IsFalse(response.Headers.Contains("Access-Control-Allow-Credentials"));
        CollectionAssert.Contains(response.Headers.GetValues("Access-Control-Expose-Headers").SelectMany(x => x.Split(',')).Select(x => x.Trim()).ToList(),
            "Content-Crs", "A browser may read which system the coordinates are in.");

        Assert.AreEqual(HttpStatusCode.MethodNotAllowed, (await _client.PostAsync("ogc/collections/Delineations/items", new StringContent("{}"))).StatusCode);
        Assert.AreEqual(HttpStatusCode.MethodNotAllowed, (await _client.DeleteAsync("ogc/collections/Delineations/items/1")).StatusCode);
        Assert.AreEqual(HttpStatusCode.MethodNotAllowed, (await _client.PutAsync("ogc/collections/Delineations/items/1", new StringContent("{}"))).StatusCode);
    }

    /// <summary>Refuses every request that brings no key, as the external API's own scheme does.</summary>
    private sealed class KeyRequiredHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("x-api-key", out var key) || key != "good")
            {
                return Task.FromResult(AuthenticateResult.Fail("API key was not provided"));
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "1")], Scheme.Name);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
        }
    }

    [TestMethod]
    public async Task InAHostWhoseOtherEndpointsNeedAKey_TheseNeedNone()
    {
        // Stricter than the external API, which marks each of its controllers [Authorize]: here every
        // endpoint needs a key unless it says otherwise.
        var host = await StartHostAsync(TestRegistry(),
            services: services =>
            {
                services.AddAuthentication("ApiKeyScheme").AddScheme<AuthenticationSchemeOptions, KeyRequiredHandler>("ApiKeyScheme", _ => { });
                services.AddAuthorizationBuilder().SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
            },
            endpoints: app => app.MapGet("/land-use/statistics", () => "protected"));
        try
        {
            using var client = host.GetTestClient();
            Assert.AreEqual(HttpStatusCode.Unauthorized, (await client.GetAsync("land-use/statistics")).StatusCode, "The host's own endpoint still refuses a caller with no key.");
            var withKey = new HttpRequestMessage(HttpMethod.Get, "land-use/statistics");
            withKey.Headers.Add("x-api-key", "good");
            Assert.AreEqual(HttpStatusCode.OK, (await client.SendAsync(withKey)).StatusCode);

            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/conformance")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/collections")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/collections/Delineations")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/collections/Delineations/items?limit=1")).StatusCode);
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    [TestMethod]
    public async Task OneAddressIsHeldToItsRequestsAMinute()
    {
        var host = await StartHostAsync(TestRegistry(), requestsPerMinute: 2);
        try
        {
            using var client = host.GetTestClient();
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/conformance")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc")).StatusCode);
            Assert.AreEqual(HttpStatusCode.TooManyRequests, (await client.GetAsync("ogc/conformance")).StatusCode, "The third request inside the minute.");
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    /// <summary>Counts the keys it is asked to check, as the external API's scheme looks each one up in the database.</summary>
    private sealed class KeyCountingHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public static int KeysChecked;

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (Request.Headers.ContainsKey("x-api-key"))
            {
                Interlocked.Increment(ref KeysChecked);
            }

            return Task.FromResult(AuthenticateResult.NoResult());
        }
    }

    [TestMethod]
    public async Task ARequestOverTheLimit_IsTurnedAwayBeforeItsKeyIsChecked()
    {
        // A host's default scheme runs for every request, these endpoints included. A caller who sends a
        // key with each request must not get a key check out of the requests the limit refuses.
        KeyCountingHandler.KeysChecked = 0;
        var host = await StartHostAsync(TestRegistry(), requestsPerMinute: 2,
            services: services => services.AddAuthentication("ApiKeyScheme").AddScheme<AuthenticationSchemeOptions, KeyCountingHandler>("ApiKeyScheme", _ => { }));
        try
        {
            using var client = host.GetTestClient();
            var statuses = new List<HttpStatusCode>();
            for (var i = 0; i < 5; i++)
            {
                var request = new HttpRequestMessage(HttpMethod.Get, "ogc/conformance");
                request.Headers.Add("x-api-key", Guid.NewGuid().ToString());
                statuses.Add((await client.SendAsync(request)).StatusCode);
            }

            CollectionAssert.AreEqual(
                new[] { HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests }, statuses);
            Assert.AreEqual(2, KeyCountingHandler.KeysChecked, "Only the two requests inside the limit should reach the key check.");
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    // ---- a collection's extent ----

    private sealed class ManualTimeProvider : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 1, 31, 0, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static readonly NetTopologySuite.Geometries.Envelope OrangeCounty = new(-118.1, -117.4, 33.4, 33.95);

    [TestMethod]
    public async Task Extent_RequestsThatArriveTogether_ReadTheLayerOnce()
    {
        var layer = OgcCollection.FromMapLayer(TestRegistry().Get(MapLayerKey.Delineations));
        var reads = 0;
        var reading = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var extents = new OgcCollectionExtents(
            async (_, _, _) =>
            {
                Interlocked.Increment(ref reads);
                await reading.Task;
                return OrangeCounty;
            },
            (_, _) => Task.FromResult(7L), new ManualTimeProvider(), Microsoft.Extensions.Logging.Abstractions.NullLogger<OgcCollectionExtents>.Instance);

        var requests = Enumerable.Range(0, 20).Select(_ => Task.Run(() => extents.GetAsync(layer, CancellationToken.None))).ToList();
        await Task.Delay(200);
        reading.SetResult();
        var boxes = await Task.WhenAll(requests);

        Assert.AreEqual(1, reads, "The whole-layer read should run once, however many requests were waiting for it.");
        Assert.IsTrue(boxes.All(x => OrangeCounty.Equals(x)));
        Assert.AreEqual(OrangeCounty, await extents.GetAsync(layer, CancellationToken.None));
        Assert.AreEqual(1, reads, "And not again while the layer's data is at the same version.");
    }

    [TestMethod]
    public async Task Extent_IsReadAgainWhenTheLayersDataChanges()
    {
        var layer = OgcCollection.FromMapLayer(TestRegistry().Get(MapLayerKey.Delineations));
        var reads = 0;
        var version = 7L;
        var extents = new OgcCollectionExtents(
            (_, _, _) => Task.FromResult<NetTopologySuite.Geometries.Envelope?>(new NetTopologySuite.Geometries.Envelope(0, Interlocked.Increment(ref reads), 0, 1)),
            (_, _) => Task.FromResult(version), new ManualTimeProvider(), Microsoft.Extensions.Logging.Abstractions.NullLogger<OgcCollectionExtents>.Instance);

        Assert.AreEqual(1, (await extents.GetAsync(layer, CancellationToken.None))!.MaxX);
        Assert.AreEqual(1, (await extents.GetAsync(layer, CancellationToken.None))!.MaxX);

        version = 8;
        Assert.AreEqual(2, (await extents.GetAsync(layer, CancellationToken.None))!.MaxX, "A new version of the data has a box of its own.");
        Assert.AreEqual(2, reads);
    }

    [TestMethod]
    public async Task Extent_AFailedRead_IsNotRepeatedByTheRequestsWaitingOnIt_AndIsTriedAgainAfterAMinute()
    {
        var layer = OgcCollection.FromMapLayer(TestRegistry().Get(MapLayerKey.Delineations));
        var reads = 0;
        var fail = true;
        var reading = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var time = new ManualTimeProvider();
        var extents = new OgcCollectionExtents(
            async (_, _, _) =>
            {
                Interlocked.Increment(ref reads);
                await reading.Task;
                return fail ? throw new TimeoutException("The statement ran out of time.") : OrangeCounty;
            },
            (_, _) => Task.FromResult(7L), time, Microsoft.Extensions.Logging.Abstractions.NullLogger<OgcCollectionExtents>.Instance);

        var requests = Enumerable.Range(0, 20).Select(_ => Task.Run(() => extents.GetAsync(layer, CancellationToken.None))).ToList();
        await Task.Delay(200);
        reading.SetResult();
        var boxes = await Task.WhenAll(requests);

        Assert.AreEqual(1, reads, "The requests that waited on the failed read should not each try it again.");
        Assert.IsTrue(boxes.All(x => x == null), "The collection is served without a box.");

        fail = false;
        time.Now += TimeSpan.FromSeconds(59);
        Assert.IsNull(await extents.GetAsync(layer, CancellationToken.None));
        Assert.AreEqual(1, reads, "Not tried again inside the minute.");

        time.Now += TimeSpan.FromSeconds(2);
        Assert.AreEqual(OrangeCounty, await extents.GetAsync(layer, CancellationToken.None));
        Assert.AreEqual(2, reads);
    }

    [TestMethod]
    public async Task AHostThatOnlyLoadsTheKitsControllers_DoesNotServeTheseEndpoints()
    {
        // The way Neptune.API hosts the kit: its controllers as an application part, and nothing mapped
        // by hand. The OGC endpoints are not controllers, so that host has none of them.
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddControllers().AddApplicationPart(typeof(MapLayersController).Assembly);
        builder.Services.AddMapLayers(o => o.ConnectionString = TestDatabase.ConnectionString);
        builder.Services.AddSingleton(TestRegistry());
        builder.Services.AddSingleton<IMapLayerFileStore>(new FolderMapLayerFileStore(System.IO.Path.GetTempPath()));
        var app = builder.Build();
        app.MapControllers();
        await app.StartAsync();
        try
        {
            using var client = app.GetTestClient();
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("map-layers")).StatusCode, "The map's own endpoints are there.");
            foreach (var path in new[] { "ogc", "ogc/conformance", "ogc/collections", "ogc/collections/Delineations", "ogc/collections/Delineations/items" })
            {
                Assert.AreEqual(HttpStatusCode.NotFound, (await client.GetAsync(path)).StatusCode, path);
            }

            var routes = app.Services.GetRequiredService<Microsoft.AspNetCore.Routing.EndpointDataSource>().Endpoints
                .OfType<Microsoft.AspNetCore.Routing.RouteEndpoint>().Select(e => e.RoutePattern.RawText ?? "").ToList();
            Assert.IsFalse(routes.Any(r => r.Contains("collections", StringComparison.OrdinalIgnoreCase) || r.Contains("conformance", StringComparison.OrdinalIgnoreCase)),
                "No route of the host is an OGC route.");
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [TestMethod]
    public async Task AHostThatWantsOnlyTheseEndpoints_CanLeaveTheMapsOwnOut()
    {
        // The way the external API hosts the kit. A web project picks up the controllers of a library it
        // references without being asked; here the library is added by hand to stand for that.
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddCors();
        builder.Services.AddControllers().AddApplicationPart(typeof(MapLayersController).Assembly).WithoutMapLayerControllers();
        builder.Services.AddMapLayers(o => o.ConnectionString = TestDatabase.ConnectionString);
        builder.Services.AddSingleton(TestRegistry());
        builder.Services.AddOgcFeatures();
        var app = builder.Build();
        app.UseRouting();
        app.UseCors();
        app.MapControllers();
        app.MapOgcFeatures();
        await app.StartAsync();
        try
        {
            using var client = app.GetTestClient();
            Assert.AreEqual(HttpStatusCode.OK, (await client.GetAsync("ogc/collections")).StatusCode);
            Assert.AreEqual(HttpStatusCode.NotFound, (await client.GetAsync("map-layers")).StatusCode, "The layer manifest is the main API's.");
            Assert.AreEqual(HttpStatusCode.NotFound, (await client.GetAsync("map-layers/Delineations/tiles/14/2829/6548.pbf")).StatusCode);
            Assert.AreEqual(HttpStatusCode.NotFound, (await client.GetAsync("map-layers/Delineations/features?ids=1")).StatusCode,
                "The map's feature endpoint serves columns that are not published.");
        }
        finally
        {
            await app.StopAsync();
            await app.DisposeAsync();
        }
    }

    [TestMethod]
    public void NeptuneApisDefinition_HasNoOgcPaths()
    {
        var directory = new System.IO.DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null && !System.IO.File.Exists(System.IO.Path.Combine(directory.FullName, "Neptune.sln")))
        {
            directory = directory.Parent;
        }

        Assert.IsNotNull(directory, "The tests run from inside the repository.");
        var swagger = System.IO.Path.Combine(directory.FullName, "Neptune.API", "swagger.json");
        using var json = JsonDocument.Parse(System.IO.File.ReadAllText(swagger));

        var paths = json.RootElement.GetProperty("paths").EnumerateObject().Select(p => p.Name).ToList();
        Assert.IsTrue(paths.Any(p => p.StartsWith("/map-layers", StringComparison.Ordinal)), "The definition is the one that holds the map's endpoints.");
        Assert.IsFalse(paths.Any(p => p.StartsWith("/ogc", StringComparison.OrdinalIgnoreCase) || p.Contains("/collections", StringComparison.OrdinalIgnoreCase)),
            "Neptune.API serves no OGC endpoint: outside consumers are served by the external API only.");
    }

    // ---- parameters, without a host ----

    [TestMethod]
    public void Titles_AreTheLayerKeyAsWords()
    {
        var registry = NeptuneMapLayers.CreateRegistry();
        string TitleOf(MapLayerKey key) => OgcCollection.FromMapLayer(registry.Get(key)).Title;

        Assert.AreEqual("Delineations", TitleOf(MapLayerKey.Delineations));
        Assert.AreEqual("Land Use Blocks", TitleOf(MapLayerKey.LandUseBlocks));
        Assert.AreEqual("Water Quality Management Plans", TitleOf(MapLayerKey.WaterQualityManagementPlans));
        Assert.AreEqual("OCTA Prioritizations", TitleOf(MapLayerKey.OCTAPrioritizations));
        Assert.AreEqual("Planning Treatment BMP Point Locations", OgcCollections.TitleOf("PlanningTreatmentBMPPointLocations"));
    }

    [TestMethod]
    public void Limit_DefaultsClampsAndRefuses()
    {
        Assert.IsTrue(OgcQuery.TryParseLimit(null, 100, 2000, out var value, out _));
        Assert.AreEqual(100, value);
        Assert.IsTrue(OgcQuery.TryParseLimit(null, 100, 50, out value, out _));
        Assert.AreEqual(50, value, "The default never exceeds the maximum.");
        Assert.IsTrue(OgcQuery.TryParseLimit("7", 100, 2000, out value, out _));
        Assert.AreEqual(7, value);
        Assert.IsTrue(OgcQuery.TryParseLimit("99999999999", 100, 2000, out value, out _));
        Assert.AreEqual(2000, value, "Above the maximum is the maximum, not an error.");
        Assert.IsFalse(OgcQuery.TryParseLimit("0", 100, 2000, out _, out var error));
        Assert.IsNotNull(error);
        Assert.IsFalse(OgcQuery.TryParseLimit("", 100, 2000, out _, out _));
    }

    [TestMethod]
    public void Bbox_BecomesTheAreaItNames()
    {
        Assert.IsTrue(OgcQuery.TryParseBbox(null, out var area, out _));
        Assert.IsNull(area, "No box, no area.");

        Assert.IsTrue(OgcQuery.TryParseBbox("-118, 33.5, -117.5, 34", out area, out _));
        Assert.AreEqual(new NetTopologySuite.Geometries.Envelope(-118, -117.5, 33.5, 34), area!.EnvelopeInternal);

        Assert.IsTrue(OgcQuery.TryParseBbox("170,-10,-170,10", out area, out _));
        Assert.AreEqual(2, area!.NumGeometries, "Across the antimeridian is two boxes.");

        Assert.IsTrue(OgcQuery.TryParseBbox("-117.8,33.7,-117.8,33.7", out area, out _));
        Assert.IsTrue(area!.Area > 0, "A box that is a single point is given a sliver of width, so the database can test what meets it.");

        Assert.IsFalse(OgcQuery.TryParseBbox("NaN,0,1,1", out _, out var error));
        Assert.IsNotNull(error);
    }
}
