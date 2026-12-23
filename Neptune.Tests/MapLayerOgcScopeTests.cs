using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.EFModels.Entities;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using Neptune.MapLayers.Ogc;
using Neptune.Models.DataTransferObjects;

namespace Neptune.Tests;

/// <summary>
/// NPT-1165 requirement 27: the OGC endpoints behind an API key, each key reading only its person's
/// jurisdictions in the collections whose rows belong to one. Through the real HTTP pipeline and against a
/// real database, read-only. The key handler here stands in for the external API's: it takes "good", in the
/// x-api-key header or the token parameter, as the external API takes a person's key.
/// </summary>
[TestClass]
public class MapLayerOgcScopeTests
{
    private const string GoodKey = "good";

    private sealed class TestKeyHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            string? key = Request.Headers.TryGetValue("x-api-key", out var header) ? header.ToString()
                : Request.Query.TryGetValue("token", out var query) ? query.ToString() : null;
            if (key == null)
            {
                return Task.FromResult(AuthenticateResult.Fail("API key was not provided"));
            }

            if (key != GoodKey)
            {
                return Task.FromResult(AuthenticateResult.Fail("API key is not valid"));
            }

            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "1")], Scheme.Name);
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name)));
        }
    }

    /// <summary>A jurisdiction with delineations, one of its delineations, and one of another jurisdiction's.</summary>
    private sealed record KnownJurisdiction(int StormwaterJurisdictionID, int DelineationCount, int OwnDelineationID, int OtherDelineationID);

    private static KnownJurisdiction? _known;

    [ClassInitialize]
    public static async Task FindAJurisdiction(TestContext _)
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        // A jurisdiction with some delineations, but few enough to read through in a few pages.
        command.CommandText = """
            declare @jurisdictionID int, @count int;
            select top 1 @jurisdictionID = StormwaterJurisdictionID, @count = count(*)
            from dbo.vMapLayerDelineation
            group by StormwaterJurisdictionID
            having count(*) between 2 and 3000
            order by count(*) desc;
            select @jurisdictionID, @count,
                (select min(DelineationID) from dbo.vMapLayerDelineation where StormwaterJurisdictionID = @jurisdictionID),
                (select min(DelineationID) from dbo.vMapLayerDelineation where StormwaterJurisdictionID <> @jurisdictionID);
            """;
        await using var reader = await command.ExecuteReaderAsync();
        if (await reader.ReadAsync() && !reader.IsDBNull(0) && !reader.IsDBNull(3))
        {
            _known = new KnownJurisdiction(reader.GetInt32(0), reader.GetInt32(1), reader.GetInt32(2), reader.GetInt32(3));
        }
    }

    private static KnownJurisdiction Known()
    {
        if (_known == null)
        {
            Assert.Inconclusive("This database has no two jurisdictions with delineations to test against.");
        }

        return _known!;
    }

    /// <summary>Delineations limited by their jurisdiction column, and Jurisdictions, which no scope touches.</summary>
    private static MapLayerRegistry TestRegistry()
    {
        var real = NeptuneMapLayers.CreateRegistry();
        return new MapLayerRegistry(
        [
            real.Get(MapLayerKey.Delineations) with { PublicAttributes = ["DelineationID", "StormwaterJurisdictionID"] },
            real.Get(MapLayerKey.Jurisdictions) with { PublicAttributes = ["StormwaterJurisdictionID"] },
        ]);
    }

    private static async Task<IHost> StartHostAsync(Func<OgcScope> scope)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Logging.SetMinimumLevel(LogLevel.Warning);
        builder.Services.AddCors();
        builder.Services.AddAuthentication("Key").AddScheme<AuthenticationSchemeOptions, TestKeyHandler>("Key", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddMapLayers(o => o.ConnectionString = TestDatabase.ConnectionString);
        builder.Services.AddSingleton(TestRegistry());
        builder.Services.AddOgcFeatures(o =>
        {
            o.ServiceDescriptionPath = "/openapi/v1.json";
            o.RequireSignIn = true;
            o.ResolveScope = (_, _) => Task.FromResult(scope());
            o.CarriedParameters.Add("token");
        });

        var app = builder.Build();
        app.UseRouting();
        app.UseCors();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapOgcFeatures();
        await app.StartAsync();
        return app;
    }

    private static async Task<T> WithHostAsync<T>(Func<OgcScope> scope, Func<HttpClient, Task<T>> test)
    {
        var host = await StartHostAsync(scope);
        try
        {
            using var client = host.GetTestClient();
            return await test(client);
        }
        finally
        {
            await host.StopAsync();
            host.Dispose();
        }
    }

    private static Task WithHostAsync(Func<OgcScope> scope, Func<HttpClient, Task> test) =>
        WithHostAsync(scope, async client =>
        {
            await test(client);
            return true;
        });

    private static Task<HttpResponseMessage> GetAsync(HttpClient client, string url, string? headerKey = GoodKey)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (headerKey != null)
        {
            request.Headers.Add("x-api-key", headerKey);
        }

        return client.SendAsync(request);
    }

    private static async Task<JsonDocument> GetJsonAsync(HttpClient client, string url, string? headerKey = GoodKey)
    {
        var response = await GetAsync(client, url, headerKey);
        var body = await response.Content.ReadAsStringAsync();
        Assert.AreEqual(HttpStatusCode.OK, response.StatusCode, $"{url}: {body}");
        return JsonDocument.Parse(body);
    }

    private static IEnumerable<(string Rel, string Href)> Links(JsonElement element) =>
        element.GetProperty("links").EnumerateArray().Select(l => (l.GetProperty("rel").GetString()!, l.GetProperty("href").GetString()!));

    private static string? Next(JsonElement page) => Links(page).Where(l => l.Rel == "next").Select(l => l.Href).FirstOrDefault();

    /// <summary>Every feature of a collection, page by page through the next links.</summary>
    private static async Task<List<JsonElement>> ReadAllAsync(HttpClient client, string collection)
    {
        var features = new List<JsonElement>();
        string? url = $"ogc/collections/{collection}/items?limit=2000";
        while (url != null)
        {
            using var page = await GetJsonAsync(client, url);
            features.AddRange(page.RootElement.GetProperty("features").EnumerateArray().Select(f => f.Clone()));
            url = Next(page.RootElement);
        }

        return features;
    }

    private static readonly string[] Endpoints =
        ["ogc", "ogc/conformance", "ogc/collections", "ogc/collections/Delineations", "ogc/collections/Delineations/items?limit=1", "ogc/collections/Delineations/items/1"];

    // ---- the key ----

    [TestMethod]
    public async Task WithNoKeyOrABadKey_EveryEndpointAnswers401()
    {
        await WithHostAsync(() => OgcScope.Everything, async client =>
        {
            foreach (var endpoint in Endpoints)
            {
                Assert.AreEqual(HttpStatusCode.Unauthorized, (await GetAsync(client, endpoint, headerKey: null)).StatusCode, $"{endpoint}, no key");
                Assert.AreEqual(HttpStatusCode.Unauthorized, (await GetAsync(client, endpoint, headerKey: "bad")).StatusCode, $"{endpoint}, a bad key");
                var inTheUrl = endpoint + (endpoint.Contains('?') ? "&" : "?") + "token=bad";
                Assert.AreEqual(HttpStatusCode.Unauthorized, (await GetAsync(client, inTheUrl, headerKey: null)).StatusCode, $"{endpoint}, a bad key in the URL");
            }
        });
    }

    [TestMethod]
    public async Task WithAGoodKey_EveryEndpointAnswers_AndNoSharedCacheMayKeepTheAnswer()
    {
        await WithHostAsync(() => OgcScope.Everything, async client =>
        {
            foreach (var endpoint in Endpoints.Where(x => !x.EndsWith("/items/1", StringComparison.Ordinal)))
            {
                var response = await GetAsync(client, endpoint);
                Assert.AreEqual(HttpStatusCode.OK, response.StatusCode, endpoint);
                Assert.IsTrue(response.Headers.CacheControl?.Private == true, $"{endpoint}: Cache-Control is {response.Headers.CacheControl}");
            }

            // Errors too: a "not found" can tell one key's jurisdictions from another's.
            foreach (var endpoint in new[] { "ogc/collections/Delineations/items/-1", "ogc/collections/Delineations/items?limit=x" })
            {
                var response = await GetAsync(client, endpoint);
                Assert.AreNotEqual(HttpStatusCode.OK, response.StatusCode, endpoint);
                Assert.IsTrue(response.Headers.CacheControl?.Private == true, $"{endpoint}: Cache-Control is {response.Headers.CacheControl}");
            }
        });
    }

    [TestMethod]
    public async Task ABrowsersPreflight_IsAnsweredWithoutAKey()
    {
        // A GIS product in the browser asks before it sends the x-api-key header; the question carries no key.
        await WithHostAsync(() => OgcScope.Everything, async client =>
        {
            var request = new HttpRequestMessage(HttpMethod.Options, "ogc/collections/Delineations/items");
            request.Headers.Add("Origin", "https://maps.example.org");
            request.Headers.Add("Access-Control-Request-Method", "GET");
            request.Headers.Add("Access-Control-Request-Headers", "x-api-key");
            var response = await client.SendAsync(request);

            Assert.AreEqual(HttpStatusCode.NoContent, response.StatusCode);
            Assert.AreEqual("*", response.Headers.GetValues("Access-Control-Allow-Origin").Single());
            StringAssert.Contains(string.Join(",", response.Headers.GetValues("Access-Control-Allow-Headers")).ToLowerInvariant(), "x-api-key");
        });
    }

    // ---- what a key reads ----

    [TestMethod]
    public async Task AKeyLimitedToOneJurisdiction_ReadsThatJurisdictionsFeaturesAndNoOthers()
    {
        var known = Known();
        await WithHostAsync(() => OgcScope.Only([known.StormwaterJurisdictionID]), async client =>
        {
            var features = await ReadAllAsync(client, "Delineations");
            Assert.AreEqual(known.DelineationCount, features.Count, "Every delineation of the jurisdiction, through the next links.");
            Assert.IsTrue(features.All(f => f.GetProperty("properties").GetProperty("StormwaterJurisdictionID").GetInt32() == known.StormwaterJurisdictionID));

            Assert.AreEqual(HttpStatusCode.OK, (await GetAsync(client, $"ogc/collections/Delineations/items/{known.OwnDelineationID}")).StatusCode);
            Assert.AreEqual(HttpStatusCode.NotFound, (await GetAsync(client, $"ogc/collections/Delineations/items/{known.OtherDelineationID}")).StatusCode,
                "Another jurisdiction's feature is not found, as one that doesn't exist.");
        });
    }

    [TestMethod]
    public async Task AKeyLimitedToOneJurisdiction_IsGivenTheExtentOfWhatItReads()
    {
        var known = Known();
        static async Task<double[]> BoxAsync(HttpClient client)
        {
            using var json = await GetJsonAsync(client, "ogc/collections/Delineations");
            return json.RootElement.GetProperty("extent").GetProperty("spatial").GetProperty("bbox")[0].EnumerateArray().Select(x => x.GetDouble()).ToArray();
        }

        var whole = await WithHostAsync(() => OgcScope.Everything, BoxAsync);
        var own = await WithHostAsync(() => OgcScope.Only([known.StormwaterJurisdictionID]), BoxAsync);

        Assert.IsTrue(own[0] >= whole[0] && own[1] >= whole[1] && own[2] <= whole[2] && own[3] <= whole[3], "The jurisdiction's box lies inside the whole layer's.");
        CollectionAssert.AreNotEqual(whole, own, "and is not the whole layer's.");

        // Through /collections as well as /collections/{id}.
        var listed = await WithHostAsync(() => OgcScope.Only([known.StormwaterJurisdictionID]), async client =>
        {
            using var json = await GetJsonAsync(client, "ogc/collections");
            var delineations = json.RootElement.GetProperty("collections").EnumerateArray().Single(c => c.GetProperty("id").GetString() == "Delineations");
            return delineations.GetProperty("extent").GetProperty("spatial").GetProperty("bbox")[0].EnumerateArray().Select(x => x.GetDouble()).ToArray();
        });
        CollectionAssert.AreEqual(own, listed);
    }

    [TestMethod]
    public async Task AnAdminsKey_ReadsEveryJurisdiction()
    {
        var known = Known();
        await WithHostAsync(() => OgcScope.Everything, async client =>
        {
            Assert.AreEqual(HttpStatusCode.OK, (await GetAsync(client, $"ogc/collections/Delineations/items/{known.OwnDelineationID}")).StatusCode);
            Assert.AreEqual(HttpStatusCode.OK, (await GetAsync(client, $"ogc/collections/Delineations/items/{known.OtherDelineationID}")).StatusCode);
        });
    }

    [TestMethod]
    public async Task AKeyWithNoJurisdictions_ReadsNoFeatures()
    {
        var known = Known();
        await WithHostAsync(() => OgcScope.Only([]), async client =>
        {
            using (var page = await GetJsonAsync(client, "ogc/collections/Delineations/items"))
            {
                Assert.AreEqual(0, page.RootElement.GetProperty("features").GetArrayLength());
            }

            using (var collection = await GetJsonAsync(client, "ogc/collections/Delineations"))
            {
                Assert.IsFalse(collection.RootElement.TryGetProperty("extent", out _), "Nothing to read has no extent.");
            }

            Assert.AreEqual(HttpStatusCode.NotFound, (await GetAsync(client, $"ogc/collections/Delineations/items/{known.OwnDelineationID}")).StatusCode);
        });
    }

    [TestMethod]
    public async Task ACollectionWithNoScopeColumn_IsWholeForAnyKey()
    {
        var known = Known();
        await WithHostAsync(() => OgcScope.Only([known.StormwaterJurisdictionID]), async client =>
        {
            var jurisdictions = (await ReadAllAsync(client, "Jurisdictions"))
                .Select(f => f.GetProperty("properties").GetProperty("StormwaterJurisdictionID").GetInt32()).ToList();
            Assert.IsTrue(jurisdictions.Contains(known.StormwaterJurisdictionID));
            Assert.IsTrue(jurisdictions.Any(x => x != known.StormwaterJurisdictionID), "Every jurisdiction's outline, not only the key's.");
        });
    }

    // ---- a key in the URL ----

    [TestMethod]
    public async Task AKeyGivenInTheUrl_IsCarriedIntoTheLinks_AndOneInAHeaderNever()
    {
        await WithHostAsync(() => OgcScope.Everything, async client =>
        {
            async Task<List<(string Rel, string Href)>> AllLinksAsync(string url, string? headerKey)
            {
                using var json = await GetJsonAsync(client, url, headerKey);
                var links = Links(json.RootElement).ToList();
                if (json.RootElement.TryGetProperty("collections", out var collections))
                {
                    links.AddRange(collections.EnumerateArray().SelectMany(Links));
                }

                return links;
            }

            var pages = new[] { "ogc", "ogc/collections", "ogc/collections/Delineations", "ogc/collections/Delineations/items?limit=1", $"ogc/collections/Delineations/items/{Known().OwnDelineationID}" };
            foreach (var page in pages)
            {
                var withToken = page + (page.Contains('?') ? "&" : "?") + "token=" + GoodKey;
                var links = await AllLinksAsync(withToken, headerKey: null);
                foreach (var (rel, href) in links.Where(l => l.Rel is not ("service-desc" or "service-doc")))
                {
                    StringAssert.Contains(href, "token=" + GoodKey, $"{page}: the {rel} link");
                }

                var fromHeader = await AllLinksAsync(page, headerKey: GoodKey);
                Assert.IsFalse(fromHeader.Any(l => l.Href.Contains("token", StringComparison.OrdinalIgnoreCase) || l.Href.Contains(GoodKey, StringComparison.Ordinal)),
                    $"{page}: a key sent in a header is never written into a link.");
            }

            using var items = await GetJsonAsync(client, "ogc/collections/Delineations/items?limit=1&token=" + GoodKey, headerKey: null);
            StringAssert.Contains(Next(items.RootElement)!, "token=" + GoodKey, "The next page's link, which a GIS program follows page after page.");

            Assert.AreEqual(HttpStatusCode.BadRequest, (await GetAsync(client, "ogc/collections?tokn=x")).StatusCode, "Other parameters are still refused.");
        });
    }

    // ---- Neptune's own settings ----

    private static readonly Dictionary<string, string> NeptunesScopedCollections = new()
    {
        ["Delineations"] = "dbo.vMapLayerDelineation",
        ["LandUseBlocks"] = "dbo.vMapLayerLandUseBlock",
        ["OnlandVisualTrashAssessmentAreas"] = "dbo.vMapLayerOnlandVisualTrashAssessmentArea",
        ["PlanningTreatmentBMPDelineations"] = "dbo.vMapLayerTreatmentBMPDelineation",
        ["PlanningTreatmentBMPPointLocations"] = "dbo.vMapLayerTreatmentBMPPointLocation",
        ["TrashGeneratingUnits"] = "dbo.vMapLayerTrashGeneratingUnit",
        ["WaterQualityManagementPlans"] = "dbo.vMapLayerWaterQualityManagementPlan",
    };

    [TestMethod]
    public void NeptunesCollections_WhoseRowsBelongToAJurisdiction_AreLimitedByIt_AndTheRestAreWhole()
    {
        var collections = new OgcCollections(NeptuneMapLayers.CreateRegistry(), NeptuneOgcCollections.All).Published;

        var scoped = collections.Where(c => c.ScopeColumn != null).ToDictionary(c => c.Id, c => c);
        CollectionAssert.AreEquivalent(NeptunesScopedCollections.Keys.ToList(), scoped.Keys.ToList());
        foreach (var (id, view) in NeptunesScopedCollections)
        {
            Assert.AreEqual("StormwaterJurisdictionID", scoped[id].ScopeColumn, id);
            Assert.AreEqual(view, scoped[id].View, id);
        }

        CollectionAssert.AreEquivalent(
            new[] { "Jurisdictions", "LoadGeneratingUnits", "MaskLayers", "OCTAPrioritizations", "Parcels", "RegionalSubbasins", "Watersheds" },
            collections.Where(c => c.ScopeColumn == null).Select(c => c.Id).ToList(),
            "Data that belongs to no one jurisdiction is read whole with any key.");
    }

    [TestMethod]
    public async Task NeptunesScopedViews_HaveTheirJurisdictionColumn()
    {
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        foreach (var view in NeptunesScopedCollections.Values)
        {
            await using var command = connection.CreateCommand();
            command.CommandText = $"select top 0 StormwaterJurisdictionID from {view}";
            await command.ExecuteNonQueryAsync();
        }
    }

    // ---- which jurisdictions a person's key reads ----

    private static NeptuneDbContext GetDbContext()
    {
        var builder = new DbContextOptionsBuilder<NeptuneDbContext>();
        builder.UseSqlServer(TestDatabase.ConnectionString, x => { x.CommandTimeout(180); x.UseNetTopologySuite(); });
        return new NeptuneDbContext(builder.Options);
    }

    [TestMethod]
    public async Task AWebServiceKey_ReadsEveryJurisdictionForAnAdmin_AndTheAssignedOnesOtherwise()
    {
        await using var dbContext = GetDbContext();
        foreach (var role in new[] { RoleEnum.Admin, RoleEnum.SitkaAdmin })
        {
            Assert.IsNull(await StormwaterJurisdictionPeople.ListJurisdictionIDsReadableByWebServiceKeyAsync(dbContext, new PersonDto { PersonID = 1, RoleID = (int)role }),
                $"{role}: every jurisdiction.");
        }

        var assigned = await dbContext.StormwaterJurisdictionPeople.AsNoTracking()
            .Where(x => x.Person.RoleID == (int)RoleEnum.JurisdictionManager || x.Person.RoleID == (int)RoleEnum.JurisdictionEditor)
            .GroupBy(x => new { x.PersonID, x.Person.RoleID })
            .Select(x => new { x.Key.PersonID, x.Key.RoleID, IDs = x.Select(y => y.StormwaterJurisdictionID).ToList() })
            .FirstOrDefaultAsync();
        if (assigned == null)
        {
            Assert.Inconclusive("This database has no Jurisdiction Manager or Editor assigned to a jurisdiction.");
        }

        var person = new PersonDto { PersonID = assigned!.PersonID, RoleID = assigned.RoleID };
        CollectionAssert.AreEquivalent(assigned.IDs, await StormwaterJurisdictionPeople.ListJurisdictionIDsReadableByWebServiceKeyAsync(dbContext, person));

        var downgraded = new PersonDto { PersonID = assigned.PersonID, RoleID = (int)RoleEnum.Unassigned };
        Assert.AreEqual(0, (await StormwaterJurisdictionPeople.ListJurisdictionIDsReadableByWebServiceKeyAsync(dbContext, downgraded))!.Count,
            "Never the public jurisdictions, and never leftover assignments of an Unassigned person.");
    }
}
