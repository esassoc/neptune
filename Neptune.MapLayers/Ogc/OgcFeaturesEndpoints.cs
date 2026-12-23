using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Neptune.MapLayers.Kit;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// OGC API – Features (Part 1: Core, with GeoJSON, and Part 2: coordinate reference systems by reference)
/// over the layer registry, for people who read the layers from their own GIS software. It serves the
/// layers whose entries list <see cref="MapLayer.PublicAttributes"/>, and the host's own
/// <see cref="OgcFeaturesOptions.Collections"/>, with their published columns only, read-only: to anyone, or
/// to signed-in callers only (<see cref="OgcFeaturesOptions.RequireSignIn"/>), each limited to the rows the
/// host's scope allows them (<see cref="OgcFeaturesOptions.ResolveScope"/>).
///
/// Nothing here is found by a host on its own. A host that wants the endpoints calls
/// <see cref="AddOgcFeatures"/> and <see cref="MapOgcFeatures"/>; one that loads the kit's controllers
/// as an application part and stops there does not serve them.
/// </summary>
public static class OgcFeaturesEndpoints
{
    public const string Crs84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
    public const string JsonContentType = "application/json";
    public const string GeoJsonContentType = "application/geo+json";

    /// <summary>The name of the rate-limit policy <see cref="AddOgcFeaturesPolicy"/> adds.</summary>
    public const string RateLimitPolicy = "OgcFeatures";

    /// <summary>The conformance classes the endpoints always declare.</summary>
    public static readonly IReadOnlyList<string> ConformanceClasses =
    [
        "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
        "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
    ];

    /// <summary>The conformance class declared as well when the host offers <see cref="OgcFeaturesOptions.AdditionalCrs"/>.</summary>
    public const string CrsConformanceClass = "http://www.opengis.net/spec/ogcapi-features-2/1.0/conf/crs";

    private const string Tag = "OGC API - Features";
    private static readonly string[] FormatOnly = ["f"];
    private static readonly string[] ItemParameters = ["f", "crs"];
    private static readonly string[] ItemsParameters = ["bbox", "bbox-crs", "limit", "datetime", "after", "f", "crs"];

    /// <summary>
    /// Registers what the endpoints need beyond <see cref="MapLayerServiceCollectionExtensions.AddMapLayers"/>,
    /// which the host calls as well.
    /// </summary>
    public static IServiceCollection AddOgcFeatures(this IServiceCollection services, Action<OgcFeaturesOptions>? configure = null)
    {
        services.AddOptions<OgcFeaturesOptions>();
        if (configure != null)
        {
            services.Configure(configure);
        }

        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton(provider => new OgcCollections(
            provider.GetRequiredService<MapLayerRegistry>(),
            provider.GetRequiredService<IOptions<OgcFeaturesOptions>>()));
        // Named constructor: the class has a second one, for a caller that reads boxes and versions its own way.
        services.AddSingleton(provider => new OgcCollectionExtents(
            provider.GetRequiredService<MapLayerReader>(),
            provider.GetRequiredService<MapLayerVersions>(),
            provider.GetRequiredService<TimeProvider>(),
            provider.GetRequiredService<ILogger<OgcCollectionExtents>>()));
        return services;
    }

