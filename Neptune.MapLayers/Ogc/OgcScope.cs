using Microsoft.Data.SqlClient;
using Neptune.MapLayers.Kit;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// Which rows of a scoped collection (<see cref="OgcCollection.ScopeColumn"/>) a caller may read: those whose
/// scope column holds one of <see cref="IDs"/>, or every row when <see cref="IDs"/> is null. The host works
/// it out for each request (<see cref="OgcFeaturesOptions.ResolveScope"/>). A collection with no scope column
/// is read whole whatever the scope.
/// </summary>
public sealed class OgcScope
{
    private OgcScope(IReadOnlyCollection<int>? ids)
    {
        IDs = ids?.Distinct().Order().ToList();
        Key = IDs == null ? "*" : string.Join(",", IDs);
    }

    /// <summary>Every row of every collection.</summary>
    public static OgcScope Everything { get; } = new(null);

    /// <summary>Only rows whose scope column holds one of <paramref name="ids"/>. No ids reads no rows.</summary>
    public static OgcScope Only(IEnumerable<int> ids) => new(ids.ToList());

    /// <summary>The values a scoped collection's rows may hold, in order; null for every row.</summary>
    public IReadOnlyList<int>? IDs { get; }

    /// <summary>Tells scopes apart: two scopes with the same key read the same rows.</summary>
    public string Key { get; }

    /// <summary>
    /// The predicate that keeps a collection to this scope, or null when it reads the whole collection. A
    /// new predicate each call: a parameter belongs to one command.
    /// </summary>
    public BoundFilter? FilterFor(OgcCollection collection)
    {
        if (collection.ScopeColumn == null || IDs == null)
        {
            return null;
        }

        if (IDs.Count == 0)
        {
            return new BoundFilter("1 = 0", []);
        }

        var parameters = IDs.Select((id, i) => new SqlParameter($"@scope{i}", id)).ToList();
        return new BoundFilter($"{MapLayer.Quote(collection.ScopeColumn)} in ({string.Join(", ", parameters.Select(x => x.ParameterName))})", parameters);
    }

    /// <summary>The key a collection's extent is kept under for this scope: the collection's own when the scope doesn't touch it.</summary>
    public string ExtentKeyFor(OgcCollection collection) => collection.ScopeColumn == null || IDs == null ? collection.Id : $"{collection.Id}|{Key}";
}
