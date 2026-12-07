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
