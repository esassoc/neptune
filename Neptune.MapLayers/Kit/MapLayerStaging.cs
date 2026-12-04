using System.Text.Json;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO.Converters;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Writes a layer's features as newline-delimited GeoJSON, the form the PMTiles build reads. One feature
/// per line and streamed, so a layer of a million parcels never has to fit in memory.
/// </summary>
public static class MapLayerStaging
{
    public const string FileExtension = ".geojsonl";

    private static readonly JsonSerializerOptions GeometryOptions = CreateGeometryOptions();
    private static readonly byte[] NewLine = "\n"u8.ToArray();

    /// <summary>The name a layer's staged file is stored under while its PMTiles file is being built.</summary>
    public static string Name(MapLayer layer, long version) => $"_staging/{layer.Key}-{version}{FileExtension}";

    /// <summary>Writes the features and returns how many were written.</summary>
    public static async Task<int> WriteAsync(IAsyncEnumerable<IFeature> features, string idAttribute, Stream output,
        CancellationToken cancellationToken)
    {
        var count = 0;
        using var line = new MemoryStream();
        await foreach (var feature in features.WithCancellation(cancellationToken))
        {
            line.SetLength(0);
            await using (var writer = new Utf8JsonWriter(line))
            {
                WriteFeature(writer, feature, idAttribute);
            }

            line.Position = 0;
            await line.CopyToAsync(output, cancellationToken);
            await output.WriteAsync(NewLine, cancellationToken);
            count++;
        }

        await output.FlushAsync(cancellationToken);
        return count;
    }

    private static void WriteFeature(Utf8JsonWriter writer, IFeature feature, string idAttribute)
    {
        writer.WriteStartObject();
        writer.WriteString("type", "Feature");

        // The record id doubles as the GeoJSON feature id, which becomes the feature id in the tiles.
        if (feature.Attributes.Exists(idAttribute) && feature.Attributes[idAttribute] is { } id)
        {
            writer.WriteNumber("id", Convert.ToInt64(id));
        }

        writer.WritePropertyName("properties");
        writer.WriteStartObject();
        foreach (var name in feature.Attributes.GetNames())
        {
            writer.WritePropertyName(name);
            JsonSerializer.Serialize(writer, feature.Attributes[name], GeometryOptions);
        }

        writer.WriteEndObject();

        writer.WritePropertyName("geometry");
        JsonSerializer.Serialize(writer, feature.Geometry, GeometryOptions);
        writer.WriteEndObject();
    }

    private static JsonSerializerOptions CreateGeometryOptions()
    {
        // Seven decimal places of a degree is about a centimetre, far finer than a tile can show.
        var options = new JsonSerializerOptions();
        options.Converters.Add(new GeoJsonConverterFactory(new GeometryFactory(new PrecisionModel(1e7), 4326)));
        return options;
    }
}
