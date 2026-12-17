namespace Neptune.MapLayers.Kit;

/// <summary>
/// Where <see cref="MapLayerReader"/> reads features from: a view, its id and geometry columns and a fixed
/// predicate. A <see cref="MapLayer"/> is one; so is an OGC collection that is published without being drawn
/// on a map. Every name has been checked to be a plain identifier before it gets here.
/// </summary>
public interface IMapLayerSource
{
    /// <summary>The name logs give the source.</summary>
    string Name { get; }

    /// <summary>The view, bracket-quoted: <c>[dbo].[vMapLayerDelineation]</c>.</summary>
    string QuotedView { get; }

    /// <summary>Integer column that identifies a feature.</summary>
    string IDColumn { get; }

    /// <summary>A <c>geometry</c> column in SRID 4326.</summary>
    string GeometryColumn { get; }

    /// <summary>A fixed predicate applied to every read, written in code, never from a request.</summary>
    string? Where { get; }

    /// <summary>Stored bounding-box columns to read the source's extent from, or null to measure the shapes.</summary>
    MapLayerStoredShape? StoredShape { get; }
}
