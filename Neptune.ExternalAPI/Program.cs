using System.IO.Compression;
using Azure.Identity;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Neptune.Common;
using Neptune.Common.Services;
using Neptune.EFModels.Entities;
using Neptune.ExternalAPI;
using Neptune.ExternalAPI.Filters;
using Neptune.ExternalAPI.Logging;
using Neptune.ExternalAPI.Middleware;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using Neptune.MapLayers.Ogc;
using Scalar.AspNetCore;
using Serilog;

var builder = WebApplication.CreateBuilder(args);

// Configuration: env vars + secrets JSON (per SECRET_PATH) + appsettings.json, then
// optional Azure Key Vault as the real-secret source. The SECRET_PATH file load is
// File.Exists-guarded so a missing secrets file does not throw when Key Vault is the
// source (deployed pods have no mounted secret file).
builder.Configuration.AddEnvironmentVariables();

var secretPath = builder.Configuration["SECRET_PATH"];
if (File.Exists(secretPath))
{
    builder.Configuration.AddJsonFile(secretPath, optional: false, reloadOnChange: true);
}
builder.Configuration.AddJsonFile("appsettings.json", optional: true);

// Opt-in: only wired when KeyVaultName is set, so local dev with no vault / no
// `az login` is unaffected. DefaultAzureCredential uses the developer's `az login`
// identity in dev and the pod's workload identity in deployed environments.
var keyVaultName = builder.Configuration["KeyVaultName"];
if (!string.IsNullOrWhiteSpace(keyVaultName))
{
    var kvUri = new Uri($"https://{keyVaultName}.vault.azure.net/");
    builder.Configuration.AddAzureKeyVault(kvUri, new DefaultAzureCredential(),
        new NeptuneKeyVaultSecretManager());
    // Re-add env vars after the vault so local overrides still win.
    builder.Configuration.AddEnvironmentVariables();
}

builder.Host.UseSerilog((context, services, configuration) =>
{
    configuration
        .Enrich.FromLogContext()
        .ReadFrom.Configuration(context.Configuration);
});

builder.Services.Configure<NeptuneExternalAPIConfiguration>(builder.Configuration);
var configuration = builder.Configuration.Get<NeptuneExternalAPIConfiguration>();

builder.Services.AddDbContext<NeptuneDbContext>(c =>
{
    c.UseSqlServer(configuration.DatabaseConnectionString, x =>
    {
        x.CommandTimeout((int)TimeSpan.FromMinutes(3).TotalSeconds);
        x.UseNetTopologySuite();
    });
});

builder.Services.AddSingleton<IHttpContextAccessor, HttpContextAccessor>();

builder.Services.AddSingleton(_ => new AzureBlobStorageService(configuration.AzureBlobStorageConnectionString));

// NPT-1165: OGC API – Features over the map-layer registry, for people who read the layers from their
// own GIS software. Only layers whose registry entry lists PublicAttributes are served, with those
// columns only, plus the collections of NeptuneOgcCollections. They need an API key like every other
// endpoint here, and each key reads only its person's jurisdictions in the collections whose rows belong
// to one (every jurisdiction for Admins). They read the database through the map layers' own read-only
// connection and never through the application's. The connection is resolved when a layer is first read
// and not here, so a missing setting fails those endpoints and leaves the rest of the API up.
var isDevelopment = builder.Environment.IsDevelopment();
var environmentName = builder.Environment.EnvironmentName;
builder.Services.AddMapLayers(options =>
{
    options.ConnectionString = MapLayerConnections.ResolveConnectionString(configuration.MapLayerConnectionString,
        configuration.DatabaseConnectionString, isDevelopment, environmentName);
    // And the connection it is given must not be able to write, whichever identity it resolves to.
    options.RequireReadOnlyConnection = !isDevelopment;
});
builder.Services.AddOgcFeatures(options =>
{
    options.Title = "Orange County Stormwater Tools — map layers";
    options.Description = "Published map layers of the Orange County Stormwater Tools, as OGC API – Features. Read-only. " +
                          "Every request needs your API key, in the x-api-key header or as ?token= in the URL; " +
                          "layers whose data belongs to a jurisdiction hold only your jurisdictions' data.";
    options.ServiceDescriptionPath = "/openapi/v1.json";
    options.ServiceDocumentationPath = "/docs";
    // The GeoServer layers no map draws, and the state plane system outside users read GeoServer's layers in.
    foreach (var collection in NeptuneOgcCollections.All)
    {
        options.Collections.Add(collection);
    }

    options.AdditionalCrs.Add(NeptuneOgcCollections.CaliforniaZone6Feet);

    options.RequireSignIn = true;
    options.ResolveScope = OgcJurisdictionScope.ResolveAsync;
    // A key given in the URL goes into the links, so a GIS program following them sends it again.
    options.CarriedParameters.Add(WebServiceTokenAuthenticationHandler.TokenQueryParamName);
});

// One address may make so many requests a minute to the OGC endpoints. The address is the caller's own
// because of the forwarded-headers handling below.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddOgcFeaturesPolicy(configuration.OgcRequestsPerMinutePerAddress);
});

