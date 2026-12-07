using System.IO.Compression;

namespace Neptune.Common.GeoSpatial.Gdal;

/// <summary>
/// Zips a File Geodatabase folder under the name its download should carry. The name of the folder inside
/// the zip is the name people see once they unzip it, so the folder is renamed beside itself before it is
/// zipped. That makes the folder's parent part of the contract: it has to belong to one request, or two
/// requests asking for the same name at the same time rename onto each other and one of them fails.
/// </summary>
public static class FileGdbZip
{
    /// <summary>
    /// Renames <paramref name="gdbFolder"/> to <c>&lt;desiredName&gt;.gdb</c> inside its own parent, zips it
    /// to <paramref name="zipDestinationPath"/> with that folder as the zip's one top-level entry, and
    /// deletes the folder. Give every call a parent folder of its own.
    /// </summary>
    public static void ZipAs(DirectoryInfo gdbFolder, string desiredName, string zipDestinationPath)
    {
        var namedGdbPath = Path.Combine(gdbFolder.Parent!.FullName, $"{desiredName}.gdb");
        if (gdbFolder.FullName != namedGdbPath)
        {
            gdbFolder.MoveTo(namedGdbPath);
        }

        ZipFile.CreateFromDirectory(namedGdbPath, zipDestinationPath, CompressionLevel.Optimal, true);
        Directory.Delete(namedGdbPath, true);
    }
}
