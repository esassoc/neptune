using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Tests;

/// <summary>
/// The map-layer endpoints through the real HTTP pipeline (routing, content negotiation, compression,
/// range processing), hosted the way an application hosts the kit: as an application part with nothing
/// else around it. The controller-level tests can't see a response's status and headers as they go out.
/// </summary>
[TestClass]
public class MapLayerHttpTests
{
    private static IHost _host = null!;
    private static HttpClient _client = null!;
    private static string _tileFolder = null!;
    private const long BuiltVersion = 987654;

    [ClassInitialize]
    public static async Task StartHost(TestContext _)
    {
        _tileFolder = Path.Combine(Path.GetTempPath(), "neptune-map-layer-http-tests", Guid.NewGuid().ToString("N"));
        var store = new FolderMapLayerFileStore(_tileFolder);
        using (var content = new MemoryStream(Enumerable.Range(0, 256).Select(i => (byte)i).ToArray()))
        {
            await store.WriteAsync(MapLayerKey.Parcels, BuiltVersion, content, CancellationToken.None);
        }

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddControllers()
            .AddApplicationPart(typeof(MapLayersController).Assembly)
            .AddJsonOptions(o =>
            {
                o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
                o.JsonSerializerOptions.PropertyNamingPolicy = null;
            });
        builder.Services.AddMapLayers(o => o.ConnectionString = TestDatabase.ConnectionString);
        builder.Services.AddSingleton<IMapLayerFileStore>(store);
        builder.Services.AddResponseCompression(o =>
        {
            o.EnableForHttps = true;
            o.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(["application/json", MapLayersController.VectorTileContentType]);
        });

        var app = builder.Build();
        app.UseResponseCompression();
        app.MapControllers();
        await app.StartAsync();
        _host = app;
        _client = app.GetTestClient();
    }

    [ClassCleanup]
    public static async Task StopHost()
    {
        _client.Dispose();
        await _host.StopAsync();
        _host.Dispose();
        if (Directory.Exists(_tileFolder))
        {
            Directory.Delete(_tileFolder, recursive: true);
        }
    }

    [TestMethod]
    public async Task Manifest_IsJsonWithEnumNamesAndUrlTemplates()
    {
        var response = await _client.GetAsync("map-layers");

        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var layers = json.RootElement.GetProperty("Layers").EnumerateArray().ToList();
        var delineations = layers.Single(l => l.GetProperty("Key").GetString() == "Delineations");
        Assert.AreEqual("Live", delineations.GetProperty("Refresh").GetString());
        Assert.AreEqual("Tiles", delineations.GetProperty("Serving").GetString());
        StringAssert.Contains(delineations.GetProperty("TilesUrl").GetString(), "{z}/{x}/{y}.pbf");
    }

