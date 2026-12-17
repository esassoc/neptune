using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// One collection of the OGC endpoints: the view its features are read from and the columns published
/// with them. Most collections are map layers whose registry entry lists
/// <see cref="MapLayer.PublicAttributes"/> (<see cref="FromMapLayer"/>). A host can also publish a view that
/// no map draws (<see cref="OgcFeaturesOptions.Collections"/>).
/// </summary>
/// <param name="Id">The collection's id in a URL.</param>
/// <param name="Title">The collection's title.</param>
/// <param name="View">Schema-qualified view, for example <c>dbo.vMapLayerWatershed</c>.</param>
/// <param name="IDColumn">Integer column that identifies a feature; the feature's id.</param>
/// <param name="GeometryColumn">A <c>geometry</c> column in SRID 4326.</param>
/// <param name="Attributes">The columns published as the features' properties, in this order.</param>
/// <param name="Where">A fixed predicate applied to every read, written in code, never from a request.</param>
/// <param name="StoredShape">Stored bounding-box columns to read the extent from, or null to measure the shapes.</param>
/// <param name="VersionKey">
/// The map layer whose data version tells when the collection's extent has to be read again. A collection
/// with none has its extent read again every hour.
/// </param>
/// <param name="ScopeColumn">
/// The column that decides which rows a caller may read (<see cref="OgcScope"/>), or null when every caller
/// reads the whole collection. It need not be published.
/// </param>
public sealed record OgcCollection(
    string Id,
    string Title,
    string View,
    string IDColumn,
    string GeometryColumn,
    IReadOnlyList<string> Attributes,
    string? Where = null,
    MapLayerStoredShape? StoredShape = null,
    MapLayerKey? VersionKey = null,
    string? ScopeColumn = null) : IMapLayerSource
{
    string IMapLayerSource.Name => Id;

    string IMapLayerSource.QuotedView => string.Join(".", View.Split('.').Select(MapLayer.Quote));

    /// <summary>The collection a published map layer makes: its key as id, its public columns as properties.</summary>
    public static OgcCollection FromMapLayer(MapLayer layer) => new(
        Id: layer.Key.ToString(),
        Title: OgcCollections.TitleOf(layer.Key.ToString()),
        View: layer.View,
        IDColumn: layer.IDColumn,
        GeometryColumn: layer.GeometryColumn,
        Attributes: layer.PublicAttributes ?? throw new InvalidOperationException($"{layer.Key} lists no public columns, so it is not published."),
        Where: layer.Where,
        StoredShape: layer.Overview?.StoredShape,
        VersionKey: layer.Key,
        ScopeColumn: layer.PublicScopeColumn);

    /// <summary>
    /// Throws if any name is not a plain SQL identifier. Names are written in code, so this guards against
    /// typos, and it is what lets the query builder bracket-quote them without escaping.
    /// </summary>
    public void Validate()
    {
        var viewParts = View.Split('.');
        Require(viewParts.Length == 2 && viewParts.All(MapLayer.IsIdentifier), $"View must be schema.name, got \"{View}\".");
        Require(MapLayer.IsIdentifier(Id), $"the id \"{Id}\" is not a plain identifier.");
        foreach (var column in new[] { IDColumn, GeometryColumn }.Concat(Attributes).Concat(StoredShape?.Columns ?? []).Concat(ScopeColumn == null ? [] : [ScopeColumn]))
        {
            Require(MapLayer.IsIdentifier(column), $"column \"{column}\" is not a plain identifier.");
        }

        Require(Attributes.Distinct(StringComparer.OrdinalIgnoreCase).Count() == Attributes.Count, "a column is published twice.");
    }

    private void Require(bool condition, string message)
    {
        if (!condition)
        {
            throw new InvalidOperationException($"OGC collection {Id}: {message}");
        }
    }
}
