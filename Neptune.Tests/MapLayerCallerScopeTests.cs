using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using NetTopologySuite.IO.VectorTiles.Mapbox;
using Neptune.API.Services;
using Neptune.EFModels.Entities;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Tests;

/// <summary>
/// NPT-1165 requirement 29: the app's map layers whose rows belong to a jurisdiction, read through each
/// caller's scope. The first half runs the map endpoints through the real HTTP pipeline with a stand-in for
/// the sign-in (the scope each test gives), against the real database, read-only. The second half checks
/// Neptune's own rules (<see cref="MapLayerCallerScopes"/>), and that what they give the public is what the
/// BMP and WQMP lists show the public.
/// </summary>
[TestClass]
public class MapLayerCallerScopeTests
{
    private const long BuiltVersion = 4242;

    /// <summary>A jurisdiction with delineations, one of them with a point inside it, and another jurisdiction's.</summary>
    private sealed record Known(int StormwaterJurisdictionID, int OwnDelineationID, double OwnX, double OwnY, int OtherDelineationID, double OtherX, double OtherY);

    private static Known? _known;

    [ClassInitialize]
    public static async Task FindAJurisdiction(TestContext _)
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            declare @jurisdictionID int = (select top 1 StormwaterJurisdictionID from dbo.vMapLayerDelineation
                group by StormwaterJurisdictionID having count(*) between 2 and 3000 order by count(*) desc);
            select top 1 @jurisdictionID, own.DelineationID, own.DelineationGeometry.STPointOnSurface().STX, own.DelineationGeometry.STPointOnSurface().STY,
                other.DelineationID, other.DelineationGeometry.STPointOnSurface().STX, other.DelineationGeometry.STPointOnSurface().STY
            from dbo.vMapLayerDelineation own
            cross join dbo.vMapLayerDelineation other
            where own.StormwaterJurisdictionID = @jurisdictionID and other.StormwaterJurisdictionID <> @jurisdictionID
                and own.DelineationGeometry.STArea() > 1e-7 and other.DelineationGeometry.STArea() > 1e-7
            order by own.DelineationID, other.DelineationID;
            """;
        await using var reader = await command.ExecuteReaderAsync();
        if (await reader.ReadAsync() && !reader.IsDBNull(0))
        {
            _known = new Known(reader.GetInt32(0), reader.GetInt32(1), reader.GetDouble(2), reader.GetDouble(3), reader.GetInt32(4), reader.GetDouble(5), reader.GetDouble(6));
        }
    }

    private static Known KnownOrInconclusive()
    {
        if (_known == null)
        {
            Assert.Inconclusive("This database has no two jurisdictions with delineations to test against.");
        }

        return _known!;
    }

    private static MapLayerScope OwnJurisdiction(Known known) =>
        MapLayerCallerScopes.ScopeFor(MapLayerKey.Delineations, new MapLayerCallerScopes.Caller(false, [known.StormwaterJurisdictionID], null));

    /// <summary>
    /// A host whose Delineations and Land Use Blocks (or <c>limited</c>, when given) are limited by the scope
    /// <c>scope</c> gives at the time of each request.
    /// </summary>
    private sealed class Host : IAsyncDisposable
    {
        private readonly WebApplication _app;
        private readonly string _folder;
        public HttpClient Client { get; }

        private Host(WebApplication app, string folder)
        {
            _app = app;
            _folder = folder;
            Client = app.GetTestClient();
        }

        public static async Task<Host> StartAsync(Func<MapLayerScope> scope, MapLayerKey[]? limited = null, Func<IMapLayerFileStore, Task>? files = null)
        {
            var folder = Path.Combine(Path.GetTempPath(), "neptune-map-layer-scope-tests", Guid.NewGuid().ToString("N"));
            var store = new FolderMapLayerFileStore(folder);
            using (var content = new MemoryStream(Enumerable.Range(0, 64).Select(i => (byte)i).ToArray()))
            {
                await store.WriteAsync(MapLayerKey.LandUseBlocks, BuiltVersion, content, CancellationToken.None);
            }

            if (files != null)
            {
                await files(store);
            }

            limited ??= [MapLayerKey.Delineations, MapLayerKey.LandUseBlocks];

            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseTestServer();
            builder.Logging.SetMinimumLevel(LogLevel.Warning);
            builder.Services.AddControllers()
                .AddApplicationPart(typeof(MapLayersController).Assembly)
                .AddJsonOptions(o =>
                {
                    o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
                    o.JsonSerializerOptions.PropertyNamingPolicy = null;
                });
            builder.Services.AddMapLayers(o =>
            {
                o.ConnectionString = TestDatabase.ConnectionString;
                o.ResolveScope = (_, layer, _) => Task.FromResult(limited.Contains(layer.Key) ? scope() : null);
            });
            builder.Services.AddSingleton<IMapLayerFileStore>(store);

            var app = builder.Build();
            app.MapControllers();
            await app.StartAsync();
            return new Host(app, folder);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await _app.StopAsync();
            await _app.DisposeAsync();
            if (Directory.Exists(_folder))
            {
                Directory.Delete(_folder, recursive: true);
            }
        }
    }

    private static async Task<List<JsonElement>> FeaturesAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode, body);
        Assert.IsTrue(response.Headers.CacheControl?.Private == true, $"Cache-Control is {response.Headers.CacheControl}");
        using var json = JsonDocument.Parse(body);
        return json.RootElement.GetProperty("features").EnumerateArray().Select(x => x.Clone()).ToList();
    }

    private static int Property(JsonElement feature, string name) => feature.GetProperty("properties").GetProperty(name).GetInt32();

    private static (int X, int Y) TileAt(double longitude, double latitude, int z)
    {
        var tilesPerSide = Math.Pow(2, z);
        var x = (int)Math.Floor((longitude + 180d) / 360d * tilesPerSide);
        var latitudeRadians = latitude * Math.PI / 180d;
        var y = (int)Math.Floor((1d - Math.Log(Math.Tan(latitudeRadians) + 1d / Math.Cos(latitudeRadians)) / Math.PI) / 2d * tilesPerSide);
        return (x, y);
    }

    private static async Task<List<(int ID, int JurisdictionID)>> TileAsync(HttpClient client, string tokenParameter, double longitude, double latitude)
    {
        const int z = 14;
        var (x, y) = TileAt(longitude, latitude, z);
        var response = await client.GetAsync($"map-layers/Delineations/tiles/{z}/{x}/{y}.pbf{tokenParameter}");
        if (response.StatusCode == HttpStatusCode.NoContent)
        {
            return [];
        }

        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        using var stream = new MemoryStream(await response.Content.ReadAsByteArrayAsync());
        var tile = new MapboxTileReader().Read(stream, new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, z), VectorTileEncoder.FeatureIDAttribute);
        return tile.Layers.SelectMany(l => l.Features)
            .Select(f => (Convert.ToInt32(f.Attributes["DelineationID"]), Convert.ToInt32(f.Attributes["StormwaterJurisdictionID"]))).ToList();
    }

    // ---- the manifest ----

    [TestMethod]
    public async Task Manifest_MarksTheLimitedLayers_AndGivesTheirTilesTheScopesOwnUrls()
    {
        var known = KnownOrInconclusive();
        var scope = OwnJurisdiction(known);
        await using var host = await Host.StartAsync(() => scope);

        var response = await host.Client.GetAsync("map-layers");
        Assert.IsTrue(response.Headers.CacheControl?.Private == true, "The URLs in it are the caller's.");
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var layers = json.RootElement.GetProperty("Layers").EnumerateArray().ToDictionary(x => x.GetProperty("Key").GetString()!, x => x.Clone());

        Assert.IsTrue(layers["Delineations"].GetProperty("LimitedByCaller").GetBoolean());
        StringAssert.Contains(layers["Delineations"].GetProperty("TilesUrl").GetString(), "&s=" + scope.UrlToken);
        Assert.IsFalse(layers["Parcels"].GetProperty("LimitedByCaller").GetBoolean());
        Assert.IsFalse(layers["Parcels"].GetProperty("TilesUrl").GetString()!.Contains("&s=", StringComparison.Ordinal));
    }

    // ---- tiles ----

    [TestMethod]
    public async Task Tile_HoldsOnlyTheScopesJurisdiction()
    {
        var known = KnownOrInconclusive();
        var scope = OwnJurisdiction(known);
        await using var host = await Host.StartAsync(() => scope);

        var own = await TileAsync(host.Client, "?s=" + scope.UrlToken, known.OwnX, known.OwnY);
        CollectionAssert.Contains(own.Select(x => x.ID).ToList(), known.OwnDelineationID);
        Assert.IsTrue(own.All(x => x.JurisdictionID == known.StormwaterJurisdictionID));

        var other = await TileAsync(host.Client, "?s=" + scope.UrlToken, known.OtherX, known.OtherY);
        Assert.IsTrue(other.All(x => x.JurisdictionID == known.StormwaterJurisdictionID), "Another jurisdiction's delineations are left out of the tile.");
        CollectionAssert.DoesNotContain(other.Select(x => x.ID).ToList(), known.OtherDelineationID);
    }

    [TestMethod]
    public async Task Tile_IsKeptByTheCallersBrowserOnly_AndNotAtAllUnderAnotherScopesUrl()
    {
        var known = KnownOrInconclusive();
        var scope = OwnJurisdiction(known);
        await using var host = await Host.StartAsync(() => scope);
        var (x, y) = TileAt(known.OwnX, known.OwnY, 14);

        var right = await host.Client.GetAsync($"map-layers/Delineations/tiles/14/{x}/{y}.pbf?s={scope.UrlToken}");
        Assert.IsTrue(right.Headers.CacheControl!.Private, right.Headers.CacheControl.ToString());
        Assert.IsFalse(right.Headers.CacheControl.Public);
        Assert.IsNotNull(right.Headers.CacheControl.MaxAge);

        foreach (var url in new[] { $"map-layers/Delineations/tiles/14/{x}/{y}.pbf?s=0000000000000000", $"map-layers/Delineations/tiles/14/{x}/{y}.pbf" })
        {
            var wrong = await host.Client.GetAsync(url);
            Assert.AreEqual(HttpStatusCode.OK, wrong.StatusCode, url);
            Assert.IsTrue(wrong.Headers.CacheControl!.NoStore, $"{url}: {wrong.Headers.CacheControl}");
        }
    }

    [TestMethod]
    public async Task Tile_IsCachedPerScope()
    {
        var known = KnownOrInconclusive();
        var current = MapLayerScope.Nothing;
        await using var host = await Host.StartAsync(() => current);

        Assert.AreEqual(0, (await TileAsync(host.Client, "", known.OwnX, known.OwnY)).Count, "No rows.");

        current = OwnJurisdiction(known);
        var own = await TileAsync(host.Client, "", known.OwnX, known.OwnY);
        CollectionAssert.Contains(own.Select(x => x.ID).ToList(), known.OwnDelineationID, "Not the tile built for the other scope.");

        current = MapLayerScope.Everything;
        var everything = await TileAsync(host.Client, "", known.OtherX, known.OtherY);
        CollectionAssert.Contains(everything.Select(x => x.ID).ToList(), known.OtherDelineationID);
    }

    // ---- whole features ----

    [TestMethod]
    public async Task FeaturesByID_AtAPointAndInABox_HoldOnlyTheScopesJurisdiction()
    {
        var known = KnownOrInconclusive();
        var scope = OwnJurisdiction(known);
        await using var host = await Host.StartAsync(() => scope);
        var client = host.Client;

        var byID = await FeaturesAsync(await client.GetAsync($"map-layers/Delineations/features?ids={known.OwnDelineationID},{known.OtherDelineationID}"));
        CollectionAssert.AreEqual(new[] { known.OwnDelineationID }, byID.Select(f => Property(f, "DelineationID")).ToArray());

        var posted = await FeaturesAsync(await client.PostAsJsonAsync("map-layers/Delineations/features", new MapLayerFeatureIDsDto { IDs = [known.OtherDelineationID] }));
        Assert.AreEqual(0, posted.Count);

        var atOwn = await FeaturesAsync(await client.GetAsync(FormattableString.Invariant($"map-layers/Delineations/at?longitude={known.OwnX}&latitude={known.OwnY}")));
        CollectionAssert.Contains(atOwn.Select(f => Property(f, "DelineationID")).ToList(), known.OwnDelineationID);

        var atOther = await FeaturesAsync(await client.GetAsync(FormattableString.Invariant($"map-layers/Delineations/at?longitude={known.OtherX}&latitude={known.OtherY}")));
        Assert.IsTrue(atOther.All(f => Property(f, "StormwaterJurisdictionID") == known.StormwaterJurisdictionID), "A click on another jurisdiction's delineation finds none of its.");

        var box = FormattableString.Invariant($"{known.OtherX - 0.01},{known.OtherY - 0.01},{known.OtherX + 0.01},{known.OtherY + 0.01}");
        var inBox = await FeaturesAsync(await client.GetAsync($"map-layers/Delineations/in?bbox={box}"));
        Assert.IsTrue(inBox.All(f => Property(f, "StormwaterJurisdictionID") == known.StormwaterJurisdictionID));
        CollectionAssert.DoesNotContain(inBox.Select(f => Property(f, "DelineationID")).ToList(), known.OtherDelineationID);
    }

    [TestMethod]
    public async Task AnUnlimitedLayer_IsReadWholeAndCachedPublicly()
    {
        await using var host = await Host.StartAsync(() => MapLayerScope.Nothing);
        var response = await host.Client.GetAsync("map-layers/Jurisdictions/tiles/8/44/102.pbf");

        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.IsTrue(response.Headers.CacheControl!.Public);
    }

    // ---- PMTiles files ----

    [TestMethod]
    public async Task ALimitedLayersFile_GoesOnlyToACallerWhoMayReadEveryRow()
    {
        var url = $"map-layers/LandUseBlocks/pmtiles?v={BuiltVersion}";
        await using (var limited = await Host.StartAsync(() => OwnJurisdiction(KnownOrInconclusive())))
        {
            Assert.AreEqual(HttpStatusCode.NotFound, (await limited.Client.GetAsync(url)).StatusCode);
        }

        await using var everything = await Host.StartAsync(() => MapLayerScope.Everything);
        var response = await everything.Client.GetAsync(url);
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.IsTrue(response.Headers.CacheControl!.Private, response.Headers.CacheControl.ToString());
    }

    [TestMethod]
    public async Task ALimitedCallersTile_IsCutFromTheLayersFile_WhenTheFileIsCurrent()
    {
        // Parcels stands in for Land Use Blocks: a layer served from a file, here limited by caller. The file
        // is the test's own, written at the layer's current version, with two made-up parcels in one tile; the
        // caller may read only the first.
        long version;
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            await connection.OpenAsync();
            var current = await MapLayerVersions.ReadCurrentAsync(connection, MapLayerKey.Parcels);
            if (await MapLayerVersions.ReadPmtilesVersionAsync(connection, MapLayerKey.Parcels) != current)
            {
                Assert.Inconclusive("This database has no current Parcels file recorded.");
            }

            version = current;
        }

        const int z = 14, x = 2829, y = 6548;
        var envelope = VectorTileEncoder.TileEnvelope(z, x, y);
        var factory = new NetTopologySuite.Geometries.GeometryFactory(new NetTopologySuite.Geometries.PrecisionModel(), 4326);
        NetTopologySuite.Features.IFeature Parcel(int parcelID, double inset) => new NetTopologySuite.Features.Feature(
            factory.ToGeometry(new NetTopologySuite.Geometries.Envelope(envelope.MinX + envelope.Width * inset, envelope.MinX + envelope.Width * (inset + 0.3),
                envelope.MinY + envelope.Height * 0.2, envelope.MinY + envelope.Height * 0.6)),
            new NetTopologySuite.Features.AttributesTable { { "ParcelID", parcelID }, { VectorTileEncoder.FeatureIDAttribute, parcelID } });
        var archive = MapLayerPmtilesReaderTests.OneTileArchive(z, x, y,
            VectorTileEncoder.Encode(z, x, y, "Parcels", [Parcel(-101, 0.1), Parcel(-202, 0.5)]));

        var scope = new MapLayerScope("only-parcel-101", () => new BoundFilter("[ParcelID] = -101", []), a => Convert.ToInt32(a["ParcelID"]) == -101);
        await using var host = await Host.StartAsync(() => scope, [MapLayerKey.Parcels], async store =>
        {
            using var content = new MemoryStream(archive);
            await store.WriteAsync(MapLayerKey.Parcels, version, content, CancellationToken.None);
        });

        var manifest = JsonDocument.Parse(await host.Client.GetStringAsync("map-layers")).RootElement.GetProperty("Layers").EnumerateArray()
            .Single(l => l.GetProperty("Key").GetString() == "Parcels");
        Assert.AreEqual(JsonValueKind.Null, manifest.GetProperty("PmtilesUrl").ValueKind, "A limited caller is never given the whole file.");

        var response = await host.Client.GetAsync($"map-layers/Parcels/tiles/{z}/{x}/{y}.pbf?v={version}&s={scope.UrlToken}");
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.IsTrue(response.Headers.CacheControl!.Private, response.Headers.CacheControl.ToString());
        using var stream = new MemoryStream(await response.Content.ReadAsByteArrayAsync());
        var parcels = new MapboxTileReader().Read(stream, new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, z), VectorTileEncoder.FeatureIDAttribute)
            .Layers.SelectMany(l => l.Features).Select(f => Convert.ToInt32(f.Attributes["ParcelID"])).ToList();
        // The made-up ids show the tile came from the file, not the database.
        CollectionAssert.AreEqual(new[] { -101 }, parcels);

        // With a filter of the layer's own the tile is built from the database, still within the scope (the file's
        // tile would have held -101).
        var filtered = await host.Client.GetAsync($"map-layers/Parcels/tiles/{z}/{x}/{y}.pbf?v={version}&s={scope.UrlToken}&ids=202");
        Assert.AreEqual(HttpStatusCode.NoContent, filtered.StatusCode);
    }

    // ---- Neptune's rules ----

    private static MapLayerCallerScopes.PublicVisibility SomePublic => new([1, 2], [1, 3], [3]);

    [TestMethod]
    public void AnAdmin_ReadsEveryRowOfEveryLimitedLayer()
    {
        foreach (var layer in MapLayerCallerScopes.LimitedLayers)
        {
            Assert.IsTrue(MapLayerCallerScopes.ScopeFor(layer, new MapLayerCallerScopes.Caller(true, null, null)).IsEverything, layer.ToString());
        }
    }

    [TestMethod]
    public void AJurisdictionUser_ReadsTheirJurisdictionsRowsOfEveryLimitedLayer()
    {
        foreach (var layer in MapLayerCallerScopes.LimitedLayers)
        {
            var scope = MapLayerCallerScopes.ScopeFor(layer, new MapLayerCallerScopes.Caller(false, [5, 3, 5], null));
            Assert.AreEqual("jurisdictions:3,5", scope.Key, layer.ToString());
            var filter = scope.Filter()!;
            Assert.AreEqual("([StormwaterJurisdictionID] in (@scopeJurisdiction0, @scopeJurisdiction1))", filter.Sql);
            CollectionAssert.AreEqual(new object[] { 3, 5 }, filter.Parameters.Select(x => x.Value).ToArray());
            Assert.IsFalse(ReferenceEquals(filter.Parameters[0], scope.Filter()!.Parameters[0]), "A parameter belongs to one command, so each statement gets its own.");

            Assert.AreSame(MapLayerScope.Nothing, MapLayerCallerScopes.ScopeFor(layer, new MapLayerCallerScopes.Caller(false, [], null)), "No jurisdictions, no rows.");
        }
    }

    private static readonly MapLayerKey[] TrashLayers = [MapLayerKey.OnlandVisualTrashAssessmentAreas, MapLayerKey.TrashGeneratingUnits, MapLayerKey.LandUseBlocks];

    [TestMethod]
    public void ThePublic_ReadsTheTrashLayersOfTheJurisdictionsThatShowTheirBMPs()
    {
        var caller = new MapLayerCallerScopes.Caller(false, null, SomePublic);
        foreach (var layer in TrashLayers)
        {
            var scope = MapLayerCallerScopes.ScopeFor(layer, caller);
            Assert.AreEqual("jurisdictions:1,2", scope.Key, layer.ToString());
            Assert.AreEqual("([StormwaterJurisdictionID] in (@scopeJurisdiction0, @scopeJurisdiction1))", scope.Filter()!.Sql);
            Assert.AreEqual(MapLayerCallerScopes.ScopeFor(layer, new MapLayerCallerScopes.Caller(false, [2, 1], null)).UrlToken, scope.UrlToken,
                "The same rows as a user of those jurisdictions, so the same tiles.");

            // Land use blocks are cut from the file by the jurisdiction attribute.
            Assert.IsTrue(scope.KeepsFeature!(new NetTopologySuite.Features.AttributesTable { { "StormwaterJurisdictionID", 2 } }));
            Assert.IsFalse(scope.KeepsFeature!(new NetTopologySuite.Features.AttributesTable { { "StormwaterJurisdictionID", 3 } }));

            var none = new MapLayerCallerScopes.PublicVisibility([], [1], [1]);
            Assert.AreSame(MapLayerScope.Nothing, MapLayerCallerScopes.ScopeFor(layer, new MapLayerCallerScopes.Caller(false, null, none)),
                "No jurisdiction shows its BMPs: no trash rows, whatever the WQMP settings.");
        }
    }

    [TestMethod]
    public void ThePublicsScope_ChangesWithTheJurisdictionsSettings()
    {
        var before = MapLayerCallerScopes.ScopeFor(MapLayerKey.WaterQualityManagementPlans, new MapLayerCallerScopes.Caller(false, null, SomePublic));
        var after = MapLayerCallerScopes.ScopeFor(MapLayerKey.WaterQualityManagementPlans, new MapLayerCallerScopes.Caller(false, null, SomePublic with { InactiveWQMPJurisdictionIDs = [] }));
        Assert.AreNotEqual(before.Key, after.Key);
        Assert.AreNotEqual(before.UrlToken, after.UrlToken, "So the browser asks for new tiles.");

        var none = new MapLayerCallerScopes.PublicVisibility([], [], []);
        Assert.AreSame(MapLayerScope.Nothing, MapLayerCallerScopes.ScopeFor(MapLayerKey.WaterQualityManagementPlans, new MapLayerCallerScopes.Caller(false, null, none)));
        Assert.AreSame(MapLayerScope.Nothing, MapLayerCallerScopes.ScopeFor(MapLayerKey.Delineations, new MapLayerCallerScopes.Caller(false, null, none)));
    }

    [TestMethod]
    public void EveryLimitedLayer_IsRegistered_AndHasAJurisdictionTileAttribute()
    {
        var registry = NeptuneMapLayers.CreateRegistry();
        foreach (var key in MapLayerCallerScopes.LimitedLayers)
        {
            Assert.IsTrue(registry.TryGet(key.ToString(), out var layer), key.ToString());
            CollectionAssert.Contains(layer.TileAttributes.ToList(), MapLayerCallerScopes.JurisdictionColumn, key.ToString());
        }
    }

    private static NeptuneDbContext GetDbContext()
    {
        var builder = new DbContextOptionsBuilder<NeptuneDbContext>();
        builder.UseSqlServer(TestDatabase.ConnectionString, x => { x.CommandTimeout(180); x.UseNetTopologySuite(); });
        return new NeptuneDbContext(builder.Options);
    }

    /// <summary>The ids a scope reads from a view, with the scope's predicate as the map endpoints use it.</summary>
    private static async Task<HashSet<int>> ReadIDsAsync(string view, string idColumn, MapLayerScope scope)
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        var filter = scope.Filter();
        command.CommandText = $"select [{idColumn}] from {view}" + (filter == null ? "" : $" where {filter.Sql}");
        foreach (var parameter in filter?.Parameters ?? [])
        {
            command.Parameters.Add(parameter);
        }

        var ids = new HashSet<int>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            ids.Add(reader.GetInt32(0));
        }

        return ids;
    }

    [TestMethod]
    public async Task ThePublicsDelineations_AreThoseOfTheVerifiedBMPsTheBMPListShowsThem()
    {
        await using var dbContext = GetDbContext();
        var caller = new MapLayerCallerScopes.Caller(false, null, await MapLayerCallerScopes.ListPublicVisibilityAsync(dbContext, CancellationToken.None));
        var scoped = await ReadIDsAsync("dbo.vMapLayerDelineation", "DelineationID", MapLayerCallerScopes.ScopeFor(MapLayerKey.Delineations, caller));

        var publicJurisdictions = await StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonDtoForBMPsAsync(dbContext, null);
        var shownBMPIDs = (await dbContext.TreatmentBMPs.AsNoTracking()
            .Where(x => x.ProjectID == null && x.InventoryIsVerified && publicJurisdictions.Contains(x.StormwaterJurisdictionID))
            .Select(x => x.TreatmentBMPID).ToListAsync()).ToHashSet();
        var expected = (await dbContext.Delineations.AsNoTracking().Select(x => new { x.DelineationID, x.TreatmentBMPID }).ToListAsync())
            .Where(x => shownBMPIDs.Contains(x.TreatmentBMPID)).Select(x => x.DelineationID)
            .Intersect(await ReadIDsAsync("dbo.vMapLayerDelineation", "DelineationID", MapLayerScope.Everything)).ToHashSet();

        Assert.IsTrue(expected.Count > 0, "Nothing to compare: no public verified BMP has a delineation here.");
        CollectionAssert.AreEquivalent(expected.ToList(), scoped.ToList());
    }

    [TestMethod]
    public async Task ThePublicsTrashLayers_AreThoseOfTheJurisdictionsTheTrashHomeListsThem()
    {
        await using var dbContext = GetDbContext();
        var caller = new MapLayerCallerScopes.Caller(false, null, await MapLayerCallerScopes.ListPublicVisibilityAsync(dbContext, CancellationToken.None));
        // The trash home's jurisdiction picker, for a signed-out visitor (stormwater-jurisdictions/user-viewable).
        var listed = await StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonDtoForBMPsAsync(dbContext, null);
        Assert.IsTrue(listed.Count > 0, "Nothing to compare: no jurisdiction shows its BMPs here.");

        foreach (var layer in TrashLayers)
        {
            var allowed = MapLayerCallerScopes.ScopeFor(layer, caller).Filter()!.Parameters.Select(x => (int)x.Value).ToList();
            CollectionAssert.AreEquivalent(listed.Distinct().ToList(), allowed, layer.ToString());
        }
    }

    [TestMethod]
    public async Task ThePublicsWQMPs_AreThoseTheWQMPListShowsThem()
    {
        await using var dbContext = GetDbContext();
        var caller = new MapLayerCallerScopes.Caller(false, null, await MapLayerCallerScopes.ListPublicVisibilityAsync(dbContext, CancellationToken.None));
        var scoped = await ReadIDsAsync("dbo.vMapLayerWaterQualityManagementPlan", "WaterQualityManagementPlanID",
            MapLayerCallerScopes.ScopeFor(MapLayerKey.WaterQualityManagementPlans, caller));

        var listed = await (await vWaterQualityManagementPlanDetaileds.GetViewableByPersonQueryableAsync(dbContext, null))
            .Select(x => x.WaterQualityManagementPlanID).ToListAsync();
        var expected = listed.Intersect(await ReadIDsAsync("dbo.vMapLayerWaterQualityManagementPlan", "WaterQualityManagementPlanID", MapLayerScope.Everything)).ToHashSet();

        Assert.IsTrue(expected.Count > 0, "Nothing to compare: the public sees no WQMP here.");
        CollectionAssert.AreEquivalent(expected.ToList(), scoped.ToList());
        var drafts = await dbContext.WaterQualityManagementPlans.AsNoTracking()
            .Where(x => x.WaterQualityManagementPlanStatusID == (int)WaterQualityManagementPlanStatusEnum.Draft).Select(x => x.WaterQualityManagementPlanID).ToListAsync();
        Assert.IsFalse(scoped.Overlaps(drafts), "Never a draft.");
    }
}
