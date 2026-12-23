using System.Text.Json;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO.Converters;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// GeoJSON serialization for the map-layer endpoints. The kit brings its own settings instead of relying
/// on the host application's JSON options, so it behaves the same wherever it is hosted.
/// </summary>
public static class MapLayerGeoJson
{
    /// <summary>Seven decimal places of a degree (about a centimetre): enough to round-trip an edited boundary.</summary>
    public static readonly JsonSerializerOptions Options = CreateOptions();

    public static string Serialize(FeatureCollection features) => JsonSerializer.Serialize(features, Options);

    public static FeatureCollection Deserialize(string geoJson) => JsonSerializer.Deserialize<FeatureCollection>(geoJson, Options)!;

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions { PropertyNamingPolicy = null };
        options.Converters.Add(new GeoJsonConverterFactory(new GeometryFactory(new PrecisionModel(1e7), 4326), false));
        return options;
    }
}
