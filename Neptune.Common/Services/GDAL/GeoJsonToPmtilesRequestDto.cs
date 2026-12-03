namespace Neptune.Common.Services.GDAL;

/// <summary>
/// Asks the GDAL API to turn a staged GeoJSON blob into a PMTiles blob. Both ends are pointers into blob
/// storage, so the GDAL API never needs a database connection.
/// </summary>
public class GeoJsonToPmtilesRequestDto
{
    /// <summary>Container holding the source file.</summary>
    public string BlobContainer { get; set; } = "";

    /// <summary>Source blob: GeoJSON, or newline-delimited GeoJSON when the name ends in <c>.geojsonl</c>.</summary>
    public string CanonicalName { get; set; } = "";

    /// <summary>Container to write the PMTiles file to.</summary>
    public string DestinationBlobContainer { get; set; } = "";

    /// <summary>Name of the PMTiles blob to write.</summary>
    public string DestinationCanonicalName { get; set; } = "";

    /// <summary>Name of the layer inside the tiles.</summary>
    public string LayerName { get; set; } = "";

    /// <summary>Properties to keep in the tiles.</summary>
    public List<string> Attributes { get; set; } = [];

    public int MinZoom { get; set; }

    public int MaxZoom { get; set; }
}

public class GeoJsonToPmtilesResultDto
{
    public long SizeInBytes { get; set; }
}
