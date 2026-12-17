using Hangfire;
using Hangfire.SqlServer;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Neptune.API.Services;
using Neptune.API.Services.AI;
using Neptune.API.Services.Filter;
using Neptune.API.Services.Middleware;
using Neptune.Common.Email;
using Neptune.Common.JsonConverters;
using Neptune.Common.Services;
using Neptune.Common.Services.GDAL;
using Neptune.EFModels.Entities;
using Neptune.Jobs;
using Neptune.Jobs.Hangfire;
using Neptune.Jobs.Services;
using Neptune.MapLayers.Kit;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO.Converters;
using Anthropic;
using SendGrid;
using Serilog;
using System;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using LogHelper = Neptune.API.Services.Logging.LogHelper;

namespace Neptune.API
{
    public class Startup
    {
        public Startup(IWebHostEnvironment environment, IConfiguration configuration)
        {
            Configuration = configuration;
            Environment = environment;
        }

        public IConfiguration Configuration { get; }
        public IWebHostEnvironment Environment { get; }

        // This method gets called by the runtime. Use this method to add services to the container.
        public void ConfigureServices(IServiceCollection services)
        {
            // Kestrel's default MaxRequestBodySize is 30,000,000 bytes (~28.6 MB). Legitimate
            // uploads — WQMP PDFs bound for AI extraction, GIS files, land use blocks — are
            // larger, so raise the global transport cap. A per-endpoint [RequestFormLimits] is
            // NOT enough on its own: it only lifts the multipart form-length limit, not Kestrel's
            // body cap, so without this an oversized upload fails with "Request body too large.
            // The max request body size is 30000000 bytes." before the endpoint's form is read.
            // Per-endpoint [RequestSizeLimit] still narrows this where a smaller cap is wanted.
            const long maxUploadBytes = 400L * 1024 * 1024; // 400 MB — unified WQMP PDF/upload ceiling
            services.Configure<KestrelServerOptions>(options => options.Limits.MaxRequestBodySize = maxUploadBytes);
            services.Configure<FormOptions>(options => options.MultipartBodyLengthLimit = maxUploadBytes);

            services.AddControllers(options =>
                {
                    options.SuppressImplicitRequiredAttributeForNonNullableReferenceTypes = true;
                })
                // NPT-1165: the map-layer endpoints live in their own library so they can be hosted elsewhere later.
                .AddApplicationPart(typeof(MapLayersController).Assembly)
                .AddJsonOptions(options =>
            {
                var scale = Math.Pow(10, 6);
                var geometryFactory = new GeometryFactory(new PrecisionModel(scale), 4326);
                options.JsonSerializerOptions.Converters.Add(new GeoJsonConverterFactory(geometryFactory, false));
                options.JsonSerializerOptions.Converters.Add(new DateTimeConverter());
                options.JsonSerializerOptions.Converters.Add(new NullableDateTimeConverter());
                options.JsonSerializerOptions.Converters.Add(new DoubleConverter(7));
                options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
                options.JsonSerializerOptions.ReadCommentHandling = JsonCommentHandling.Skip;
                options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
                options.JsonSerializerOptions.WriteIndented = false;
                options.JsonSerializerOptions.PropertyNameCaseInsensitive = false;
                options.JsonSerializerOptions.PropertyNamingPolicy = null;
                options.JsonSerializerOptions.NumberHandling = JsonNumberHandling.AllowReadingFromString;
            });

            services.AddResponseCompression(options =>
            {
                options.EnableForHttps = true;
                options.Providers.Add<BrotliCompressionProvider>();
                options.Providers.Add<GzipCompressionProvider>();
                // Vector tiles are protobuf and compress to about half their size. PMTiles files are left
                // alone: they are compressed inside and are read by byte range.
                options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(new[] { "application/json", MapLayersController.VectorTileContentType });
            });
            services.Configure<BrotliCompressionProviderOptions>(options => options.Level = CompressionLevel.Optimal);
            services.Configure<GzipCompressionProviderOptions>(options => options.Level = CompressionLevel.Optimal);

            // Emit RFC 7807 ProblemDetails JSON for unhandled exceptions (paired with the
            // parameterless app.UseExceptionHandler() below). Mirrors Neptune.ExternalAPI.
            services.AddProblemDetails();

            services.Configure<NeptuneConfiguration>(Configuration);
            services.Configure<NeptuneJobConfiguration>(Configuration);
            services.Configure<SendGridConfiguration>(Configuration);
            var configuration = Configuration.Get<NeptuneConfiguration>();
            services.AddSingleton(Configuration);


            #region Auth0 authentication
            services.AddAuthentication(options =>
            {
                options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
                options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
            }).AddJwtBearer(options =>
            {
                options.Authority = "https://ocstormwatertools.us.auth0.com/";
                options.Audience = "OCSTApi";
            });

            #endregion

            // Require authentication by default - endpoints must explicitly use [AllowAnonymous] for public access
            services.AddAuthorizationBuilder()
                .SetFallbackPolicy(new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
                    .RequireAuthenticatedUser()
                    .Build());

            services.AddDbContext<NeptuneDbContext>(c =>
            {
                c.UseSqlServer(configuration.DatabaseConnectionString, x =>
                {
                    x.CommandTimeout((int)TimeSpan.FromMinutes(10).TotalSeconds);
                    x.UseNetTopologySuite();
                });
                // NPT-1165: any tracked save that changes a map layer's rows raises that layer's version.
                c.AddInterceptors(new MapLayerChangeInterceptor());
            });

            AddExternalHttpClientServices(services, configuration);

            services.AddScoped<AzureBlobStorageService>(sp =>
                new AzureBlobStorageService(sp.GetRequiredService<IOptions<NeptuneConfiguration>>().Value.AzureBlobStorageConnectionString));
            // NPT-1165: map layers read through their own connection (see NeptuneConfiguration.MapLayerConnectionString).
            // Outside Development it is required, so the anonymous map endpoints never read as the application.
            // It is resolved when the map layers are first used and not here: the build's swagger step starts
            // this class with no configuration at all.
            var isDevelopment = Environment.IsDevelopment();
            var environmentName = Environment.EnvironmentName;
            services.AddMapLayers(options =>
            {
                options.ConnectionString = MapLayerConnection.Resolve(configuration.MapLayerConnectionString,
                    configuration.DatabaseConnectionString, isDevelopment, environmentName);
                // And the connection it is given must not be able to write, whichever identity it resolves to.
                options.RequireReadOnlyConnection = !isDevelopment;
                // Layers whose rows belong to a jurisdiction go to that jurisdiction's people (and the public,
                // as far as each jurisdiction's public settings say).
                options.ResolveScope = MapLayerCallerScopes.ResolveAsync;
            });
            services.AddSingleton<MapLayerCallerScopes>();
            services.AddSingleton<IMapLayerFileStore>(_ => string.IsNullOrWhiteSpace(configuration.MapLayerLocalFileFolder)
                ? new BlobMapLayerFileStore(configuration.AzureBlobStorageConnectionString)
                : new FolderMapLayerFileStore(configuration.MapLayerLocalFileFolder));
            services.AddScoped<ImpersonationService>();
            services.AddSingleton<IPromptTemplateService, PromptTemplateService>();
            services.AddScoped<WqmpPdfBlobReader>();
            services.AddScoped<AnthropicFileService>();
            services.AddScoped<WqmpExtractionService>();
            // NPT-1133: the Claude CLI path defaults on in Development and is refused anywhere else.
            WqmpExtractionClientRegistration.Add(services, configuration, cliAllowed: Environment.IsDevelopment(), Environment.EnvironmentName);

            services.AddSingleton<IHttpContextAccessor, HttpContextAccessor>();
            services.AddScoped(s => s.GetService<IHttpContextAccessor>().HttpContext);
            services.AddScoped(s => UserContext.GetUserAsDtoFromHttpContext(s.GetService<NeptuneDbContext>(), s.GetService<IHttpContextAccessor>().HttpContext));

            #region Anthropic
            // ClientOptions.Timeout is a per-request value the SDK applies via CancellationToken,
            // but the SDK's underlying HttpClient still uses .NET's default 100-second timeout
            // unless we hand it our own HttpClient. For streaming (CreateStreaming) on a cold
            // prompt cache with a large file_id reference, time-to-first-byte can exceed 100s
            // — we hit "TaskCanceledException: HttpClient.Timeout of 100 seconds elapsing" on
            // 92 MB scanned WQMP extractions. Use Timeout.InfiniteTimeSpan on the inner client
            // and rely on per-call CancellationTokens (we wrap each category extraction in a
            // 4-minute CTS upstream) to bound run-time.
            services.AddSingleton(_ => new AnthropicClient(new Anthropic.Core.ClientOptions
            {
                ApiKey = configuration.AnthropicApiKey,
                Timeout = TimeSpan.FromMinutes(5),
                HttpClient = new HttpClient { Timeout = Timeout.InfiniteTimeSpan },
            }));
            #endregion

            #region Sendgrid

            // Register SendGrid client from official SDK (not the Extensions DI package)
            services.AddSingleton<ISendGridClient>(_ => new SendGridClient(configuration.SendGridApiKey));
            services.AddSingleton<SitkaSmtpClientService>();
            #endregion

            #region Hangfire
            services.AddHangfire(x => x
                .SetDataCompatibilityLevel(CompatibilityLevel.Version_180)
                .UseSimpleAssemblyNameTypeSerializer()
                .UseRecommendedSerializerSettings()
                .UseSqlServerStorage(configuration.DatabaseConnectionString, new SqlServerStorageOptions
                {
                    CommandBatchMaxTimeout = TimeSpan.FromMinutes(5),
                    SlidingInvisibilityTimeout = TimeSpan.FromMinutes(5),
                    QueuePollInterval = TimeSpan.Zero,
                    UseRecommendedIsolationLevel = true,
                    DisableGlobalLocks = true
                }));

            services.AddHangfireServer(x =>
            {
                x.WorkerCount = 1;
            });
            #endregion

            #region Swagger
            // Base swagger services
            services.AddSwaggerGen(options =>
            {
                options.DocumentFilter<UseMethodNameAsOperationIdFilter>();
                options.OperationFilter<AnonymousOperationFilter>();
                options.OperationFilter<OptionalAuthOperationFilter>();
            });
            #endregion

            services.AddHealthChecks().AddDbContextCheck<NeptuneDbContext>();
        }

