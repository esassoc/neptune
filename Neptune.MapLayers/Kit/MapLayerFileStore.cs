using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>A built PMTiles file opened for reading. The stream must be seekable so byte ranges can be served.</summary>
public sealed record MapLayerFile(Stream Content, DateTimeOffset? LastModified);

/// <summary>
/// Where built PMTiles files live. The host application supplies the implementation (blob storage when
/// deployed, a folder on a developer machine).
/// </summary>
public interface IMapLayerFileStore
{
    /// <summary>Opens the file built for a version of a layer, or returns null when there is none.</summary>
    Task<MapLayerFile?> OpenReadAsync(MapLayerKey key, long version, CancellationToken cancellationToken);

    /// <summary>Stores the file built for a version of a layer, replacing any file already there.</summary>
    Task WriteAsync(MapLayerKey key, long version, Stream content, CancellationToken cancellationToken);

    /// <summary>Deletes a layer's files for versions older than <paramref name="keepFromVersion"/>.</summary>
    Task DeleteOlderThanAsync(MapLayerKey key, long keepFromVersion, CancellationToken cancellationToken);

    /// <summary>Stores a build's input file under a name from <see cref="MapLayerStaging.Name"/>.</summary>
    Task WriteStagingAsync(string name, Stream content, CancellationToken cancellationToken);

    /// <summary>Removes a build's input file. Does nothing if it is already gone.</summary>
    Task DeleteStagingAsync(string name, CancellationToken cancellationToken);
}

public static class MapLayerFiles
{
    public const string ContainerName = "map-tiles";
    public const string ContentType = "application/vnd.pmtiles";

    /// <summary>The file's name within the store: one folder per layer, one file per version.</summary>
    public static string Name(MapLayerKey key, long version) => $"{key}/{version}.pmtiles";

    /// <summary>
    /// After a build: the oldest version whose file is kept, or null to delete nothing. The file kept is
    /// the one the map was using until now, because maps opened before the build are still reading it.
    /// Versions are not consecutive (a failed build leaves a gap), so it is the version recorded, not the
    /// one numbered just below the new one. A build of the version already recorded (a rebuild) replaced
    /// no file, so the older file kept last time is still the one such maps are reading: nothing is deleted.
    /// </summary>
    public static long? KeepFromVersion(long? previousFileVersion, long builtVersion)
    {
        if (previousFileVersion is not > 0)
        {
            return builtVersion;
        }

        return previousFileVersion < builtVersion ? previousFileVersion : null;
    }
}

/// <summary>Keeps PMTiles files in a local folder. For development and tests.</summary>
public sealed class FolderMapLayerFileStore(string rootFolder) : IMapLayerFileStore
{
    public Task<MapLayerFile?> OpenReadAsync(MapLayerKey key, long version, CancellationToken cancellationToken)
    {
        var path = PathFor(key, version);
        if (!File.Exists(path))
        {
            return Task.FromResult<MapLayerFile?>(null);
        }

        Stream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 64 * 1024, useAsync: true);
        return Task.FromResult<MapLayerFile?>(new MapLayerFile(stream, File.GetLastWriteTimeUtc(path)));
    }

    public Task WriteAsync(MapLayerKey key, long version, Stream content, CancellationToken cancellationToken) =>
        WriteFileAsync(PathFor(key, version), content, cancellationToken);

    public Task WriteStagingAsync(string name, Stream content, CancellationToken cancellationToken) =>
        WriteFileAsync(Path.Combine(rootFolder, name), content, cancellationToken);

    public Task DeleteStagingAsync(string name, CancellationToken cancellationToken)
    {
        File.Delete(Path.Combine(rootFolder, name));
        return Task.CompletedTask;
    }

    /// <summary>Where a staged or built file is on disk, for a build that runs on the same machine.</summary>
    public string LocalPath(string name) => Path.Combine(rootFolder, name);

    private static async Task WriteFileAsync(string path, Stream content, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);

        // Written beside the target and moved into place, so a reader never opens a half-written file.
        var temporaryPath = path + ".writing";
        await using (var target = new FileStream(temporaryPath, FileMode.Create, FileAccess.Write, FileShare.None, 64 * 1024, useAsync: true))
        {
            await content.CopyToAsync(target, cancellationToken);
        }

        File.Move(temporaryPath, path, overwrite: true);
    }

    public Task DeleteOlderThanAsync(MapLayerKey key, long keepFromVersion, CancellationToken cancellationToken)
    {
        var folder = Path.Combine(rootFolder, key.ToString());
        if (Directory.Exists(folder))
        {
            foreach (var file in Directory.EnumerateFiles(folder, "*.pmtiles"))
            {
                if (long.TryParse(Path.GetFileNameWithoutExtension(file), out var version) && version < keepFromVersion)
                {
                    File.Delete(file);
                }
            }
        }

        return Task.CompletedTask;
    }

    private string PathFor(MapLayerKey key, long version) =>
        Path.Combine(rootFolder, key.ToString(), $"{version}.pmtiles");
}
