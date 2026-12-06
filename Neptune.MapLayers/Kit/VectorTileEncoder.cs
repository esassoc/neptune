using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.Geometries.Utilities;
using NetTopologySuite.IO.VectorTiles;
using NetTopologySuite.IO.VectorTiles.Mapbox;
using NetTopologySuite.Operation.Overlay;
using NetTopologySuite.Operation.OverlayNG;
using NetTopologySuite.Simplify;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Turns features in longitude/latitude (SRID 4326) into one Mapbox vector tile. Geometry is clipped to
/// the tile plus a small buffer, so outlines drawn across a tile edge join up without a seam, and
/// simplified to the tile's own resolution.
/// </summary>
public static class VectorTileEncoder
{
    public const uint Extent = 4096;
    public const int MaxZoom = 22;

    /// <summary>The attribute the tile writer uses as the feature id.</summary>
    public const string FeatureIDAttribute = "id";

    // One sixteenth of a tile on every side, the same margin the map renderer assumes by default.
    private const double BufferFraction = 1d / 16d;

    public static bool IsValidTile(int z, int x, int y)
    {
        if (z is < 0 or > MaxZoom)
        {
            return false;
        }

        var tilesPerSide = 1L << z;
        return x >= 0 && y >= 0 && x < tilesPerSide && y < tilesPerSide;
    }

    /// <summary>Longitude/latitude bounds of an XYZ tile.</summary>
    public static Envelope TileEnvelope(int z, int x, int y)
    {
        var tilesPerSide = Math.Pow(2, z);
        var west = x / tilesPerSide * 360d - 180d;
        var east = (x + 1) / tilesPerSide * 360d - 180d;
        var north = TileYToLatitude(y, tilesPerSide);
        var south = TileYToLatitude(y + 1, tilesPerSide);
        return new Envelope(west, east, south, north);
    }

    /// <summary>The tile's bounds grown by the clip buffer, as a polygon in SRID 4326.</summary>
    public static Polygon BufferedTilePolygon(int z, int x, int y)
    {
        var envelope = TileEnvelope(z, x, y);
        envelope.ExpandBy(envelope.Width * BufferFraction, envelope.Height * BufferFraction);
        var polygon = (Polygon)new GeometryFactory(new PrecisionModel(), 4326).ToGeometry(envelope);
        return polygon;
    }

    /// <summary>
    /// The attributes as the tile can hold them. A tile has no decimal type, and the writer leaves a value
    /// it can't place out of the tile without a word, so a decimal column (a loading rate a map colours
    /// by) is written as a double. The caller's table is left as it was.
    /// </summary>
    private static IAttributesTable? ForTile(IAttributesTable? attributes)
    {
        if (attributes == null || !attributes.GetValues().Any(value => value is decimal))
        {
            return attributes;
        }

        var forTile = new AttributesTable();
        foreach (var name in attributes.GetNames())
        {
            var value = attributes[name];
            forTile.Add(name, value is decimal number ? (double)number : value);
        }

        return forTile;
    }

