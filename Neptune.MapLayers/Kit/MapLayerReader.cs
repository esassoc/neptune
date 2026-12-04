using System.Globalization;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;

namespace Neptune.MapLayers.Kit;

/// <summary>Features read for one request, and whether the feature cap cut the result short.</summary>
public sealed record MapLayerReadResult(List<IFeature> Features, bool Truncated, int SkippedRows);

/// <summary>
/// Reads a layer's features from its view. Every statement is built from the registry's own names and
/// bound parameters; nothing from a request is written into the SQL text.
/// </summary>
public sealed class MapLayerReader(IOptions<MapLayerOptions> options, ILogger<MapLayerReader> logger)
{
    private const string GeometryAlias = "GeometryWkb";

    /// <summary>Features whose geometry meets the tile (grown by the clip buffer), with the layer's tile attributes.</summary>
    public Task<MapLayerReadResult> ReadTileAsync(MapLayer layer, int z, int x, int y, IReadOnlyList<BoundFilter> filters,
        CancellationToken cancellationToken)
    {
        var tile = VectorTileEncoder.BufferedTilePolygon(z, x, y);
        var spatial = new BoundFilter(
            $"{MapLayer.Quote(layer.GeometryColumn)}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1",
            [new SqlParameter("@area", tile.AsText())]);
        var overview = layer.UsesOverviewAt(z)
            ? new OverviewRead(layer.Overview!, MinimumAreaInSquareDegrees(z, y, layer.Overview!.MinFeatureSizePixels))
            : null;
        return ReadAsync(layer, layer.TileAttributes, [spatial, .. filters], options.Value.MaxFeaturesPerTile, forTile: true, cancellationToken, overview);
    }

    // A tile read in which shapes under a minimum area come back as one point each.
    private sealed record OverviewRead(MapLayerOverview Overview, double MinimumArea);

    /// <summary>
    /// The area, in square degrees, of a square <paramref name="pixels"/> screen pixels on a side at a
    /// tile's zoom and latitude. A tile is drawn 512 pixels wide; a degree of longitude is shorter on the
    /// ground than a degree of latitude by the cosine of the latitude, so a ground-square pixel is that
    /// much shorter in latitude degrees.
    /// </summary>
    public static double MinimumAreaInSquareDegrees(int z, int y, double pixels)
    {
        var tile = VectorTileEncoder.TileEnvelope(z, 0, y);
        var pixelInLongitudeDegrees = 360d / Math.Pow(2, z) / 512d;
        var side = pixels * pixelInLongitudeDegrees;
        return side * side * Math.Cos(tile.Centre.Y * Math.PI / 180d);
    }

    /// <summary>Whole features by id.</summary>
    public Task<MapLayerReadResult> ReadByIDsAsync(MapLayer layer, IReadOnlyCollection<int> ids, CancellationToken cancellationToken)
    {
        var byID = MapLayerFilterBinder.InList(layer.IDColumn, ids, "@ids");
        return ReadAsync(layer, layer.FeatureAttributes, [byID], options.Value.MaxFeaturesPerResponse, forTile: false, cancellationToken);
    }

    /// <summary>Whole features under a point.</summary>
    public Task<MapLayerReadResult> ReadAtAsync(MapLayer layer, double longitude, double latitude, IReadOnlyList<BoundFilter> filters,
        CancellationToken cancellationToken)
    {
        var point = string.Create(CultureInfo.InvariantCulture, $"POINT ({longitude} {latitude})");
        var spatial = new BoundFilter(
            $"{MapLayer.Quote(layer.GeometryColumn)}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1",
            [new SqlParameter("@area", point)]);
        return ReadAsync(layer, layer.FeatureAttributes, [spatial, .. filters], options.Value.MaxFeaturesPerResponse, forTile: false, cancellationToken);
    }

    /// <summary>Whole features meeting a box.</summary>
    public Task<MapLayerReadResult> ReadInBoxAsync(MapLayer layer, Envelope box, IReadOnlyList<BoundFilter> filters,
        CancellationToken cancellationToken)
    {
        var polygon = new GeometryFactory(new PrecisionModel(), 4326).ToGeometry(box);
        var spatial = new BoundFilter(
            $"{MapLayer.Quote(layer.GeometryColumn)}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1",
            [new SqlParameter("@area", polygon.AsText())]);
        return ReadAsync(layer, layer.FeatureAttributes, [spatial, .. filters], options.Value.MaxFeaturesPerResponse, forTile: false, cancellationToken);
    }