    /// <summary>
    /// Adds a per-address limit for the endpoints to a host's rate limiter: so many requests a minute from
    /// one address, and a 429 beyond that. Zero or less adds a policy that limits nothing. The host
    /// attaches it with <c>MapOgcFeatures().RequireRateLimiting(OgcFeaturesEndpoints.RateLimitPolicy)</c>
    /// and must see the caller's own address, not a proxy's (forwarded headers).
    /// </summary>
    public static RateLimiterOptions AddOgcFeaturesPolicy(this RateLimiterOptions options, int permitsPerMinute)
    {
        options.AddPolicy(RateLimitPolicy, context =>
        {
            if (permitsPerMinute <= 0)
            {
                return RateLimitPartition.GetNoLimiter("none");
            }

            var address = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            return RateLimitPartition.GetFixedWindowLimiter(address, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = permitsPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
            });
        });
        return options;
    }

    /// <summary>
    /// Maps the endpoints under <see cref="OgcFeaturesOptions.RoutePrefix"/>. They need the caller signed in
    /// when <see cref="OgcFeaturesOptions.RequireSignIn"/> says so, and otherwise take no sign-in whatever the
    /// host requires elsewhere. They answer a browser on any site (the host needs <c>UseCors</c> in its
    /// pipeline), which sends no cookies: the GIS products that read these endpoints fetch from the user's
    /// browser, and a key travels in a header or the URL.
    /// </summary>
    public static RouteGroupBuilder MapOgcFeatures(this IEndpointRouteBuilder endpoints)
    {
        var options = endpoints.ServiceProvider.GetRequiredService<IOptions<OgcFeaturesOptions>>().Value;
        var group = endpoints.MapGroup("/" + options.RoutePrefix.Trim('/'))
            .RequireCors(policy => policy.AllowAnyOrigin().AllowAnyHeader().WithMethods("GET", "HEAD", "OPTIONS").WithExposedHeaders("Content-Crs"))
            .WithTags(Tag);
        if (options.RequireSignIn)
        {
            group.RequireAuthorization();
        }
        else
        {
            group.AllowAnonymous();
        }

        Map(group, "", Landing)
            .WithName("OgcLandingPage")
            .WithSummary("Landing page")
            .WithDescription("Where to start: links to the API definition, the conformance declaration and the collections.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: JsonContentType);
        Map(group, "conformance", Conformance)
            .WithName("OgcConformance")
            .WithSummary("Conformance declaration")
            .WithDescription("The OGC API – Features conformance classes these endpoints implement: Core and GeoJSON, and coordinate reference systems by reference where other systems are offered.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: JsonContentType);
        Map(group, "collections", Collections)
            .WithName("OgcCollections")
            .WithSummary("Collections")
            .WithDescription("The published layers. Each is a collection of features.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: JsonContentType);
        Map(group, "collections/{collectionId}", Collection)
            .WithName("OgcCollection")
            .WithSummary("One collection")
            .WithDescription("A published layer: its title, its extent, the coordinate reference systems its features can be asked for in, and the link to its features.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: JsonContentType)
            .Produces(StatusCodes.Status404NotFound, typeof(JsonElement), contentType: JsonContentType);
        Map(group, "collections/{collectionId}/items", Items)
            .WithName("OgcItems")
            .WithSummary("Features of a collection")
            .WithDescription("A page of the layer's features as GeoJSON, in id order, in longitude and latitude (CRS84) unless `crs` names another of the collection's systems. " +
                             "`bbox` (west,south,east,north) keeps the features that meet a box, given in degrees unless `bbox-crs` names another system. " +
                             "`limit` sets the page size; a number above the maximum gets the maximum. " +
                             "Follow the `next` link for the page after; the last page has none. `datetime` is accepted and selects every feature, since the layers carry no dates.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: GeoJsonContentType)
            .Produces(StatusCodes.Status400BadRequest, typeof(JsonElement), contentType: JsonContentType)
            .Produces(StatusCodes.Status404NotFound, typeof(JsonElement), contentType: JsonContentType);
        Map(group, "collections/{collectionId}/items/{featureId}", Item)
            .WithName("OgcItem")
            .WithSummary("One feature")
            .WithDescription("One feature of the layer as GeoJSON, by its id, in longitude and latitude (CRS84) unless `crs` names another of the collection's systems.")
            .Produces(StatusCodes.Status200OK, typeof(JsonElement), contentType: GeoJsonContentType)
            .Produces(StatusCodes.Status404NotFound, typeof(JsonElement), contentType: JsonContentType);

        return group;
    }

    // GET is described in the host's API definition; HEAD answers the same way and is left out of it.
    private static RouteHandlerBuilder Map(RouteGroupBuilder group, string pattern, Delegate handler)
    {
        group.MapMethods(pattern, ["HEAD"], handler).ExcludeFromDescription();
        return group.MapGet(pattern, handler);
    }

    // ---- handlers ----

    private static IResult Landing(HttpContext context, string? f, IOptions<OgcFeaturesOptions> options)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, FormatOnly, options.Value) is { } refusal)
        {
            return refusal;
        }

        var root = Root(context, options.Value);
        var carried = Carried(context, options.Value);
        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteString("title", options.Value.Title);
            if (!string.IsNullOrWhiteSpace(options.Value.Description))
            {
                writer.WriteString("description", options.Value.Description);
            }

            writer.WriteStartArray("links");
            WriteLink(writer, With(root, carried), "self", JsonContentType, "This document");
            if (!string.IsNullOrWhiteSpace(options.Value.ServiceDescriptionPath))
            {
                WriteLink(writer, HostUrl(context, options.Value.ServiceDescriptionPath), "service-desc", options.Value.ServiceDescriptionType, "The API definition");
            }

            if (!string.IsNullOrWhiteSpace(options.Value.ServiceDocumentationPath))
            {
                WriteLink(writer, HostUrl(context, options.Value.ServiceDocumentationPath), "service-doc", "text/html", "The API documentation");
            }

            WriteLink(writer, With($"{root}/conformance", carried), "conformance", JsonContentType, "The conformance classes this API implements");
            WriteLink(writer, With($"{root}/collections", carried), "data", JsonContentType, "The collections");
            writer.WriteEndArray();
            writer.WriteEndObject();
        });
    }

    private static IResult Conformance(HttpContext context, string? f, IOptions<OgcFeaturesOptions> options)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, FormatOnly, options.Value) is { } refusal)
        {
            return refusal;
        }

        var classes = options.Value.AdditionalCrs.Count > 0 ? ConformanceClasses.Append(CrsConformanceClass) : ConformanceClasses;
        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteStartArray("conformsTo");
            foreach (var conformanceClass in classes)
            {
                writer.WriteStringValue(conformanceClass);
            }

            writer.WriteEndArray();
            writer.WriteEndObject();
        });
    }

    private static async Task<IResult> Collections(HttpContext context, string? f, OgcCollections collections, OgcCollectionExtents extents,
        IOptions<OgcFeaturesOptions> options)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, FormatOnly, options.Value) is { } refusal)
        {
            return refusal;
        }

        var root = Root(context, options.Value);
        var carried = Carried(context, options.Value);
        var scope = collections.Published.Any(x => x.ScopeColumn != null) ? await ScopeAsync(context, options.Value) : OgcScope.Everything;
        var boxes = new List<(OgcCollection Layer, Envelope? Box)>();
        foreach (var layer in collections.Published)
        {
            boxes.Add((layer, await extents.GetAsync(layer, scope, context.RequestAborted)));
        }

        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteStartArray("links");
            WriteLink(writer, With($"{root}/collections", carried), "self", JsonContentType, "This document");
            writer.WriteEndArray();
            writer.WriteStartArray("collections");
            foreach (var (layer, box) in boxes)
            {
                WriteCollection(writer, root, carried, layer, box, options.Value.AdditionalCrs);
            }

            writer.WriteEndArray();
            writer.WriteEndObject();
        });
    }

    private static async Task<IResult> Collection(HttpContext context, string collectionId, string? f, OgcCollections collections, OgcCollectionExtents extents,
        IOptions<OgcFeaturesOptions> options)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, FormatOnly, options.Value) is { } refusal)
        {
            return refusal;
        }

        if (!collections.TryGet(collectionId, out var layer))
        {
            return NoSuchCollection(collectionId);
        }

        var box = await extents.GetAsync(layer, await ScopeAsync(context, options.Value, layer), context.RequestAborted);
        var root = Root(context, options.Value);
        return Json(writer => WriteCollection(writer, root, Carried(context, options.Value), layer, box, options.Value.AdditionalCrs));
    }

    private static async Task<IResult> Items(HttpContext context, string collectionId, string? bbox, [FromQuery(Name = "bbox-crs")] string? bboxCrs, string? limit,
        string? datetime, string? after, string? f, string? crs, OgcCollections collections, MapLayerReader reader, IOptions<OgcFeaturesOptions> options,
        IOptions<MapLayerOptions> mapLayerOptions)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, ItemsParameters, options.Value) is { } refusal)
        {
            return refusal;
        }

        if (!collections.TryGet(collectionId, out var layer))
        {
            return NoSuchCollection(collectionId);
        }

        if (!OgcQuery.TryParseCrs(crs, "crs", options.Value.AdditionalCrs, out var outputCrs, out var error)
            || !OgcQuery.TryParseCrs(bboxCrs, "bbox-crs", options.Value.AdditionalCrs, out var boxCrs, out error))
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameterValue", error!);
        }

        var parsed = boxCrs == null
            ? OgcQuery.TryParseBbox(bbox, out var area, out error)
            : OgcQuery.TryParseProjectedBbox(bbox, boxCrs.ToCrs84(), out area, out error);
        if (!parsed)
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameterValue", error!);
        }

        var maximum = Math.Max(1, options.Value.MaxLimit ?? mapLayerOptions.Value.MaxFeaturesPerResponse);
        if (!OgcQuery.TryParseLimit(limit, options.Value.DefaultLimit, maximum, out var pageSize, out error)
            || !OgcQuery.TryParseAfter(after, out var afterID, out error))
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameterValue", error!);
        }

        if (!OgcQuery.IsValidDatetime(datetime))
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameterValue",
                "datetime must be a date-time (2026-01-31T00:00:00Z) or an interval of two, start/end, either of which may be \"..\".");
        }

        var scope = await ScopeAsync(context, options.Value, layer);
        var page = await reader.ReadPageAsync(layer, layer.Attributes, area, afterID, pageSize, context.RequestAborted, () => scope.FilterFor(layer));
        Project(page.Features, outputCrs);

        var carried = Carried(context, options.Value);
        var collectionUrl = $"{Root(context, options.Value)}/collections/{layer.Id}";
        var itemsUrl = $"{collectionUrl}/items";
        string? nextUrl = null;
        if (page.NextAfterID.HasValue)
        {
            var query = new List<string> { $"limit={pageSize.ToString(CultureInfo.InvariantCulture)}" };
            if (bbox != null)
            {
                query.Add($"bbox={Uri.EscapeDataString(bbox)}");
            }

            if (bboxCrs != null)
            {
                query.Add($"bbox-crs={Uri.EscapeDataString(bboxCrs)}");
            }

            if (crs != null)
            {
                query.Add($"crs={Uri.EscapeDataString(crs)}");
            }

            if (datetime != null)
            {
                query.Add($"datetime={Uri.EscapeDataString(datetime)}");
            }

            if (!string.IsNullOrEmpty(f))
            {
                query.Add($"f={Uri.EscapeDataString(f)}");
            }

            query.Add($"after={page.NextAfterID.Value.ToString(CultureInfo.InvariantCulture)}");
            nextUrl = With($"{itemsUrl}?{string.Join("&", query)}", carried);
        }

        context.Response.Headers.CacheControl = options.Value.RequireSignIn ? "private, no-cache" : "no-cache";
        context.Response.Headers["Content-Crs"] = $"<{outputCrs?.Uri ?? Crs84}>";
        return Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteString("type", "FeatureCollection");
            writer.WriteString("timeStamp", DateTimeOffset.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture));
            writer.WriteNumber("numberReturned", page.Features.Count);
            writer.WriteStartArray("links");
            WriteLink(writer, $"{itemsUrl}{context.Request.QueryString}", "self", GeoJsonContentType, "This page");
            if (nextUrl != null)
            {
                WriteLink(writer, nextUrl, "next", GeoJsonContentType, "The next page");
            }

            WriteLink(writer, With(collectionUrl, carried), "collection", JsonContentType, "The collection these features belong to");
            writer.WriteEndArray();
            writer.WriteStartArray("features");
            foreach (var feature in page.Features)
            {
                WriteFeature(writer, layer, feature, links: null);
            }

            writer.WriteEndArray();
            writer.WriteEndObject();
        }, GeoJsonContentType);
    }

    private static async Task<IResult> Item(HttpContext context, string collectionId, string featureId, string? f, string? crs, OgcCollections collections,
        MapLayerReader reader, IOptions<OgcFeaturesOptions> options)
    {
        KeepPrivate(context, options.Value);
        if (Refused(context, f, ItemParameters, options.Value) is { } refusal)
        {
            return refusal;
        }

        if (!collections.TryGet(collectionId, out var layer))
        {
            return NoSuchCollection(collectionId);
        }

        if (!OgcQuery.TryParseCrs(crs, "crs", options.Value.AdditionalCrs, out var outputCrs, out var error))
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameterValue", error!);
        }

        // Ids are whole numbers; anything else names no feature. A feature outside the caller's scope is not
        // found either, the same answer as for one that doesn't exist.
        var isNumber = int.TryParse(featureId, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var id);
        var feature = null as IFeature;
        if (isNumber)
        {
            var scope = await ScopeAsync(context, options.Value, layer);
            feature = await reader.ReadOneAsync(layer, layer.Attributes, id, context.RequestAborted, () => scope.FilterFor(layer));
        }

        if (feature == null)
        {
            return Error(StatusCodes.Status404NotFound, "NotFound", $"The collection has no feature \"{featureId}\".");
        }

        Project([feature], outputCrs);
        var carried = Carried(context, options.Value);
        var collectionUrl = $"{Root(context, options.Value)}/collections/{layer.Id}";
        context.Response.Headers.CacheControl = options.Value.RequireSignIn ? "private, no-cache" : "no-cache";
        context.Response.Headers["Content-Crs"] = $"<{outputCrs?.Uri ?? Crs84}>";
        return Json(writer => WriteFeature(writer, layer, feature, links: linkWriter =>
        {
            var self = $"{collectionUrl}/items/{id.ToString(CultureInfo.InvariantCulture)}";
            WriteLink(linkWriter, With(crs == null ? self : $"{self}?crs={Uri.EscapeDataString(crs)}", carried), "self", GeoJsonContentType, "This feature");
            WriteLink(linkWriter, With(collectionUrl, carried), "collection", JsonContentType, "The collection this feature belongs to");
        }), GeoJsonContentType);
    }

    // ---- what the handlers share ----

    /// <summary>Puts the features' shapes into <paramref name="crs"/>; null leaves them in longitude and latitude.</summary>
    private static void Project(IEnumerable<IFeature> features, OgcCrs? crs)
    {
        if (crs == null)
        {
            return;
        }

        var fromCrs84 = crs.FromCrs84();
        foreach (var feature in features)
        {
            feature.Geometry = fromCrs84(feature.Geometry);
        }
    }

    /// <summary>
    /// The rows of <paramref name="layer"/> the caller may read: the host's scope for a scoped collection,
    /// every row otherwise. With no layer, the host's scope.
    /// </summary>
    private static async Task<OgcScope> ScopeAsync(HttpContext context, OgcFeaturesOptions options, OgcCollection? layer = null)
    {
        if (options.ResolveScope == null || layer is { ScopeColumn: null })
        {
            return OgcScope.Everything;
        }

        return await options.ResolveScope(context, context.RequestAborted);
    }

    /// <summary>
    /// The request's carried parameters (<see cref="OgcFeaturesOptions.CarriedParameters"/>) as a query
    /// string without its "?", or "" when it has none.
    /// </summary>
    private static string Carried(HttpContext context, OgcFeaturesOptions options) =>
        string.Join("&", options.CarriedParameters
            .Where(name => context.Request.Query.ContainsKey(name))
            .SelectMany(name => context.Request.Query[name].Select(value => $"{Uri.EscapeDataString(name)}={Uri.EscapeDataString(value ?? "")}")));

    /// <summary><paramref name="href"/> with the carried parameters added to its query.</summary>
    private static string With(string href, string carried) =>
        carried.Length == 0 ? href : $"{href}{(href.Contains('?') ? '&' : '?')}{carried}";

    /// <summary>A response to a signed-in caller is that caller's alone: no shared cache may keep it.</summary>
    private static void KeepPrivate(HttpContext context, OgcFeaturesOptions options)
    {
        if (options.RequireSignIn)
        {
            context.Response.Headers.CacheControl = "private, no-cache";
        }
    }

    /// <summary>The refusal for a request that asks for another format or sends a parameter the endpoint does not define; null when it does neither.</summary>
    private static IResult? Refused(HttpContext context, string? f, IReadOnlyCollection<string> defined, OgcFeaturesOptions options)
    {
        var unknown = OgcQuery.FirstUnknown(context.Request.Query.Keys, [.. defined, .. options.CarriedParameters]);
        if (unknown != null)
        {
            return Error(StatusCodes.Status400BadRequest, "InvalidParameter", $"\"{unknown}\" is not a parameter of this endpoint.");
        }

        return OgcQuery.IsSupportedFormat(f)
            ? null
            : Error(StatusCodes.Status400BadRequest, "InvalidParameterValue", "f must be json: these endpoints answer in JSON and GeoJSON only.");
    }

    private static IResult NoSuchCollection(string collectionId) =>
        Error(StatusCodes.Status404NotFound, "NotFound", $"There is no collection \"{collectionId}\".");

    private static IResult Error(int statusCode, string code, string description) =>
        Json(writer =>
        {
            writer.WriteStartObject();
            writer.WriteString("code", code);
            writer.WriteString("description", description);
            writer.WriteEndObject();
        }, JsonContentType, statusCode);

    // The documents are JSON for programs, never HTML: "+" in a media type and "&" in a link are written
    // as themselves and not as \u escapes.
    private static readonly JsonWriterOptions WriterOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    // Written here with a JSON writer, so the output does not depend on how the host configured JSON.
    private static IResult Json(Action<Utf8JsonWriter> write, string contentType = JsonContentType, int statusCode = StatusCodes.Status200OK)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, WriterOptions))
        {
            write(writer);
        }

        return new JsonBytes(stream.ToArray(), contentType, statusCode);
    }

    private sealed class JsonBytes(byte[] bytes, string contentType, int statusCode) : IResult
    {
        public Task ExecuteAsync(HttpContext httpContext)
        {
            httpContext.Response.StatusCode = statusCode;
            httpContext.Response.ContentType = contentType;
            httpContext.Response.ContentLength = bytes.Length;

            // A HEAD request gets the headers a GET would, and no body.
            return HttpMethods.IsHead(httpContext.Request.Method) ? Task.CompletedTask : httpContext.Response.Body.WriteAsync(bytes).AsTask();
        }
    }

    /// <summary>The address of the landing page as the caller reached it, without a trailing slash.</summary>
    private static string Root(HttpContext context, OgcFeaturesOptions options) => HostUrl(context, "/" + options.RoutePrefix.Trim('/'));

    private static string HostUrl(HttpContext context, string pathOrUrl) =>
        Uri.TryCreate(pathOrUrl, UriKind.Absolute, out var absolute) && absolute.Scheme is "http" or "https"
            ? pathOrUrl
            : $"{context.Request.Scheme}://{context.Request.Host}{context.Request.PathBase}/{pathOrUrl.TrimStart('/')}";

    private static void WriteLink(Utf8JsonWriter writer, string href, string rel, string type, string title)
    {
        writer.WriteStartObject();
        writer.WriteString("href", href);
        writer.WriteString("rel", rel);
        writer.WriteString("type", type);
        writer.WriteString("title", title);
        writer.WriteEndObject();
    }

    private static void WriteCollection(Utf8JsonWriter writer, string root, string carried, OgcCollection layer, Envelope? box, IEnumerable<OgcCrs> additionalCrs)
    {
        var id = layer.Id;
        writer.WriteStartObject();
        writer.WriteString("id", id);
        writer.WriteString("title", layer.Title);
        writer.WriteString("itemType", "feature");
        if (box is { IsNull: false })
        {
            writer.WriteStartObject("extent");
            writer.WriteStartObject("spatial");
            writer.WriteStartArray("bbox");
            writer.WriteStartArray();
            writer.WriteNumberValue(box.MinX);
            writer.WriteNumberValue(box.MinY);
            writer.WriteNumberValue(box.MaxX);
            writer.WriteNumberValue(box.MaxY);
            writer.WriteEndArray();
            writer.WriteEndArray();
            writer.WriteString("crs", Crs84);
            writer.WriteEndObject();
            writer.WriteEndObject();
        }

        writer.WriteStartArray("crs");
        writer.WriteStringValue(Crs84);
        foreach (var crs in additionalCrs)
        {
            writer.WriteStringValue(crs.Uri);
        }

        writer.WriteEndArray();
        writer.WriteString("storageCrs", Crs84);
        writer.WriteStartArray("links");
        WriteLink(writer, With($"{root}/collections/{id}", carried), "self", JsonContentType, "This collection");
        WriteLink(writer, With($"{root}/collections/{id}/items", carried), "items", GeoJsonContentType, "The features of this collection");
        writer.WriteEndArray();
        writer.WriteEndObject();
    }

    private static void WriteFeature(Utf8JsonWriter writer, OgcCollection layer, IFeature feature, Action<Utf8JsonWriter>? links)
    {
        writer.WriteStartObject();
        writer.WriteString("type", "Feature");
        var id = feature.Attributes.GetOptionalValue(layer.IDColumn);
        if (id != null)
        {
            writer.WritePropertyName("id");
            JsonSerializer.Serialize(writer, id, id.GetType());
        }

        writer.WritePropertyName("geometry");
        JsonSerializer.Serialize(writer, feature.Geometry, MapLayerGeoJson.Options);

        // The published columns and nothing else: the reader selected exactly these, plus the id above.
        writer.WriteStartObject("properties");
        foreach (var name in layer.Attributes)
        {
            writer.WritePropertyName(name);
            var value = feature.Attributes.GetOptionalValue(name);
            if (value == null)
            {
                writer.WriteNullValue();
            }
            else
            {
                JsonSerializer.Serialize(writer, value, value.GetType());
            }
        }

        writer.WriteEndObject();
        if (links != null)
        {
            writer.WriteStartArray("links");
            links(writer);
            writer.WriteEndArray();
        }

        writer.WriteEndObject();
    }
}
