using NetTopologySuite.Geometries;
using NetTopologySuite.IO;

namespace Neptune.MapLayers.Kit;

public static class MapLayerGeometry
{
    /// <summary>
    /// Parses well-known binary into a geometry in SRID 4326. Returns false, with the reason, for bytes that
    /// can't be read or that hold an empty shape, so the caller can skip that one row. The geometry
    /// library is stricter than SQL Server about a few malformed shapes.
    /// </summary>
    public static bool TryRead(WKBReader reader, byte[]? wellKnownBinary, out Geometry geometry, out Exception? failure)
    {
        geometry = null!;
        failure = null;
        if (wellKnownBinary == null || wellKnownBinary.Length == 0)
        {
            return false;
        }

        try
        {
            var parsed = reader.Read(wellKnownBinary);
            if (parsed == null || parsed.IsEmpty)
            {
                return false;
            }

            parsed.SRID = 4326;
            geometry = parsed;
            return true;
        }
        catch (Exception exception) when (exception is ArgumentException or ParseException or InvalidOperationException or EndOfStreamException)
        {
            failure = exception;
            return false;
        }
    }
}