    /// <summary>Encodes the features as a tile with one layer. Returns an empty array when nothing falls in the tile.</summary>
    /// <param name="simplifyToleranceInTileUnits">
    /// How far simplification may move an outline, in tile-grid units (there are 8 to a screen pixel).
    /// The default of half a unit loses nothing visible, which matters for the highest-zoom tiles
    /// because the map keeps magnifying those. Lower-zoom tiles are replaced as the user zooms in, so they
    /// can afford more.
    /// </param>
    /// <param name="mergePointsWithinTileUnits">
    /// When above zero, points with the same attributes that fall in the same square of this many
    /// tile-grid units are written once. Used for the dots that stand in for shapes too small to see.
    /// </param>
    public static byte[] Encode(int z, int x, int y, string layerName, IEnumerable<IFeature> features, double simplifyToleranceInTileUnits = 0.5,
        double mergePointsWithinTileUnits = 0)
    {
        var clip = BufferedTilePolygon(z, x, y);
        var clipEnvelope = clip.EnvelopeInternal;
        var tileEnvelope = TileEnvelope(z, x, y);

        var tolerance = tileEnvelope.Width / Extent * simplifyToleranceInTileUnits;
        var mergeCellWidth = tileEnvelope.Width / Extent * mergePointsWithinTileUnits;
        var mergeCellHeight = tileEnvelope.Height / Extent * mergePointsWithinTileUnits;
        var pointsSeen = mergePointsWithinTileUnits > 0 ? new HashSet<string>() : null;

        var layer = new Layer { Name = layerName };
        foreach (var feature in features)
        {
            var geometry = feature.Geometry;
            if (geometry == null || geometry.IsEmpty)
            {
                continue;
            }

            geometry = SingleKind(geometry);
            if (geometry is Point point)
            {
                if (!clipEnvelope.Contains(point.Coordinate))
                {
                    continue;
                }

                if (pointsSeen != null)
                {
                    var column = Math.Floor((point.X - clipEnvelope.MinX) / mergeCellWidth);
                    var row = Math.Floor((point.Y - clipEnvelope.MinY) / mergeCellHeight);
                    if (!pointsSeen.Add($"{column}:{row}:{string.Join("|", feature.Attributes.GetValues())}"))
                    {
                        continue;
                    }
                }

                layer.Features.Add(new Feature(geometry, ForTile(feature.Attributes)));
                continue;
            }

            // Simplify before clipping: clipping costs grow with the number of corners, and a zoomed-out
            // shape has far more corners than it has pixels.
            if (geometry.Dimension != Dimension.Point)
            {
                geometry = Simplify(geometry, tolerance);
                if (geometry.IsEmpty)
                {
                    continue;
                }
            }

            if (!clipEnvelope.Contains(geometry.EnvelopeInternal))
            {
                geometry = SafeIntersection(geometry, clip);
                if (geometry == null || geometry.IsEmpty)
                {
                    continue;
                }

                // Clipping a shape that only touches the tile's edge can leave a polygon with a stray line.
                geometry = SingleKind(geometry);
            }

            layer.Features.Add(new Feature(geometry, ForTile(feature.Attributes)));
        }

        if (layer.Features.Count == 0)
        {
            return [];
        }

        var tile = new VectorTile { TileId = new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, z).Id };
        tile.Layers.Add(layer);
        using var stream = new MemoryStream();
        tile.Write(stream, minLinealExtent: 1, minPolygonalExtent: 2, extent: Extent, idAttributeName: FeatureIDAttribute);
        return stream.ToArray();
    }

    /// <summary>
    /// A tile feature is points, lines or polygons, never a mix, and the tile writer writes nothing for a
    /// mixed collection. A repaired shape can be one (SQL Server's MakeValid turns a polygon with a spike
    /// into a polygon plus a line), so a mixed collection is reduced to its parts of the highest dimension:
    /// the polygons if it has any, else the lines, else the points.
    /// </summary>
    public static Geometry SingleKind(Geometry geometry)
    {
        if (geometry.GetType() != typeof(GeometryCollection))
        {
            return geometry;
        }

        var polygons = PolygonExtracter.GetPolygons(geometry);
        if (polygons.Count > 0)
        {
            return geometry.Factory.CreateMultiPolygon(polygons.Cast<Polygon>().ToArray());
        }

        var lines = LineStringExtracter.GetLines(geometry);
        if (lines.Count > 0)
        {
            return geometry.Factory.CreateMultiLineString(lines.Cast<LineString>().ToArray());
        }

        return geometry.Factory.CreateMultiPoint(PointExtracter.GetPoints(geometry).Cast<Point>().ToArray());
    }

    private static double TileYToLatitude(double y, double tilesPerSide)
    {
        var n = Math.PI - 2d * Math.PI * y / tilesPerSide;
        return 180d / Math.PI * Math.Atan(Math.Sinh(n));
    }

    // Plain Douglas-Peucker, without the pass that repairs the result's topology. That pass costs more than
    // everything else in a tile put together, and a tile is a picture of the shape, not the shape of
    // record: a sliver that crosses itself by a fraction of a pixel draws the same.
    private static Geometry Simplify(Geometry geometry, double tolerance)
    {
        var simplifier = new DouglasPeuckerSimplifier(geometry) { DistanceTolerance = tolerance, EnsureValidTopology = false };
        return simplifier.GetResultGeometry();
    }

    private static Geometry? SafeIntersection(Geometry geometry, Geometry clip)
    {
        try
        {
            // The robust overlay snaps its way past the small self-crossings simplification can leave.
            return OverlayNGRobust.Overlay(geometry, clip, SpatialFunction.Intersection);
        }
        catch (TopologyException)
        {
            // A zero-width buffer repairs most self-touching input well enough to clip it.
            try
            {
                return OverlayNGRobust.Overlay(geometry.Buffer(0), clip, SpatialFunction.Intersection);
            }
            catch (TopologyException)
            {
                return null;
            }
        }
    }
}