    [TestMethod]
    public async Task Tile_ErrorsKeepTheirOwnStatus()
    {
        Assert.AreEqual(HttpStatusCode.BadRequest, (await _client.GetAsync("map-layers/Delineations/tiles/14/2829/6548.pbf?colour=red")).StatusCode,
            "An undeclared parameter is a bad request (not 406 from the tile's content type being forced onto the error).");
        Assert.AreEqual(HttpStatusCode.BadRequest, (await _client.GetAsync("map-layers/Delineations/tiles/14/2829/6548.pbf?jurisdictionID=abc")).StatusCode);
        Assert.AreEqual(HttpStatusCode.BadRequest, (await _client.GetAsync("map-layers/Delineations/tiles/2/9/0.pbf")).StatusCode);
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("map-layers/Person/tiles/14/2829/6548.pbf")).StatusCode);
        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync("map-layers/Delineations/tiles/14/2829/abc.pbf")).StatusCode, "A non-numeric tile address matches no route.");
        Assert.AreEqual(HttpStatusCode.NoContent, (await _client.GetAsync("map-layers/Delineations/tiles/5/5/12.pbf")).StatusCode, "Below the layer's minimum zoom.");
        Assert.AreEqual(HttpStatusCode.BadRequest, (await _client.GetAsync("map-layers/Delineations/tiles/17/22636/52388.pbf")).StatusCode,
            "Above the layer's maximum zoom: the map magnifies the maximum zoom's tiles, so nothing is built there.");
    }

    /// <summary>
    /// The address the uptime monitor fetches (neptune.tf, map_layer_tile_test), which expects a 200: the
    /// zoom 8 Jurisdictions tile over Orange County. If this tile were ever empty the endpoint would answer
    /// 204 and the monitor would alert.
    /// </summary>
    [TestMethod]
    public async Task TheMonitoredTile_HasData()
    {
        var response = await _client.GetAsync("map-layers/Jurisdictions/tiles/8/44/102.pbf");

        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.AreEqual(MapLayersController.VectorTileContentType, response.Content.Headers.ContentType!.MediaType);
        Assert.IsTrue((await response.Content.ReadAsByteArrayAsync()).Length > 0);
    }

    [TestMethod]
    public async Task Tile_IsCompressedWhenTheClientAsks()
    {
        // Find a tile with something in it: the one over the first delineation.
        var manifest = await _client.GetStringAsync("map-layers/Delineations/in?bbox=-117.83,33.75,-117.80,33.77");
        if (!manifest.Contains("\"Feature\""))
        {
            Assert.Inconclusive("No delineations in the sample area of this database.");
        }

        const string tile = "map-layers/Delineations/tiles/14/2829/6548.pbf";
        var plain = await _client.GetAsync(tile);
        Assert.AreEqual(HttpStatusCode.OK, plain.StatusCode);
        Assert.AreEqual(MapLayersController.VectorTileContentType, plain.Content.Headers.ContentType!.MediaType);
        var plainLength = (await plain.Content.ReadAsByteArrayAsync()).Length;

        var request = new HttpRequestMessage(HttpMethod.Get, tile);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));
        var compressed = await _client.SendAsync(request);

        Assert.AreEqual("br", compressed.Content.Headers.ContentEncoding.Single());
        Assert.IsTrue((await compressed.Content.ReadAsByteArrayAsync()).Length < plainLength);
    }

    [TestMethod]
    public async Task Pmtiles_AnswersAByteRangeWithJustThatRange()
    {
        var request = new HttpRequestMessage(HttpMethod.Get, $"map-layers/Parcels/pmtiles?v={BuiltVersion}");
        request.Headers.Range = new RangeHeaderValue(16, 31);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));

        var response = await _client.SendAsync(request);

        Assert.AreEqual(HttpStatusCode.PartialContent, response.StatusCode);
        Assert.AreEqual(MapLayerFiles.ContentType, response.Content.Headers.ContentType!.MediaType);
        Assert.AreEqual(16, response.Content.Headers.ContentRange!.From);
        Assert.AreEqual(31, response.Content.Headers.ContentRange.To);
        Assert.AreEqual(256, response.Content.Headers.ContentRange.Length);
        Assert.AreEqual(0, response.Content.Headers.ContentEncoding.Count, "A PMTiles file is read by byte offset, so it must not be re-compressed in transit.");
        CollectionAssert.AreEqual(Enumerable.Range(16, 16).Select(i => (byte)i).ToArray(), await response.Content.ReadAsByteArrayAsync());
        StringAssert.Contains(response.Headers.CacheControl!.ToString(), "immutable");
        Assert.IsNotNull(response.Headers.ETag);

        Assert.AreEqual(HttpStatusCode.NotFound, (await _client.GetAsync($"map-layers/Parcels/pmtiles?v={BuiltVersion + 1}")).StatusCode);
    }

    [TestMethod]
    public async Task Features_AreGeoJsonAndBadRequestsSayWhy()
    {
        var bad = await _client.GetAsync("map-layers/Delineations/features?ids=1,x");
        Assert.AreEqual(HttpStatusCode.BadRequest, bad.StatusCode);
        StringAssert.Contains(await bad.Content.ReadAsStringAsync(), "ids");

        // An id nothing has: an empty collection, not an error.
        var none = await _client.GetAsync("map-layers/Delineations/features?ids=2147483647");
        Assert.AreEqual(HttpStatusCode.OK, none.StatusCode);
        Assert.AreEqual("no-cache", none.Headers.CacheControl!.ToString());
        using var json = JsonDocument.Parse(await none.Content.ReadAsStringAsync());
        Assert.AreEqual("FeatureCollection", json.RootElement.GetProperty("type").GetString());
        Assert.AreEqual(0, json.RootElement.GetProperty("features").GetArrayLength());
    }
}
