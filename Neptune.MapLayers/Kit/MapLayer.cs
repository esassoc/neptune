using System.Text.RegularExpressions;
using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>How a layer's data changes. This decides how long its tiles may be cached.</summary>
public enum RefreshPattern
{
    /// <summary>Changes when someone reloads it (a resync or an upload), or rarely.</summary>
    Static,

    /// <summary>Recomputed by a background job.</summary>
    Batch,

    /// <summary>Edited in the app.</summary>
    Live,
}

/// <summary>How a layer is delivered to the map.</summary>
public enum ServingMode
{
    /// <summary>Vector tiles built per request from the layer's view.</summary>
    Tiles,

    /// <summary>
    /// A PMTiles file built ahead of time. Until a file exists for the layer's current data version, the
    /// layer is served as <see cref="Tiles"/> instead, so a freshly restored database never shows a blank map.
    /// </summary>
    Pmtiles,
}

/// <summary>
/// Keeps zoomed-out tiles small. A polygon that would cover less than
/// <paramref name="MinFeatureSizePixels"/> screen pixels on a side is sent as a single point instead of
/// its full outline, carrying only <paramref name="PointAttributes"/> (what a style needs to colour a
/// dot). Points that land on the same spot with the same attributes are sent once. The map still shows
/// that something is there, and swaps in the real outlines as the user zooms in. It applies to tiles at
/// zoom <paramref name="UpToZoom"/> and below; past the zoom where nearly every shape is big enough to
/// draw, sorting shapes by size costs more than it saves.
/// </summary>
public sealed record MapLayerOverview(double MinFeatureSizePixels, IReadOnlyList<string> PointAttributes, int UpToZoom);

/// <summary>Who may read a layer. There is deliberately no default: every registry entry states it.</summary>
public abstract record LayerAccess
{
    /// <summary>Readable without signing in. The layer's tile attributes are therefore public.</summary>
    public static readonly LayerAccess Anonymous = new AnonymousAccess();

    /// <summary>Readable by any signed-in user.</summary>
    public static readonly LayerAccess Authenticated = new AuthenticatedAccess();

    public sealed record AnonymousAccess : LayerAccess;

    public sealed record AuthenticatedAccess : LayerAccess;
}

/// <summary>
/// One map layer: the view it reads, the columns it may expose and the filters it accepts. A layer can
/// reach nothing in the database beyond what is named here.
/// </summary>
/// <param name="Key">The layer's key.</param>
/// <param name="View">Schema-qualified view or table, for example <c>dbo.vGeoServerDelineation</c>.</param>
/// <param name="IDColumn">Integer column that identifies a feature. Written as the tile feature id.</param>
/// <param name="GeometryColumn">A <c>geometry</c> column in SRID 4326.</param>
/// <param name="Refresh">How the data changes.</param>
/// <param name="Serving">How the layer is delivered.</param>
/// <param name="TileAttributes">Columns written into tiles. Keep to what styles and client filters need.</param>
/// <param name="FeatureAttributes">Columns returned by the GeoJSON endpoints.</param>
/// <param name="PublicAttributes">Columns published to outside consumers, or null when the layer is not published.</param>
/// <param name="MinZoom">Tiles below this zoom are empty.</param>
/// <param name="MaxZoom">Highest zoom tiles are built for; the map overzooms beyond it.</param>
/// <param name="Filters">The query parameters the layer accepts. Anything else is rejected.</param>
/// <param name="Access">Who may read the layer. Required.</param>
/// <param name="Where">A fixed predicate applied to every read, written in code, never from a request.</param>
/// <param name="Overview">
/// For polygon layers: how shapes too small to see are sent in tiles below <paramref name="MaxZoom"/>.
/// Null sends every shape in full at every zoom.
/// </param>
/// <param name="TenantColumn">For multi-tenant apps: the column every read must be scoped by. Unused in Neptune.</param>
public sealed record MapLayer(
    MapLayerKey Key,
    string View,
    string IDColumn,
    string GeometryColumn,
    RefreshPattern Refresh,
    ServingMode Serving,
    IReadOnlyList<string> TileAttributes,
    IReadOnlyList<string> FeatureAttributes,
    IReadOnlyList<string>? PublicAttributes,
    int MinZoom,
    int MaxZoom,
    IReadOnlyList<MapLayerFilter> Filters,
    LayerAccess Access,
    string? Where = null,
    string? TenantColumn = null,
    MapLayerOverview? Overview = null)
{
    private static readonly Regex Identifier = new("^[A-Za-z_][A-Za-z0-9_]*$", RegexOptions.Compiled);

    /// <summary>The name of the layer inside a vector tile or a PMTiles file.</summary>
    public string SourceLayerName => Key.ToString();

    /// <summary>
    /// Throws if any name in the entry is not a plain SQL identifier. Names are written in code, so this
    /// guards against typos, and it is what lets the query builder bracket-quote them without escaping.
    /// </summary>
    public void Validate()
    {
        var viewParts = View.Split('.');
        Require(viewParts.Length == 2 && viewParts.All(Identifier.IsMatch), $"{Key}: View must be schema.name, got \"{View}\".");
        RequireIdentifier(IDColumn, nameof(IDColumn));
        RequireIdentifier(GeometryColumn, nameof(GeometryColumn));
        foreach (var column in TileAttributes.Concat(FeatureAttributes).Concat(PublicAttributes ?? []))
        {
            RequireIdentifier(column, "attribute");
        }

        foreach (var filter in Filters)
        {
            RequireIdentifier(filter.Column, $"filter \"{filter.Name}\" column");
            Require(Identifier.IsMatch(filter.Name), $"{Key}: filter name \"{filter.Name}\" is not a plain identifier.");
        }

        if (TenantColumn != null)
        {
            RequireIdentifier(TenantColumn, nameof(TenantColumn));
        }

        if (Overview != null)
        {
            Require(Overview.MinFeatureSizePixels > 0, $"{Key}: the overview's minimum feature size must be positive.");
            Require(Overview.PointAttributes.All(x => TileAttributes.Contains(x)), $"{Key}: overview point attributes must be tile attributes.");
        }

        Require(MinZoom is >= 0 and <= 22 && MaxZoom is >= 0 and <= 22 && MinZoom <= MaxZoom, $"{Key}: zoom range {MinZoom}-{MaxZoom} is not valid.");
        Require(Filters.Select(x => x.Name).Distinct(StringComparer.OrdinalIgnoreCase).Count() == Filters.Count, $"{Key}: duplicate filter names.");
    }

    /// <summary>True when tiles at this zoom send small shapes as points (see <see cref="MapLayerOverview"/>).</summary>
    public bool UsesOverviewAt(int z) => Overview != null && z <= Overview.UpToZoom && z < MaxZoom;

    internal string QuotedView =>string.Join(".", View.Split('.').Select(Quote));

    internal static string Quote(string identifier) => $"[{identifier}]";

    private void RequireIdentifier(string value, string what) =>
        Require(Identifier.IsMatch(value), $"{Key}: {what} \"{value}\" is not a plain identifier.");

    private static void Require(bool condition, string message)
    {
        if (!condition)
        {
            throw new InvalidOperationException(message);
        }
    }
}
