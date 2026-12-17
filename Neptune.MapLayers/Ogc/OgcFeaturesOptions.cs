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

    /// <summary>
    /// Collections published beyond the registry's map layers: views no map draws. Their ids must not be a
    /// map layer's key.
    /// </summary>
    public IList<OgcCollection> Collections { get; } = [];

    /// <summary>
    /// Coordinate reference systems features can be asked for besides longitude and latitude (CRS84), by the
    /// <c>crs</c> parameter, and boxes given in by <c>bbox-crs</c> (OGC API – Features Part 2).
    /// </summary>
    public IList<OgcCrs> AdditionalCrs { get; } = [];
}
