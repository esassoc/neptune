using NetTopologySuite.Geometries;
using ProjNet.CoordinateSystems;
using ProjNet.CoordinateSystems.Transformations;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// A coordinate reference system the OGC endpoints give features in, and take boxes in, besides longitude
/// and latitude (OGC API – Features Part 2). Coordinates are written in the system's own axis order, which
/// for the projected systems this is meant for is easting, northing.
/// </summary>
public sealed class OgcCrs
{
    private readonly CoordinateSystem _system;

    /// <param name="uri">The system's URI, as requests name it in <c>crs</c> and <c>bbox-crs</c>.</param>
    /// <param name="wkt">The system's definition as well-known text, which ProjNet reads.</param>
    public OgcCrs(string uri, string wkt)
    {
        Uri = uri;
        _system = new CoordinateSystemFactory().CreateFromWkt(wkt);
    }

    /// <summary>The system's URI.</summary>
    public string Uri { get; }

    /// <summary>A system from the EPSG register: its URI is <c>http://www.opengis.net/def/crs/EPSG/0/{code}</c>.</summary>
    public static OgcCrs Epsg(int code, string wkt) => new($"http://www.opengis.net/def/crs/EPSG/0/{code}", wkt);

    /// <summary>
    /// Converts geometries from longitude and latitude into this system. Make one for each request: a
    /// converter is not meant to be shared between threads.
    /// </summary>
    public Func<Geometry, Geometry> FromCrs84() => Converter(GeographicCoordinateSystem.WGS84, _system);

    /// <summary>Converts geometries from this system into longitude and latitude. One per request, as <see cref="FromCrs84"/>.</summary>
    public Func<Geometry, Geometry> ToCrs84() => Converter(_system, GeographicCoordinateSystem.WGS84);

    private static Func<Geometry, Geometry> Converter(CoordinateSystem from, CoordinateSystem to)
    {
        var filter = new TransformFilter(new CoordinateTransformationFactory().CreateFromCoordinateSystems(from, to).MathTransform);
        return geometry =>
        {
            var copy = geometry.Copy();
            copy.Apply(filter);
            return copy;
        };
    }

    private sealed class TransformFilter(MathTransform transform) : ICoordinateSequenceFilter
    {
        public bool Done => false;

        public bool GeometryChanged => true;

        public void Filter(CoordinateSequence sequence, int i)
        {
            var x = sequence.GetX(i);
            var y = sequence.GetY(i);
            transform.Transform(ref x, ref y);
            sequence.SetX(i, x);
            sequence.SetY(i, y);
        }
    }
}
