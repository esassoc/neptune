namespace Neptune.MapLayers.Ogc;

/// <summary>Settings the host application supplies to the OGC API – Features endpoints.</summary>
public sealed class OgcFeaturesOptions
{
    /// <summary>The path the endpoints sit under, without slashes at either end.</summary>
    public string RoutePrefix { get; set; } = "ogc";

    /// <summary>The landing page's title.</summary>
    public string Title { get; set; } = "Map layers";

    /// <summary>The landing page's description.</summary>
    public string? Description { get; set; }

    /// <summary>Features in a page when the request names no <c>limit</c>.</summary>
    public int DefaultLimit { get; set; } = 100;

    /// <summary>
    /// The most features a page may hold. A request for more gets this many. Null uses the kit's own cap on
    /// a GeoJSON response (<see cref="Kit.MapLayerOptions.MaxFeaturesPerResponse"/>).
    /// </summary>
    public int? MaxLimit { get; set; }

    /// <summary>
    /// Where the host's API definition is, as a path on the host or a full URL. The landing page links to
    /// it. A landing page has to link to the definition, its documentation, or both.
    /// </summary>
    public string? ServiceDescriptionPath { get; set; }

    /// <summary>The media type of the API definition.</summary>
    public string ServiceDescriptionType { get; set; } = "application/vnd.oai.openapi+json;version=3.1";

    /// <summary>Where the host's API documentation for people is, as a path on the host or a full URL.</summary>
    public string? ServiceDocumentationPath { get; set; }
}
