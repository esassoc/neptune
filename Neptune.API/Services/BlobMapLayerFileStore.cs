using System;
using System.Globalization;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Azure;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.API.Services;

/// <summary>
/// Keeps built PMTiles files in the private <c>map-tiles</c> blob container. The container is not created
/// here or by Terraform: it is made by hand in each environment's storage account before the first build.
/// Until it exists a build fails, and the layers are served as tiles read from the database.
/// </summary>
public sealed class BlobMapLayerFileStore(string connectionString) : IMapLayerFileStore
{
    private const int RangeReadAheadBytes = 256 * 1024;

    private readonly BlobContainerClient _container = new(connectionString, MapLayerFiles.ContainerName);

    public async Task<MapLayerFile> OpenReadAsync(MapLayerKey key, long version, CancellationToken cancellationToken)
    {
        var blob = _container.GetBlobClient(MapLayerFiles.Name(key, version));
        try
        {
            // A seekable stream that fetches from blob storage on demand, so a byte-range request reads about
            // that range. The read-ahead is set well under the client library's 4 MB default: a PMTiles
            // reader asks for tens of kilobytes at a time, and with the default every one of those requests
            // pulled 4 MB out of storage (measured at 0.4-0.5 s each from a developer machine).
            var stream = await blob.OpenReadAsync(new BlobOpenReadOptions(allowModifications: false) { BufferSize = RangeReadAheadBytes }, cancellationToken);
            return new MapLayerFile(stream, null);
        }
        catch (RequestFailedException exception) when (exception.Status == 404)
        {
            return null;
        }
    }

    public async Task WriteAsync(MapLayerKey key, long version, Stream content, CancellationToken cancellationToken)
    {
        var blob = _container.GetBlobClient(MapLayerFiles.Name(key, version));
        await blob.UploadAsync(content, new BlobUploadOptions
        {
            HttpHeaders = new BlobHttpHeaders { ContentType = MapLayerFiles.ContentType },
        }, cancellationToken);
    }

    public async Task WriteStagingAsync(string name, Stream content, CancellationToken cancellationToken)
    {
        await _container.GetBlobClient(name).UploadAsync(content, overwrite: true, cancellationToken);
    }

    public async Task DeleteStagingAsync(string name, CancellationToken cancellationToken)
    {
        await _container.DeleteBlobIfExistsAsync(name, cancellationToken: cancellationToken);
    }

    public async Task DeleteOlderThanAsync(MapLayerKey key, long keepFromVersion, CancellationToken cancellationToken)
    {
        await foreach (var item in _container.GetBlobsAsync(BlobTraits.None, BlobStates.None, $"{key}/", cancellationToken))
        {
            var fileName = Path.GetFileNameWithoutExtension(item.Name);
            if (long.TryParse(fileName, NumberStyles.None, CultureInfo.InvariantCulture, out var version) && version < keepFromVersion)
            {
                await _container.DeleteBlobIfExistsAsync(item.Name, cancellationToken: cancellationToken);
            }
        }
    }
}