        private static void AddExternalHttpClientServices(IServiceCollection services, NeptuneConfiguration configuration)
        {
            services.AddHttpClient<NereidService>(c =>
            {
                c.BaseAddress = new Uri(configuration.NereidUrl);
                c.Timeout = TimeSpan.FromDays(1);
            }).ConfigurePrimaryHttpMessageHandler(() =>
            {
                var httpClientHandler = new HttpClientHandler();
                httpClientHandler.ClientCertificateOptions = ClientCertificateOption.Manual;
                httpClientHandler.ServerCertificateCustomValidationCallback =
                    (_, _, _, _) => true;

                return httpClientHandler;
            });

            services.AddHttpClient<OCGISService>(c =>
            {
                c.BaseAddress = new Uri(configuration.OCGISBaseUrl);
                c.Timeout = TimeSpan.FromDays(1);
            }).ConfigurePrimaryHttpMessageHandler(() =>
            {
                var httpClientHandler = new HttpClientHandler();
                httpClientHandler.ClientCertificateOptions = ClientCertificateOption.Manual;
                httpClientHandler.ServerCertificateCustomValidationCallback =
                    (_, _, _, _) => true;

                return httpClientHandler;
            });

            services.AddHttpClient<GDALAPIService>(c =>
            {
                c.BaseAddress = new Uri(configuration.GDALAPIBaseUrl);
                c.Timeout = TimeSpan.FromDays(1);
            }).ConfigurePrimaryHttpMessageHandler(() =>
            {
                var httpClientHandler = new HttpClientHandler();
                httpClientHandler.ClientCertificateOptions = ClientCertificateOption.Manual;
                httpClientHandler.ServerCertificateCustomValidationCallback =
                    (_, _, _, _) => true;

                return httpClientHandler;
            });

            services.AddHttpClient<OverlayAPIService>(c =>
            {
                c.BaseAddress = new Uri(configuration.OverlayAPIBaseUrl);
                c.Timeout = TimeSpan.FromMinutes(configuration.OverlayAPIHttpClientTimeoutMinutes);
            }).ConfigurePrimaryHttpMessageHandler(() =>
            {
                var httpClientHandler = new HttpClientHandler();
                httpClientHandler.ClientCertificateOptions = ClientCertificateOption.Manual;
                httpClientHandler.ServerCertificateCustomValidationCallback =
                    (_, _, _, _) => true;

                return httpClientHandler;
            });
        }