    /// <summary>
    /// Streams every feature of a layer with its tile attributes, for building a PMTiles file. Rows with
    /// unreadable geometry are skipped and counted.
    /// </summary>
    public async IAsyncEnumerable<IFeature> StreamAllAsync(MapLayer layer,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var columns = Columns(layer, layer.TileAttributes);
        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = BuildSelect(layer, columns, [], top: null);
        command.CommandTimeout = 0;
        await using var reader = await command.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess, cancellationToken);
        var wkbReader = new WKBReader();
        while (await reader.ReadAsync(cancellationToken))
        {
            var feature = ToFeature(layer, columns, reader, wkbReader, forTile: false);
            if (feature != null)
            {
                // The file is tiles too, so a mixed collection is reduced the way the tile encoder does it.
                feature.Geometry = VectorTileEncoder.SingleKind(feature.Geometry);
                yield return feature;
            }
        }
    }

    private async Task<MapLayerReadResult> ReadAsync(MapLayer layer, IReadOnlyList<string> attributes, IReadOnlyList<BoundFilter> filters,
        int cap, bool forTile, CancellationToken cancellationToken, OverviewRead? overview = null)
    {
        var columns = Columns(layer, attributes);
        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
        await using var command = connection.CreateCommand();

        // With an overview, this statement reads only the shapes large enough to draw; the small ones are
        // read as bare positions by a second statement below. Deciding per row inside one statement (a
        // CASE over the geometry) was measured at over a hundred times slower in SQL Server.
        var geometryColumn = MapLayer.Quote(layer.GeometryColumn);
        IReadOnlyList<BoundFilter> shapeFilters = overview == null
            ? filters
            : [.. filters, new BoundFilter($"{geometryColumn}.STArea() >= @minArea", [new SqlParameter("@minArea", overview.MinimumArea)])];

        // One more than the cap, so a full result can be told apart from a truncated one.
        command.CommandText = BuildSelect(layer, columns, shapeFilters, top: cap + 1);
        command.CommandTimeout = options.Value.CommandTimeoutSeconds;
        filters = shapeFilters;

        foreach (var parameter in filters.SelectMany(x => x.Parameters))
        {
            command.Parameters.Add(parameter);
        }

        var features = new List<IFeature>();
        var skipped = 0;
        var truncated = false;
        var wkbReader = new WKBReader();
        await using var reader = await command.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess, cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            if (features.Count >= cap)
            {
                truncated = true;
                break;
            }

            var feature = ToFeature(layer, columns, reader, wkbReader, forTile);
            if (feature == null)
            {
                skipped++;
                continue;
            }

            features.Add(feature);
        }

        await reader.DisposeAsync();
        if (overview != null && !truncated)
        {
            truncated = await ReadSmallShapesAsPointsAsync(connection, layer, overview, shapeFilters, cap, features, cancellationToken);
        }

        if (skipped > 0)
        {
            logger.LogWarning("Map layer {MapLayerKey}: skipped {SkippedRows} row(s) with unreadable geometry.", layer.Key, skipped);
        }

        if (truncated)
        {
            logger.LogWarning("Map layer {MapLayerKey}: result truncated at {FeatureCap} features.", layer.Key, cap);
        }

        return new MapLayerReadResult(features, truncated, skipped);
    }

    /// <summary>
    /// Adds one point for each shape under the overview's minimum area: the shape's first corner, which is
    /// inside the few pixels the shape covers, with only the attributes a style needs to colour a dot.
    /// Without ids, dots that land on the same spot are identical, and the encoder sends them once.
    /// Returns true if the feature cap cut the result short.
    /// </summary>
    private async Task<bool> ReadSmallShapesAsPointsAsync(SqlConnection connection, MapLayer layer, OverviewRead overview,
        IReadOnlyList<BoundFilter> shapeFilters, int cap, List<IFeature> features, CancellationToken cancellationToken)
    {
        var geometryColumn = MapLayer.Quote(layer.GeometryColumn);
        var attributes = overview.Overview.PointAttributes;

        // The same predicates as the shapes statement, with the area test turned round.
        var predicates = shapeFilters.Take(shapeFilters.Count - 1).Select(x => x.Sql).Append($"{geometryColumn}.STArea() < @minArea").ToList();
        if (!string.IsNullOrWhiteSpace(layer.Where))
        {
            predicates.Add($"({layer.Where})");
        }

        var selected = attributes.Select(MapLayer.Quote)
            .Append($"{geometryColumn}.STPointN(1).STX as PointX")
            .Append($"{geometryColumn}.STPointN(1).STY as PointY");

        await using var command = connection.CreateCommand();
        command.CommandText = $"select top ({(cap + 1).ToString(CultureInfo.InvariantCulture)}) {string.Join(", ", selected)} " +
                              $"from {layer.QuotedView} where {string.Join(" and ", predicates)}";
        command.CommandTimeout = options.Value.CommandTimeoutSeconds;

        // A parameter object belongs to one command, so this command gets its own copies.
        foreach (var parameter in shapeFilters.SelectMany(x => x.Parameters))
        {
            command.Parameters.Add(new SqlParameter(parameter.ParameterName, parameter.Value));
        }

        var factory = new GeometryFactory(new PrecisionModel(), 4326);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            if (features.Count >= cap)
            {
                return true;
            }

            if (reader.IsDBNull(attributes.Count) || reader.IsDBNull(attributes.Count + 1))
            {
                continue;
            }

            var kept = new AttributesTable();
            for (var i = 0; i < attributes.Count; i++)
            {
                if (!reader.IsDBNull(i))
                {
                    kept.Add(attributes[i], reader.GetValue(i));
                }
            }

            features.Add(new Feature(factory.CreatePoint(new Coordinate(reader.GetDouble(attributes.Count), reader.GetDouble(attributes.Count + 1))), kept));
        }

        return false;
    }

    // The id column always comes first; an attribute list that repeats it doesn't select it twice.
    private static List<string> Columns(MapLayer layer, IReadOnlyList<string> attributes) =>
        new[] { layer.IDColumn }.Concat(attributes.Where(x => !string.Equals(x, layer.IDColumn, StringComparison.OrdinalIgnoreCase))).ToList();

    private static string BuildSelect(MapLayer layer, List<string> columns, IReadOnlyList<BoundFilter> filters, int? top)
    {
        var geometry = MapLayer.Quote(layer.GeometryColumn);

        var predicates = filters.Select(x => x.Sql).ToList();
        if (!string.IsNullOrWhiteSpace(layer.Where))
        {
            predicates.Add($"({layer.Where})");
        }

        var where = predicates.Count > 0 ? $" where {string.Join(" and ", predicates)}" : "";
        var topClause = top.HasValue ? $"top ({top.Value.ToString(CultureInfo.InvariantCulture)}) " : "";

        // The geometry is read as well-known binary and parsed row by row, so one unreadable shape costs a
        // row and not the whole response.
        return $"select {topClause}{string.Join(", ", columns.Select(MapLayer.Quote))}, " +
               $"{geometry}.STAsBinary() as {GeometryAlias} from {layer.QuotedView}{where}";
    }

    private Feature? ToFeature(MapLayer layer, List<string> columns, SqlDataReader reader, WKBReader wkbReader, bool forTile)
    {
        // SequentialAccess: columns are read in select order, geometry last.
        var attributes = new AttributesTable();
        object? id = null;
        for (var i = 0; i < columns.Count; i++)
        {
            var value = reader.IsDBNull(i) ? null : reader.GetValue(i);
            if (i == 0)
            {
                id = value;
            }

            if (value != null || !forTile)
            {
                attributes.Add(columns[i], value);
            }
        }

        if (forTile && id != null)
        {
            attributes.Add(VectorTileEncoder.FeatureIDAttribute, id);
        }

        if (reader.IsDBNull(columns.Count))
        {
            return null;
        }

        if (MapLayerGeometry.TryRead(wkbReader, reader.GetSqlBytes(columns.Count).Value, out var geometry, out var failure))
        {
            return new Feature(geometry, attributes);
        }

        if (failure != null)
        {
            logger.LogWarning(failure, "Map layer {MapLayerKey}: unreadable geometry on {IDColumn} {FeatureID}.", layer.Key, layer.IDColumn, id);
        }

        return null;
    }
}
