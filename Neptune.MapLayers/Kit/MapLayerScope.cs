using System.Security.Cryptography;
using System.Text;
using NetTopologySuite.Features;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// The rows of a layer one caller may read, for a layer the host limits by caller
/// (<see cref="MapLayerOptions.ResolveScope"/>). Two callers with the same <see cref="Key"/> read the same
/// rows, so the key is what the tile cache and the tile URLs are told apart by.
/// </summary>
public sealed class MapLayerScope
{
    private readonly Func<BoundFilter>? _filter;

    /// <param name="key">
    /// Names the rows the scope allows, the same for every caller who may read the same rows, and different
    /// when the rows differ (for example the sorted ids of the caller's jurisdictions). It never reaches a
    /// URL as it is, only as <see cref="UrlToken"/>.
    /// </param>
    /// <param name="filter">
    /// Makes the predicate that keeps a read to the scope's rows. Called once per statement, because a SQL
    /// parameter belongs to one command; its parameter names must start with <c>@scope</c>. Null when
    /// the scope allows every row.
    /// </param>
    /// <param name="keepsFeature">
    /// The same test made on a feature's tile attributes, for a layer served from a PMTiles file: the caller's
    /// tiles are cut from the file's. Without it, such a layer's tiles are built from the database for this scope.
    /// </param>
    public MapLayerScope(string key, Func<BoundFilter>? filter, Func<IAttributesTable, bool>? keepsFeature = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        Key = key;
        _filter = filter;
        KeepsFeature = keepsFeature;
        UrlToken = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)))[..16].ToLowerInvariant();
    }

    /// <summary>Every row of the layer: an Admin, say. The responses are still the caller's alone.</summary>
    public static MapLayerScope Everything { get; } = new("*", null);

    /// <summary>No row of the layer.</summary>
    public static MapLayerScope Nothing { get; } = new("-", () => new BoundFilter("1 = 0", []), _ => false);

    public string Key { get; }

    /// <summary>Stands for <see cref="Key"/> in a tile URL, so that each scope's tiles have URLs of their own.</summary>
    public string UrlToken { get; }

    public bool IsEverything => _filter == null;

    public bool IsNothing => ReferenceEquals(this, Nothing);

    /// <summary>Whether a feature read from a PMTiles file is one of the scope's rows; null when the scope can't tell from tile attributes.</summary>
    public Func<IAttributesTable, bool>? KeepsFeature { get; }

    /// <summary>The predicate for one statement, or null when every row is allowed.</summary>
    public BoundFilter? Filter() => _filter?.Invoke();
}