        // This method gets called by the runtime. Use this method to configure the HTTP request pipeline.
        public void Configure(IApplicationBuilder app, IWebHostEnvironment env, IHostApplicationLifetime applicationLifetime)
        {
            app.UseSerilogRequestLogging(opts =>
            {
                opts.EnrichDiagnosticContext = LogHelper.EnrichFromRequest;
                opts.GetLevel = LogHelper.CustomGetLevel;
            });

            if (env.IsDevelopment())
            {
                app.UseDeveloperExceptionPage();
            }
            else
            {
                // Returns RFC 7807 ProblemDetails JSON for unhandled exceptions (see AddProblemDetails()).
                app.UseExceptionHandler();
                // The default HSTS value is 30 days. You may want to change this for production scenarios, see https://aka.ms/aspnetcore-hsts.
                app.UseHsts();
            }
            app.UseHttpsRedirection();
            app.UseResponseCompression();
            app.UseRouting();
            app.UseCors(policy =>
            {
                //TODO: don't allow all origins
                policy.AllowAnyOrigin();
                policy.AllowAnyHeader();
                policy.AllowAnyMethod();
                // Content-Disposition lets the SPA (a different origin on QA/prod) read the server's
                // filename on file downloads; without it saveBlobResponse falls back to a generic name.
                // NPT-1165: the PMTiles reader fetches byte ranges and needs to see these on the response.
                policy.WithExposedHeaders("WWW-Authenticate", "Content-Disposition", "Content-Range", "Accept-Ranges", "ETag",
                    MapLayersController.TruncatedHeader);
                // NPT-1165: the map sends the sign-in with the tiles of layers limited by caller, and so each tile
                // URL is preflighted. A browser keeps the answer per URL for up to this long (Chrome: two hours).
                policy.SetPreflightMaxAge(TimeSpan.FromHours(2));
            });

            app.UseAuthentication();
            app.UseAuthorization();
            app.UseMiddleware<EntityNotFoundMiddleware>();
            app.UseMiddleware<LogHelper>();

            // NPT-1165: a version raised in this process is visible to the map at once, not after the
            // short version cache runs out.
            var mapLayerVersions = app.ApplicationServices.GetRequiredService<MapLayerVersions>();
            var mapLayerRegistry = app.ApplicationServices.GetRequiredService<MapLayerRegistry>();
            var mapLayerLogger = app.ApplicationServices.GetRequiredService<Microsoft.Extensions.Logging.ILogger<Startup>>();
            MapLayerVersionBumps.Bumped += key =>
            {
                mapLayerVersions.Invalidate();

                // A layer served from a built file needs a new file for its new version. Queueing it here
                // covers every way such a layer's data can change, with nothing for each to remember.
                // Until the file is built the layer is read from the database. A failure to queue must
                // not fail the save that raised the version, which has already been committed.
                if (mapLayerRegistry.TryGet(key, out var layer) && layer.Serving == ServingMode.Pmtiles)
                {
                    try
                    {
                        var layerKey = layer.Key;
                        BackgroundJob.Enqueue<MapLayerPmtilesBuildJob>(x => x.RunJob(layerKey, true));
                    }
                    catch (Exception exception)
                    {
                        Microsoft.Extensions.Logging.LoggerExtensions.LogError(mapLayerLogger, exception,
                            "MapLayerPmtilesBuildFailed: could not queue a build of {MapLayerKey}", layer.Key);
                    }
                }
            };

            GlobalJobFilters.Filters.Add(new AutomaticRetryAttribute { Attempts = 0 });

            HangfireJobScheduler.ScheduleRecurringJobs();

            #region Swagger
            // Register swagger middleware and enable the swagger UI which will be 
            // accessible at https://<apihostname>/swagger
            // NOTE: There is no auth on these endpoints out of the box, so they are only served in
            // Development. The checked-in swagger.json the SPA client is generated from is unaffected.
            if (env.IsDevelopment())
            {
                app.UseSwagger();
                app.UseSwaggerUI(c =>
                {
                    c.SwaggerEndpoint($"/swagger/v1/swagger.json", "V1");
                });
            }
            #endregion

            app.UseEndpoints(endpoints =>
            {
                endpoints.MapControllers();
                endpoints.MapHealthChecks("/healthz").AllowAnonymous();
                // Hangfire dashboard uses its own Basic Auth via HangfireAuthorizationFilter,
                // so we allow anonymous at the ASP.NET Core level to bypass the global JWT policy
                endpoints.MapHangfireDashboard("/hangfire", new DashboardOptions()
                {
                    Authorization = new[] { new HangfireAuthorizationFilter(Configuration) }
                }).AllowAnonymous();
            });

            applicationLifetime.ApplicationStopping.Register(OnShutdown);
        }
        private void OnShutdown()
        {
            Thread.Sleep(1000);
        }
    }
}
