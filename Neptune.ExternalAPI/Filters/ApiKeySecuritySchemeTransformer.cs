using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.Extensions.Options;
using Microsoft.OpenApi;
using Neptune.MapLayers.Ogc;

namespace Neptune.ExternalAPI.Filters;

internal sealed class ApiKeySecuritySchemeTransformer(
    IAuthenticationSchemeProvider authenticationSchemeProvider,
    IOptions<OgcFeaturesOptions> ogcFeaturesOptions) : IOpenApiDocumentTransformer
{
    /// <summary>
    /// True for a path of the OGC API – Features endpoints, which take no API key. Every other documented
    /// path does.
    /// </summary>
    internal static bool IsOpenToAnyone(string path, string ogcRoutePrefix)
    {
        var prefix = "/" + ogcRoutePrefix.Trim('/');
        return path.Equals(prefix, StringComparison.OrdinalIgnoreCase) || path.StartsWith(prefix + "/", StringComparison.OrdinalIgnoreCase);
    }

    public async Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
    {
        var authenticationSchemes = await authenticationSchemeProvider.GetAllSchemesAsync();
        if (authenticationSchemes.Any(authScheme => authScheme.Name == WebServiceTokenAuthenticationHandler.SchemeName))
        {
            var requirements = new Dictionary<string, IOpenApiSecurityScheme>
            {
                [WebServiceTokenAuthenticationHandler.SchemeName] = new OpenApiSecurityScheme
                {
                    Type = SecuritySchemeType.ApiKey,
                    Scheme = WebServiceTokenAuthenticationHandler.SchemeName,
                    In = ParameterLocation.Header,
                    Name = WebServiceTokenAuthenticationHandler.ApiKeyName
                }
            };

            document.Components ??= new OpenApiComponents();
            document.Components.SecuritySchemes = requirements;

            var ogcRoutePrefix = ogcFeaturesOptions.Value.RoutePrefix;
            foreach (var operation in document.Paths
                         .Where(path => !IsOpenToAnyone(path.Key, ogcRoutePrefix))
                         .SelectMany(path => path.Value.Operations))
            {
                operation.Value.Security ??= new List<OpenApiSecurityRequirement>();
                operation.Value.Security.Add(new OpenApiSecurityRequirement
                {
                    [new OpenApiSecuritySchemeReference(WebServiceTokenAuthenticationHandler.SchemeName)] = new List<string>()
                });
            }
        }
    }
}
