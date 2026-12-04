using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>What the map needs to know to add each layer as a source.</summary>
public sealed class MapLayerManifestDto
{
    public List<MapLayerManifestItemDto> Layers { get; set; } = [];
}

public sealed class MapLayerManifestItemDto
{
    public MapLayerKey Key { get; set; }

    /// <summary>The layer's name inside a tile or PMTiles file (the style's <c>source-layer</c>).</summary>
    public string SourceLayer { get; set; } = "";

    public RefreshPattern Refresh { get; set; }

    /// <summary>
    /// How the layer is served right now. A PMTiles layer with no file built for its current version is
    /// reported, and served, as tiles.
    /// </summary>
    public ServingMode Serving { get; set; }

    /// <summary>The layer's data version. It is already part of the URLs below.</summary>
    public long Version { get; set; }

    public int MinZoom { get; set; }

    public int MaxZoom { get; set; }

    /// <summary>The attribute holding a feature's id.</summary>
    public string IDAttribute { get; set; } = "";

    /// <summary>Tile URL template, relative to the API root, with <c>{z}</c>, <c>{x}</c> and <c>{y}</c> placeholders.</summary>
    public string TilesUrl { get; set; } = "";

    /// <summary>PMTiles file URL relative to the API root, when <see cref="Serving"/> is Pmtiles.</summary>
    public string? PmtilesUrl { get; set; }
}

/// <summary>Body of a features-by-id request too long for a query string.</summary>
public sealed class MapLayerFeatureIDsDto
{
    public List<int> IDs { get; set; } = [];
}
