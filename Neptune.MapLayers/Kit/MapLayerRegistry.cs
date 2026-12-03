using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// The set of layers the map endpoints serve. Entries are code, so a layer's definition ships in the same
/// change as its view, and nothing can widen what a layer exposes at runtime.
/// </summary>
public sealed class MapLayerRegistry
{
    private readonly Dictionary<MapLayerKey, MapLayer> _layers;

    public MapLayerRegistry(IEnumerable<MapLayer> layers)
    {
        _layers = [];
        foreach (var layer in layers)
        {
            layer.Validate();
            if (!_layers.TryAdd(layer.Key, layer))
            {
                throw new InvalidOperationException($"Map layer {layer.Key} is registered twice.");
            }
        }
    }

    public IReadOnlyCollection<MapLayer> Layers => _layers.Values;

    public MapLayer Get(MapLayerKey key) => _layers[key];

    /// <summary>Finds a layer by the key in a URL. Only names are accepted, never the enum's numeric value.</summary>
    public bool TryGet(string? layerKey, out MapLayer layer)
    {
        layer = null!;
        if (string.IsNullOrEmpty(layerKey) || char.IsDigit(layerKey[0]) || layerKey[0] == '-')
        {
            return false;
        }

        return Enum.TryParse<MapLayerKey>(layerKey, ignoreCase: true, out var key)
               && Enum.IsDefined(key)
               && _layers.TryGetValue(key, out layer!);
    }
}
