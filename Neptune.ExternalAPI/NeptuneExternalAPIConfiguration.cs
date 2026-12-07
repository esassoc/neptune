namespace Neptune.ExternalAPI;

public class NeptuneExternalAPIConfiguration
{
    public string DatabaseConnectionString { get; set; }
    public string AzureBlobStorageConnectionString { get; set; }

    /// <summary>
    /// NPT-1165: the connection the OGC API – Features endpoints read map layers with. It names a
    /// principal that can read the map-layer views and nothing more. Empty in local development, where
    /// the endpoints share <see cref="DatabaseConnectionString"/>. Anywhere else it is required, or those
    /// endpoints fail until it is set; the rest of the API is unaffected.
    /// </summary>
    public string MapLayerConnectionString { get; set; }

    /// <summary>
    /// NPT-1165: requests a minute one address may make to the OGC API – Features endpoints before it is
    /// answered 429. Zero turns the limit off.
    /// </summary>
    public int OgcRequestsPerMinutePerAddress { get; set; } = 600;
}
