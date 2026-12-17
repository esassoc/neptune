using System.Globalization;
using System.Text.RegularExpressions;
using NetTopologySuite.Geometries;

namespace Neptune.MapLayers.Ogc;

/// <summary>
/// Reads the query parameters of the OGC endpoints. Each is parsed to its type and nothing else is
/// accepted: a parameter the endpoint does not define is an error, as the standard requires.
/// </summary>
public static class OgcQuery
{
    private static readonly GeometryFactory Factory = new(new PrecisionModel(), 4326);

    /// <summary>The first parameter in the request that the endpoint does not define, or null.</summary>
    public static string? FirstUnknown(IEnumerable<string> requested, IReadOnlyCollection<string> defined) =>
        requested.FirstOrDefault(x => !defined.Contains(x, StringComparer.Ordinal));

    /// <summary>
    /// <c>f</c> picks a format, and JSON is the only one there is. Absent is fine; "json" and "geojson"
    /// are fine; anything else is not.
    /// </summary>
    public static bool IsSupportedFormat(string? f) =>
        string.IsNullOrEmpty(f) || string.Equals(f, "json", StringComparison.OrdinalIgnoreCase) || string.Equals(f, "geojson", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// A bounding box in longitude and latitude (CRS84): four numbers, west, south, east, north, or six
    /// with heights, which are ignored. A box whose west is greater than its east crosses the
    /// antimeridian and becomes two boxes. Absent gives no area and no error.
    /// </summary>
    public static bool TryParseBbox(string? bbox, out Geometry? area, out string? error)
    {
        area = null;
        error = null;
        if (bbox == null)
        {
            return true;
        }

        error = "bbox must be four numbers, west,south,east,north, in degrees of longitude and latitude (or six, with heights).";
        var parts = bbox.Split(',');
        if (parts.Length != 4 && parts.Length != 6)
        {
            return false;
        }

        var numbers = new double[parts.Length];
        for (var i = 0; i < parts.Length; i++)
        {
            if (!double.TryParse(parts[i].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out numbers[i]) || !double.IsFinite(numbers[i]))
            {
                return false;
            }
        }

        var (west, south, east, north) = parts.Length == 4
            ? (numbers[0], numbers[1], numbers[2], numbers[3])
            : (numbers[0], numbers[1], numbers[3], numbers[4]);
        if (west < -180 || west > 180 || east < -180 || east > 180 || south < -90 || north > 90 || south > north)
        {
            return false;
        }

        error = null;
        area = west <= east
            ? Box(west, south, east, north)
            : Factory.CreateMultiPolygon([Box(west, south, 180, north), Box(-180, south, east, north)]);
        return true;
    }

    /// <summary>
    /// A bounding box in a projected system (<c>bbox-crs</c>): four numbers, min easting, min northing, max
    /// easting, max northing, or six with heights, which are ignored. The box is turned into longitude and
    /// latitude with its edges followed, not only its corners, since a straight edge in one system is a
    /// curve in the other.
    /// </summary>
    public static bool TryParseProjectedBbox(string? bbox, Func<Geometry, Geometry> toCrs84, out Geometry? area, out string? error)
    {
        area = null;
        error = null;
        if (bbox == null)
        {
            return true;
        }

        error = "bbox must be four numbers, min x,min y,max x,max y, in the units of bbox-crs (or six, with heights).";
        var parts = bbox.Split(',');
        if (parts.Length != 4 && parts.Length != 6)
        {
            return false;
        }

        var numbers = new double[parts.Length];
        for (var i = 0; i < parts.Length; i++)
        {
            if (!double.TryParse(parts[i].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out numbers[i]) || !double.IsFinite(numbers[i]))
            {
                return false;
            }
        }

        var (minX, minY, maxX, maxY) = parts.Length == 4
            ? (numbers[0], numbers[1], numbers[2], numbers[3])
            : (numbers[0], numbers[1], numbers[3], numbers[4]);
        if (minX > maxX || minY > maxY)
        {
            return false;
        }

        const int pointsPerEdge = 16;
        var ring = new List<Coordinate>(4 * pointsPerEdge + 1);
        for (var i = 0; i < pointsPerEdge; i++)
        {
            ring.Add(new Coordinate(minX + (maxX - minX) * i / pointsPerEdge, minY));
        }

        for (var i = 0; i < pointsPerEdge; i++)
        {
            ring.Add(new Coordinate(maxX, minY + (maxY - minY) * i / pointsPerEdge));
        }

        for (var i = 0; i < pointsPerEdge; i++)
        {
            ring.Add(new Coordinate(maxX - (maxX - minX) * i / pointsPerEdge, maxY));
        }

        for (var i = 0; i < pointsPerEdge; i++)
        {
            ring.Add(new Coordinate(minX, maxY - (maxY - minY) * i / pointsPerEdge));
        }

        ring.Add(ring[0].Copy());
        Geometry converted;
        try
        {
            converted = toCrs84(Factory.CreatePolygon(ring.ToArray()));
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException or ArithmeticException)
        {
            error = "bbox is outside the area bbox-crs covers.";
            return false;
        }

        var envelope = converted.EnvelopeInternal;
        if (converted.Coordinates.Any(c => !double.IsFinite(c.X) || !double.IsFinite(c.Y)) || envelope.MinX < -180 || envelope.MaxX > 180 || envelope.MinY < -90 ||
            envelope.MaxY > 90)
        {
            error = "bbox is outside the area bbox-crs covers.";
            return false;
        }

        // A box with no width or no height is given a sliver, as a box in degrees is. It is judged in its own
        // units too: a line in feet comes back slanted, with an envelope of some width and height, but the
        // ring traced along it is no polygon the database will take.
        if (maxX - minX <= 0 || maxY - minY <= 0 || envelope.Width < Sliver || envelope.Height < Sliver)
        {
            area = Box(envelope.MinX, envelope.MinY, envelope.MaxX, envelope.MaxY);
            error = null;
            return true;
        }

        converted.SRID = 4326;
        area = converted;
        error = null;
        return true;
    }

    /// <summary>
    /// <c>crs</c> or <c>bbox-crs</c>: absent means longitude and latitude (CRS84). Otherwise the URI of CRS84 or
    /// of one of <paramref name="additional"/>, or its safe CURIE (<c>[EPSG:2230]</c>, <c>[OGC:CRS84]</c>).
    /// Gives null for CRS84.
    /// </summary>
    public static bool TryParseCrs(string? value, string parameter, IEnumerable<OgcCrs> additional, out OgcCrs? crs, out string? error)
    {
        crs = null;
        error = null;
        if (value == null)
        {
            return true;
        }

        var uri = value.Trim();
        var curie = SafeCurie.Match(uri);
        if (curie.Success)
        {
            uri = string.Equals(curie.Groups["authority"].Value, "OGC", StringComparison.OrdinalIgnoreCase)
                ? $"http://www.opengis.net/def/crs/OGC/1.3/{curie.Groups["code"].Value}"
                : $"http://www.opengis.net/def/crs/{curie.Groups["authority"].Value.ToUpperInvariant()}/0/{curie.Groups["code"].Value}";
        }

        if (string.Equals(uri, OgcFeaturesEndpoints.Crs84, StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        crs = additional.FirstOrDefault(x => string.Equals(x.Uri, uri, StringComparison.OrdinalIgnoreCase));
        if (crs != null)
        {
            return true;
        }

        var offered = new[] { OgcFeaturesEndpoints.Crs84 }.Concat(additional.Select(x => x.Uri));
        error = $"{parameter} must be one of the collection's coordinate reference systems: {string.Join(", ", offered)}.";
        return false;
    }

    private static readonly Regex SafeCurie = new(@"^\[(?<authority>[A-Za-z]+):(?<code>[A-Za-z0-9]+)\]$", RegexOptions.Compiled);

    /// <summary>
    /// <c>limit</c>: a whole number, one or more. A number above <paramref name="maximum"/> is not an
    /// error; the page holds the maximum. Absent gives <paramref name="defaultLimit"/>.
    /// </summary>
    public static bool TryParseLimit(string? limit, int defaultLimit, int maximum, out int value, out string? error)
    {
        error = null;
        value = Math.Clamp(defaultLimit, 1, maximum);
        if (limit == null)
        {
            return true;
        }

        if (!long.TryParse(limit, NumberStyles.None, CultureInfo.InvariantCulture, out var asked) || asked < 1)
        {
            error = "limit must be a whole number, 1 or more.";
            return false;
        }

        value = (int)Math.Min(asked, maximum);
        return true;
    }

    /// <summary>The id a page starts after: a whole number.</summary>
    public static bool TryParseAfter(string? after, out int? value, out string? error)
    {
        error = null;
        value = null;
        if (after == null)
        {
            return true;
        }

        if (!int.TryParse(after, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var id))
        {
            error = "after must be the whole number given in a page's \"next\" link.";
            return false;
        }

        value = id;
        return true;
    }

    /// <summary>
    /// <c>datetime</c>: an instant, or an interval written start/end where either end may be open
    /// (".." or nothing) and a closed one does not end before it starts. The layers carry no dates, so a
    /// well-formed value selects every feature; a malformed one is still an error.
    /// </summary>
    public static bool IsValidDatetime(string? datetime)
    {
        if (datetime == null)
        {
            return true;
        }

        var ends = datetime.Split('/');
        switch (ends.Length)
        {
            case 1:
                return TryParseInstant(ends[0], out _);
            case 2:
                var startOpen = ends[0] is "" or "..";
                var endOpen = ends[1] is "" or "..";
                if (startOpen && endOpen)
                {
                    return false;
                }

                var start = default(DateTimeOffset);
                var end = default(DateTimeOffset);
                if ((!startOpen && !TryParseInstant(ends[0], out start)) || (!endOpen && !TryParseInstant(ends[1], out end)))
                {
                    return false;
                }

                return startOpen || endOpen || start <= end;
            default:
                return false;
        }
    }

    // A date and time with its offset, as RFC 3339 writes a date-time, which is what the standard defines
    // the parameter with. A date on its own is not one.
    private static bool TryParseInstant(string value, out DateTimeOffset instant)
    {
        instant = default;
        var match = Instant.Match(value);
        if (!match.Success)
        {
            return false;
        }

        // RFC 3339 allows any number of digits in a fraction of a second; .NET reads seven.
        var fraction = match.Groups["fraction"].Value;
        if (fraction.Length > 8)
        {
            fraction = fraction[..8];
        }

        var normalized = $"{match.Groups["date"].Value}T{match.Groups["time"].Value}{fraction}{match.Groups["offset"].Value.ToUpperInvariant()}";
        return DateTimeOffset.TryParse(normalized, CultureInfo.InvariantCulture, DateTimeStyles.None, out instant);
    }

    private static readonly Regex Instant = new(
        @"^(?<date>\d{4}-\d{2}-\d{2})[Tt](?<time>\d{2}:\d{2}:\d{2})(?<fraction>\.\d+)?(?<offset>[Zz]|[+-]\d{2}:\d{2})$", RegexOptions.Compiled);

    // A box with no width or no height (a point or a line) is given a sliver of each: the database
    // can't test what meets a polygon that encloses nothing.
    private const double Sliver = 1e-9;

    private static Polygon Box(double west, double south, double east, double north)
    {
        if (east - west < Sliver)
        {
            east = west + Sliver;
        }

        if (north - south < Sliver)
        {
            north = south + Sliver;
        }

        return Factory.CreatePolygon([
            new Coordinate(west, south), new Coordinate(east, south), new Coordinate(east, north), new Coordinate(west, north), new Coordinate(west, south),
        ]);
    }
}