// PascalCase JSON property names everywhere — matches the legacy PowerBI controller
// response shape that existing client dashboards parse. Both config blocks are required:
//   - AddControllers().AddJsonOptions → runtime JSON bytes from MVC controller actions.
//   - ConfigureHttpJsonOptions       → OpenAPI schema that Scalar renders.
// ASP.NET Core defaults to JsonSerializerDefaults.Web (camelCase) on both sides; we
// override both to get PascalCase + a schema that matches the runtime bytes.
builder.Services.AddControllers()
    // NPT-1165: this project references the map-layer library for its OGC endpoints, and a referenced
    // library's controllers are picked up without being asked. The map's own endpoints (map-layers/*)
    // belong to the main API only.
    .WithoutMapLayerControllers()
    .AddJsonOptions(options =>
{
    options.JsonSerializerOptions.PropertyNamingPolicy = null;
});

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = null;
});

builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
    // GeoJSON too: a page of the OGC endpoints' features is mostly coordinates and compresses well.
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(new[] { "application/json", OgcFeaturesEndpoints.GeoJsonContentType });
});
builder.Services.Configure<BrotliCompressionProviderOptions>(options => options.Level = CompressionLevel.Optimal);
builder.Services.Configure<GzipCompressionProviderOptions>(options => options.Level = CompressionLevel.Optimal);

builder.Services.AddOpenApi(options =>
{
    options.AddScalarTransformers();

    options.AddDocumentTransformer((document, _, _) =>
    {
        document.Info = new OpenApiInfo
        {
            Title = "Orange County Stormwater Tools — External API",
            Version = "1.0",
            Description = "Read-only data endpoints for external consumers (PowerBI dashboards, partner reporting). " +
                          "All requests require an `x-api-key` header containing your personal access token. " +
                          "Generate or rotate your token from the Web Services tab inside the Data Hub of the OC Stormwater Tools site. " +
                          "The OGC API – Features endpoints under `/ogc` serve map layers to GIS software with the same key, which a program that can't send a header may give as `?token=` in the URL. " +
                          "Their layers whose data belongs to a jurisdiction hold only the jurisdictions you are assigned to, or every jurisdiction for an Admin.",
            Contact = new OpenApiContact
            {
                Name = "OC Stormwater Tools Support",
                Email = "support@ocstormwatertools.org"
            }
        };
        return Task.CompletedTask;
    });

    options.AddDocumentTransformer<ApiKeySecuritySchemeTransformer>();
});

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = WebServiceTokenAuthenticationHandler.SchemeName;
    options.DefaultChallengeScheme = WebServiceTokenAuthenticationHandler.SchemeName;
})
.AddScheme<AuthenticationSchemeOptions, WebServiceTokenAuthenticationHandler>(WebServiceTokenAuthenticationHandler.SchemeName, _ => { });

// AKS ingress terminates TLS and forwards the request to the pod over HTTP, setting
// X-Forwarded-Proto: https. Without this, Request.Scheme stays "http" inside the pod,
// which (a) makes UseHttpsRedirection issue a needless 301 (PowerBI / curl users without
// -L get stuck on it) and (b) makes the OpenAPI auto-detected server URL render as
// "http://qa-api..." in Scalar, so the "try it out" client originates an http request
// that has to follow the same 301.
//
// Clearing KnownNetworks/KnownProxies makes the middleware trust X-Forwarded-* from
// any source IP. This is the standard ASP.NET-on-Kubernetes pattern (also what the
// ASPNETCORE_FORWARDEDHEADERS_ENABLED env var does under the hood) and is defensible
// here because:
//   - The pod is only reachable through the AKS ingress; it isn't exposed directly to
//     the internet, so external clients can't spoof these headers.
//   - The pod CIDR varies per cluster, so hardcoding a known-network entry is brittle
//     and would have to be re-tracked on every cluster recreation.
//   - The only practical spoof vector is from another pod inside the cluster, which
//     would already imply an existing compromise.
// If the pod is ever exposed directly (bypassing the ingress) this trust list must be
// tightened — e.g. via configuration-driven KnownNetworks for the ingress controller.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddHealthChecks().AddDbContextCheck<NeptuneDbContext>();
builder.Services.AddProblemDetails();

var app = builder.Build();

app.UseSerilogRequestLogging(opts =>
{
    opts.EnrichDiagnosticContext = LogHelper.EnrichFromRequest;
    opts.GetLevel = LogHelper.CustomGetLevel;
});

if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
}
else
{
    app.UseExceptionHandler();
}

// Must run before UseHttpsRedirection so the redirector sees the original scheme.
app.UseForwardedHeaders();
app.UseHttpsRedirection();
app.UseResponseCompression();
app.UseRouting();
app.UseCors(policy =>
{
    policy.AllowAnyOrigin();
    policy.AllowAnyHeader();
    policy.AllowAnyMethod();
    policy.WithExposedHeaders("WWW-Authenticate");
});
// After routing, so the limiter sees which endpoint a request is for: only the OGC endpoints carry a policy.
// Before authentication, so a request over the limit is turned away before anything is read for it: the
// API key handler looks a key up in the database for every request that carries one, whatever the endpoint.
// The limit goes by the caller's address alone, so it needs nothing authentication would add.
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<AccessDeniedMiddleware>();
app.UseMiddleware<WebServiceAccessLogMiddleware>();
app.UseMiddleware<LogHelper>();
app.MapControllers();
app.MapOgcFeatures().RequireRateLimiting(OgcFeaturesEndpoints.RateLimitPolicy);
app.MapHealthChecks("/healthz");

app.MapOpenApi();
app.MapScalarApiReference("/docs", options =>
{
    options.Title = "OC Stormwater Tools — External API";
    options.ShowSidebar = true;
    options.HideModels = false;
    options.AddPreferredSecuritySchemes(WebServiceTokenAuthenticationHandler.SchemeName);
});

app.Run();
