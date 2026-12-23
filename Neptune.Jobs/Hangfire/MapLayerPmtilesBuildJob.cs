using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Neptune.Common;
using Neptune.Common.Services.GDAL;
using Neptune.EFModels.Entities;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Jobs.Hangfire;

/// <summary>
/// NPT-1165: builds the PMTiles file for one map layer from the data as it is now. The job reads the
/// layer's view and stages the features in blob storage; the GDAL API converts the staged file and writes
/// the result. Until the job finishes, the layer keeps being served as tiles built per request, so a
/// failed build leaves a working map.
/// </summary>
public class MapLayerPmtilesBuildJob(
    ILogger<MapLayerPmtilesBuildJob> logger,
    NeptuneDbContext dbContext,
    MapLayerRegistry registry,
    MapLayerReader reader,
    MapLayerVersions versions,
    IMapLayerFileStore fileStore,
    GDALAPIService gdalApiService)
{
    /// <param name="key">The layer to build.</param>
    /// <param name="onlyIfStale">
    /// Do nothing when the file for the layer's current version is already there. Builds queued by a
    /// change to the data pass true, so several changes in a row cost one build and not one each. A build
    /// asked for by hand passes false and always builds, which is what a changed layer definition needs.
    /// </param>
    public async Task RunJob(MapLayerKey key, bool onlyIfStale = false)
    {
        var layer = registry.Get(key);
        if (layer.Serving != ServingMode.Pmtiles)
        {
            logger.LogInformation("MapLayerPmtilesBuild: {MapLayerKey} is not a PMTiles layer; nothing to build.", key);
            return;
        }

        var cancellationToken = CancellationToken.None;
        var connection = dbContext.Database.GetDbConnection();

        // The file is built for the version the data is at when the build starts. If the data changes
        // while the build runs, the file is for an older version and is simply not used.
        var version = await MapLayerVersions.ReadCurrentAsync(connection, key, cancellationToken: cancellationToken);
        if (version == 0)
        {
            version = await MapLayerVersions.BumpAsync(connection, key, cancellationToken: cancellationToken);
        }

        if (onlyIfStale && await MapLayerVersions.ReadPmtilesVersionAsync(connection, key, cancellationToken: cancellationToken) == version)
        {
            var existing = await fileStore.OpenReadAsync(key, version, cancellationToken);
            if (existing != null)
            {
                await existing.Content.DisposeAsync();
                logger.LogInformation("MapLayerPmtilesBuild: {MapLayerKey} version {Version} is already built; nothing to do.", key, version);
                return;
            }
        }

        var stagingName = MapLayerStaging.Name(layer, version);
        var started = DateTime.UtcNow;
        try
        {
            int featureCount;
            using (var stagingFile = DisposableTempFile.MakeDisposableTempFileEndingIn(MapLayerStaging.FileExtension))
            {
                await using (var output = stagingFile.FileInfo.Open(FileMode.Create, FileAccess.Write))
                {
                    featureCount = await MapLayerStaging.WriteAsync(reader.StreamAllAsync(layer, cancellationToken), layer.IDColumn, output, cancellationToken);
                }

                if (featureCount == 0)
                {
                    logger.LogWarning("MapLayerPmtilesBuild: {MapLayerKey} has no features; no file built.", key);
                    return;
                }

                await using var staged = stagingFile.FileInfo.OpenRead();
                logger.LogInformation("MapLayerPmtilesBuild: staging {FeatureCount} features of {MapLayerKey} ({Megabytes:F0} MB)",
                    featureCount, key, staged.Length / 1024d / 1024d);
                await fileStore.WriteStagingAsync(stagingName, staged, cancellationToken);
            }

            var result = await gdalApiService.GeoJsonToPmtiles(new GeoJsonToPmtilesRequestDto
            {
                BlobContainer = MapLayerFiles.ContainerName,
                CanonicalName = stagingName,
                DestinationBlobContainer = MapLayerFiles.ContainerName,
                DestinationCanonicalName = MapLayerFiles.Name(key, version),
                LayerName = layer.SourceLayerName,
                Attributes = layer.TileAttributes.ToList(),
                MinZoom = layer.MinZoom,
                MaxZoom = layer.MaxZoom,
            }, cancellationToken);

            // Only a file that is really there becomes the one the map is pointed at.
            var built = await fileStore.OpenReadAsync(key, version, cancellationToken);
            if (built == null)
            {
                throw new InvalidOperationException($"The GDAL API reported success but {MapLayerFiles.Name(key, version)} is not in storage.");
            }

            await built.Content.DisposeAsync();
            var previousFileVersion = await MapLayerVersions.ReadPmtilesVersionAsync(connection, key, cancellationToken: cancellationToken);
            await MapLayerVersions.RecordPmtilesBuiltAsync(connection, key, version, cancellationToken: cancellationToken);
            versions.Invalidate();

            // Keep the file the map was using until now; drop anything older. A rebuild drops nothing.
            if (MapLayerFiles.KeepFromVersion(previousFileVersion, version) is { } keepFromVersion)
            {
                await fileStore.DeleteOlderThanAsync(key, keepFromVersion, cancellationToken);
            }

            logger.LogInformation("MapLayerPmtilesBuildCompleted: {MapLayerKey} version {Version}, {FeatureCount} features, {Megabytes:F1} MB, {Seconds:F0} s",
                key, version, featureCount, result.SizeInBytes / 1024d / 1024d, (DateTime.UtcNow - started).TotalSeconds);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "MapLayerPmtilesBuildFailed: {MapLayerKey} version {Version}", key, version);
            throw;
        }
        finally
        {
            // Tidying up must not replace the build's own error with its own (a missing container fails both).
            try
            {
                await fileStore.DeleteStagingAsync(stagingName, cancellationToken);
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "MapLayerPmtilesBuild: could not remove the staged file {StagingName}", stagingName);
            }
        }
    }
}
