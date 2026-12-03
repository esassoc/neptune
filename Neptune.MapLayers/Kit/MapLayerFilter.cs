namespace Neptune.MapLayers.Kit;

public enum MapLayerFilterKind
{
    Int,
    IntList,
    String,
}

/// <summary>
/// One query parameter a layer accepts, and the column it filters. Use the <see cref="Filter"/> factory.
/// </summary>
public sealed record MapLayerFilter(string Name, string Column, MapLayerFilterKind Kind, IReadOnlyList<string>? AllowedValues = null);

public static class Filter
{
    /// <summary><c>?name=12</c> becomes <c>Column = 12</c>.</summary>
    public static MapLayerFilter Int(string name, string column) => new(name, column, MapLayerFilterKind.Int);

    /// <summary><c>?name=1,2,3</c> becomes <c>Column in (1, 2, 3)</c>.</summary>
    public static MapLayerFilter IntList(string name, string column) => new(name, column, MapLayerFilterKind.IntList);

    /// <summary><c>?name=value</c> becomes <c>Column = 'value'</c>, for one of a fixed list of values only.</summary>
    public static MapLayerFilter OneOf(string name, string column, params string[] allowedValues) =>
        new(name, column, MapLayerFilterKind.String, allowedValues);
}
