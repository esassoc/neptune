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
/// One page of a layer's features in id order. <paramref name="NextAfterID"/> is the id to ask for the
/// next page after, or null when this page is the last.
/// </summary>
public sealed record MapLayerPage(List<IFeature> Features, int? NextAfterID, int SkippedRows);

/// <summary>
/// Reads a layer's features from its view. Every statement is built from the registry's own names and
/// bound parameters; nothing from a request is written into the SQL text.
/// </summary>
public sealed class MapLayerReader(IOptions<MapLayerOptions> options, ILogger<MapLayerReader> logger)
{
    private const string GeometryAlias = "GeometryWkb";

    /// <summary>
    /// Has SQL Server plan a whole-layer statement for the values it is run with. How many shapes pass the
    /// area test swings from a handful at county level to most of the layer a few zooms in, and a plan
    /// kept from one was measured at twenty times slower for the other (OVTA areas, zoom 12: 440 ms
    /// against 20 ms). Planning afresh costs a few milliseconds, and each tile is then cached.
    /// </summary>
    private const string FreshPlan = " option (recompile)";

    /// <summary>Features whose geometry meets the tile (grown by the clip buffer), with the layer's tile attributes.</summary>
    public Task<MapLayerReadResult> ReadTileAsync(MapLayer layer, int z, int x, int y, IReadOnlyList<BoundFilter> filters,
        CancellationToken cancellationToken)
    {
        var tile = VectorTileEncoder.BufferedTilePolygon(z, x, y);
        if (layer.UsesOverviewAt(z))
        {
            var unbuffered = VectorTileEncoder.TileEnvelope(z, x, y);
            var mergeUnits = options.Value.OverviewPointMergeInTileUnits > 0 ? options.Value.OverviewPointMergeInTileUnits : 1;
            var overview = new OverviewRead(
                layer.Overview!,
                MinimumAreaInSquareDegrees(z, y, layer.Overview!.MinFeatureSizePixels),
                tile,
                tile.EnvelopeInternal,
                unbuffered.Width / VectorTileEncoder.Extent * mergeUnits,
                unbuffered.Height / VectorTileEncoder.Extent * mergeUnits);
            return ReadOverviewTileAsync(layer, overview, filters, options.Value.MaxFeaturesPerTile, cancellationToken);
        }

        var spatial = new BoundFilter(
            $"{MapLayer.Quote(layer.GeometryColumn)}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1",
            [new SqlParameter("@area", tile.AsText())]);
        return ReadAsync(layer, layer.TileAttributes, [spatial, .. filters], options.Value.MaxFeaturesPerTile, forTile: true, cancellationToken);
    }

    /// <summary>
    /// A zoomed-out tile read: shapes under <paramref name="MinimumArea"/> come back as points, merged where
    /// they fall in the same cell of <paramref name="CellWidth"/> by <paramref name="CellHeight"/> degrees.
    /// </summary>
    private sealed record OverviewRead(MapLayerOverview Overview, double MinimumArea, Polygon Tile, Envelope Box, double CellWidth, double CellHeight);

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

    /// <summary>Whole features by id, of those meeting <paramref name="filters"/> when any are given.</summary>
    public Task<MapLayerReadResult> ReadByIDsAsync(MapLayer layer, IReadOnlyCollection<int> ids, CancellationToken cancellationToken,
        IReadOnlyList<BoundFilter>? filters = null)
    {
        var byID = MapLayerFilterBinder.InList(layer.IDColumn, ids, "@ids");
        return ReadAsync(layer, layer.FeatureAttributes, [byID, .. filters ?? []], options.Value.MaxFeaturesPerResponse, forTile: false, cancellationToken);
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
    /// One page of whole features in id order, with the columns asked for: at most <paramref name="limit"/>
    /// of them, from ids above <paramref name="afterID"/>, and only those meeting <paramref name="area"/>
    /// when one is given. Paging is by id and not by row count, so a page costs the same however deep
    /// into the layer it is, and rows added or removed between two requests don't shift the pages.
    ///
    /// The page is read in two steps: its ids first, then the rows in that range of ids. Asked for its first
    /// rows in id order with every column, a view that works out columns from other tables (the trash
    /// generating units' view joins fifteen) may work them out for every row before it can sort: measured
    /// 2026-12-16, 91 s for the first hundred units. The ids alone take 0.7 s, and the rows of a range of
    /// ids 0.5 s, at any depth into the layer.
    ///
    /// <paramref name="restrict"/>, when given, makes the predicate that keeps the read to the rows the caller
    /// may see; it is called once for each statement, since a parameter belongs to one command.
    /// </summary>
    public async Task<MapLayerPage> ReadPageAsync(IMapLayerSource layer, IReadOnlyList<string> attributes, Geometry? area, int? afterID, int limit,
        CancellationToken cancellationToken, Func<BoundFilter?>? restrict = null)
    {
        // Each statement gets parameters of its own: a parameter belongs to one command.
        List<BoundFilter> Filters()
        {
            var filters = new List<BoundFilter>();
            if (area != null)
            {
                filters.Add(new BoundFilter(
                    $"{MapLayer.Quote(layer.GeometryColumn)}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1",
                    [new SqlParameter("@area", area.AsText())]));
            }

            if (afterID.HasValue)
            {
                filters.Add(new BoundFilter($"{MapLayer.Quote(layer.IDColumn)} > @afterID", [new SqlParameter("@afterID", afterID.Value)]));
            }

            if (restrict?.Invoke() is { } restriction)
            {
                filters.Add(restriction);
            }

            return filters;
        }

        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);

        // The ids, one more than the page, so the last page can be told from a full one.
        var ids = new List<int>();
        await using (var idCommand = connection.CreateCommand())
        {
            var filters = Filters();
            idCommand.CommandText = BuildSelect(layer, [layer.IDColumn], filters, top: limit + 1, orderByID: true, withGeometry: false);
            idCommand.CommandTimeout = options.Value.CommandTimeoutSeconds;
            foreach (var parameter in filters.SelectMany(x => x.Parameters))
            {
                idCommand.Parameters.Add(parameter);
            }

            await using var idReader = await idCommand.ExecuteReaderAsync(cancellationToken);
            while (await idReader.ReadAsync(cancellationToken))
            {
                ids.Add(Convert.ToInt32(idReader.GetValue(0), CultureInfo.InvariantCulture));
            }
        }

        if (ids.Count == 0)
        {
            return new MapLayerPage([], null, 0);
        }

        // The page ends at its last id. The next page starts after it, whether or not that row's shape can
        // be read, so an unreadable row is passed over once and not again.
        var more = ids.Count > limit;
        var lastID = ids[Math.Min(ids.Count, limit) - 1];

        var columns = Columns(layer, attributes);
        var rowFilters = Filters();
        rowFilters.Add(new BoundFilter($"{MapLayer.Quote(layer.IDColumn)} <= @lastID", [new SqlParameter("@lastID", lastID)]));
        await using var command = connection.CreateCommand();
        command.CommandText = BuildSelect(layer, columns, rowFilters, top: null, orderByID: true);
        command.CommandTimeout = options.Value.CommandTimeoutSeconds;
        foreach (var parameter in rowFilters.SelectMany(x => x.Parameters))
        {
            command.Parameters.Add(parameter);
        }

        var features = new List<IFeature>();
        var wkbReader = new WKBReader();
        var skipped = 0;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var feature = ToFeature(layer, columns, reader, wkbReader, forTile: false);
            if (feature == null)
            {
                skipped++;
                continue;
            }

            features.Add(feature);
        }

        if (skipped > 0)
        {
            logger.LogWarning("Map layer {MapLayerKey}: skipped {SkippedRows} row(s) with unreadable geometry.", layer.Name, skipped);
        }

        return new MapLayerPage(features, more ? lastID : null, skipped);
    }

    /// <summary>
    /// One whole feature by id, with the columns asked for; null when the layer has no such feature, or when
    /// <paramref name="restrict"/> keeps it from the caller.
    /// </summary>
    public async Task<IFeature?> ReadOneAsync(IMapLayerSource layer, IReadOnlyList<string> attributes, int id, CancellationToken cancellationToken,
        Func<BoundFilter?>? restrict = null)
    {
        var byID = new BoundFilter($"{MapLayer.Quote(layer.IDColumn)} = @id", [new SqlParameter("@id", id)]);
        List<BoundFilter> filters = restrict?.Invoke() is { } restriction ? [byID, restriction] : [byID];
        var result = await ReadAsync(layer, attributes, filters, cap: 1, forTile: false, cancellationToken);
        return result.Features.FirstOrDefault();
    }

    /// <summary>
    /// The box around everything in a layer, in degrees; null for a layer with nothing in it. Read from
    /// the stored shape columns where the layer has them, which measures nothing. <paramref name="restrict"/>,
    /// when given, keeps it to the rows the caller may see.
    /// </summary>
    public async Task<Envelope?> ReadExtentAsync(IMapLayerSource layer, CancellationToken cancellationToken, Func<BoundFilter?>? restrict = null)
    {
        var restriction = restrict?.Invoke();
        var predicates = new[] { layer.Where, restriction?.Sql }.Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => $"({x})").ToList();
        var where = predicates.Count == 0 ? "" : $" where {string.Join(" and ", predicates)}";
        var stored = layer.StoredShape;
        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandTimeout = options.Value.CommandTimeoutSeconds;
        foreach (var parameter in restriction?.Parameters ?? [])
        {
            command.Parameters.Add(parameter);
        }

        if (stored != null)
        {
            command.CommandText =
                $"select min({MapLayer.Quote(stored.MinX)}), min({MapLayer.Quote(stored.MinY)}), max({MapLayer.Quote(stored.MaxX)}), max({MapLayer.Quote(stored.MaxY)}) " +
                $"from {layer.QuotedView}{where}";
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken) || reader.IsDBNull(0) || reader.IsDBNull(1) || reader.IsDBNull(2) || reader.IsDBNull(3))
            {
                return null;
            }

            return new Envelope(Convert.ToDouble(reader.GetValue(0), CultureInfo.InvariantCulture), Convert.ToDouble(reader.GetValue(2), CultureInfo.InvariantCulture),
                Convert.ToDouble(reader.GetValue(1), CultureInfo.InvariantCulture), Convert.ToDouble(reader.GetValue(3), CultureInfo.InvariantCulture));
        }

        command.CommandText = $"select geometry::EnvelopeAggregate({MapLayer.Quote(layer.GeometryColumn)}).STAsBinary() from {layer.QuotedView}{where}";
        var bytes = await command.ExecuteScalarAsync(cancellationToken) as byte[];
        return MapLayerGeometry.TryRead(new WKBReader(), bytes, out var box, out _) ? box.EnvelopeInternal : null;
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

    private async Task<MapLayerReadResult> ReadAsync(IMapLayerSource layer, IReadOnlyList<string> attributes, IReadOnlyList<BoundFilter> filters,
        int cap, bool forTile, CancellationToken cancellationToken)
    {
        var columns = Columns(layer, attributes);
        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
        await using var command = connection.CreateCommand();

        // One more than the cap, so a full result can be told apart from a truncated one.
        command.CommandText = BuildSelect(layer, columns, filters, top: cap + 1);
        command.CommandTimeout = options.Value.CommandTimeoutSeconds;
        foreach (var parameter in filters.SelectMany(x => x.Parameters))
        {
            command.Parameters.Add(parameter);
        }

        var features = new List<IFeature>();
        var (skipped, truncated) = await ReadShapesAsync(command, layer, columns, cap, forTile, features, cancellationToken);
        return Finish(layer, features, truncated, skipped, cap);
    }

    /// <summary>
    /// A zoomed-out tile. The shapes large enough to draw are read in full; the rest are read as points,
    /// by a second statement. Deciding per row inside one statement (a CASE over the geometry) was
    /// measured at over a hundred times slower in SQL Server.
    ///
    /// Which shapes belong to the tile is found one of three ways:
    /// - by asking the database whether each shape intersects the tile, through the layer's spatial index;
    /// - by reading the whole layer and comparing each shape's bounding box, or for a shape drawn as a
    ///   point its first corner, with the tile's box as plain numbers
    ///   (<see cref="MapLayerOverview.CompareBoxes"/>). This costs the same at every zoom, so it only pays
    ///   for a layer of very many small shapes, where a zoomed-out tile takes in much of the layer and the
    ///   intersection test was measured at 1.1 s for 127,000 land use blocks against 0.13 s;
    /// - by the same comparison against columns that already hold each shape's area, box and corner
    ///   (<see cref="MapLayerOverview.StoredShape"/>), which is the fastest where the table has them: the
    ///   database measures nothing, and reads only the shapes that will be drawn.
    /// The encoder clips what any of them reads to the tile.
    /// </summary>
    private async Task<MapLayerReadResult> ReadOverviewTileAsync(MapLayer layer, OverviewRead overview, IReadOnlyList<BoundFilter> filters, int cap,
        CancellationToken cancellationToken)
    {
        var columns = Columns(layer, layer.TileAttributes);
        var geometry = "v." + MapLayer.Quote(layer.GeometryColumn);
        var predicates = filters.Select(x => x.Sql).ToList();
        if (!string.IsNullOrWhiteSpace(layer.Where))
        {
            predicates.Add($"({layer.Where})");
        }

        var layerPredicates = predicates.Count > 0 ? string.Join(" and ", predicates) + " and " : "";
        var top = $"top ({(cap + 1).ToString(CultureInfo.InvariantCulture)})";
        // Stored columns are compared the same way as boxes worked out on the spot, only without the working out.
        var stored = overview.Overview.StoredShape;
        var compareBoxes = overview.Overview.CompareBoxes || stored != null;
        string Stored(string column) => "v." + MapLayer.Quote(column);
        var shapeMeasures = stored != null
            ? ""
            : $"cross apply (select {geometry}.STArea() as MapLayerArea, {geometry}.STEnvelope() as MapLayerBox) m ";
        // An envelope's first corner is its lower left and its third its upper right.
        var (area, minX, minY, maxX, maxY) = stored != null
            ? (Stored(stored.Area), Stored(stored.MinX), Stored(stored.MinY), Stored(stored.MaxX), Stored(stored.MaxY))
            : ("m.MapLayerArea", "m.MapLayerBox.STPointN(1).STX", "m.MapLayerBox.STPointN(1).STY", "m.MapLayerBox.STPointN(3).STX", "m.MapLayerBox.STPointN(3).STY");
        var pointMeasures = stored != null
            ? ""
            : $"cross apply (select {geometry}.STArea() as MapLayerArea, {geometry}.STPointN(1) as MapLayerCorner) m " +
              "cross apply (select m.MapLayerCorner.STX as X, m.MapLayerCorner.STY as Y) p ";
        var (cornerX, cornerY) = stored != null ? (Stored(stored.CornerX), Stored(stored.CornerY)) : ("p.X", "p.Y");

        // Only with stored columns: there the plan turns on how many shapes pass the area test. A statement
        // that measures every shape on the spot does the same work whatever the answer, and planning it
        // afresh was measured to add time (land use blocks: about 0.34 s to 0.42 s).
        var freshPlan = stored != null ? FreshPlan : "";

        void AddParameters(SqlCommand command)
        {
            // A parameter object belongs to one command, so each command gets its own copies.
            foreach (var parameter in filters.SelectMany(x => x.Parameters))
            {
                command.Parameters.Add(new SqlParameter(parameter.ParameterName, parameter.Value));
            }

            command.Parameters.Add(new SqlParameter("@minArea", overview.MinimumArea));
            if (compareBoxes)
            {
                command.Parameters.Add(new SqlParameter("@west", overview.Box.MinX));
                command.Parameters.Add(new SqlParameter("@east", overview.Box.MaxX));
                command.Parameters.Add(new SqlParameter("@south", overview.Box.MinY));
                command.Parameters.Add(new SqlParameter("@north", overview.Box.MaxY));
            }
            else
            {
                command.Parameters.Add(new SqlParameter("@area", overview.Tile.AsText()));
            }

            command.CommandTimeout = options.Value.CommandTimeoutSeconds;
        }

        await using var connection = await MapLayerConnections.OpenAsync(options.Value, cancellationToken);
        var features = new List<IFeature>();
        int skipped;
        bool truncated;
        var selectedColumns = string.Join(", ", columns.Select(x => "v." + MapLayer.Quote(x)));
        var intersectsTile = $"{geometry}.STIntersects(geometry::STGeomFromText(@area, 4326)) = 1";

        await using (var shapes = connection.CreateCommand())
        {
            shapes.CommandText = compareBoxes
                ? $"select {top} {selectedColumns}, {geometry}.STAsBinary() as {GeometryAlias} " +
                  $"from {layer.QuotedView} v {shapeMeasures}" +
                  $"where {layerPredicates}{area} >= @minArea " +
                  $"and {minX} <= @east and {maxX} >= @west and {minY} <= @north and {maxY} >= @south{freshPlan}"
                : $"select {top} {selectedColumns}, {geometry}.STAsBinary() as {GeometryAlias} " +
                  $"from {layer.QuotedView} v where {layerPredicates}{intersectsTile} and {geometry}.STArea() >= @minArea";
            AddParameters(shapes);
            (skipped, truncated) = await ReadShapesAsync(shapes, layer, columns, cap, forTile: true, features, cancellationToken);
        }

        if (!truncated)
        {
            // One point for each small shape: its first corner, which is inside the few pixels the shape
            // covers, with only the attributes a style needs to colour a dot. Without ids, dots that land
            // on the same spot are identical, and the encoder sends them once. When the whole layer is
            // read, the points are grouped into cells here first, which keeps a county-wide tile from
            // pulling every small shape's position out of the database.
            var attributes = overview.Overview.PointAttributes;
            var attributeColumns = attributes.Select(x => "v." + MapLayer.Quote(x)).ToList();
            var attributeList = string.Join("", attributeColumns.Select(x => x + ", "));
            await using var points = connection.CreateCommand();
            if (compareBoxes)
            {
                var grouping = attributeColumns.Concat([$"floor({cornerX} / @cellWidth)", $"floor({cornerY} / @cellHeight)"]);
                points.CommandText =
                    $"select {top} {attributeList}min({cornerX}) as PointX, min({cornerY}) as PointY " +
                    $"from {layer.QuotedView} v {pointMeasures}" +
                    $"where {layerPredicates}{area} < @minArea " +
                    $"and {cornerX} >= @west and {cornerX} <= @east and {cornerY} >= @south and {cornerY} <= @north " +
                    $"group by {string.Join(", ", grouping)}{freshPlan}";
                AddParameters(points);
                points.Parameters.Add(new SqlParameter("@cellWidth", overview.CellWidth));
                points.Parameters.Add(new SqlParameter("@cellHeight", overview.CellHeight));
            }
            else
            {
                points.CommandText =
                    $"select {top} {attributeList}{geometry}.STPointN(1).STX as PointX, {geometry}.STPointN(1).STY as PointY " +
                    $"from {layer.QuotedView} v where {layerPredicates}{intersectsTile} and {geometry}.STArea() < @minArea";
                AddParameters(points);
            }

            var factory = new GeometryFactory(new PrecisionModel(), 4326);
            var pointRows = 0;
            await using var reader = await points.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                pointRows++;
                if (features.Count >= cap)
                {
                    truncated = true;
                    break;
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

            // As for the shapes: a full statement may have left points out, whatever was skipped.
            truncated = truncated || pointRows > cap;
        }

        return Finish(layer, features, truncated, skipped, cap);
    }

    /// <summary>Reads a shapes statement's rows into <paramref name="features"/>, up to the cap. Returns the rows skipped and whether the cap cut it short.</summary>
    private async Task<(int Skipped, bool Truncated)> ReadShapesAsync(SqlCommand command, IMapLayerSource layer, List<string> columns, int cap, bool forTile,
        List<IFeature> features, CancellationToken cancellationToken)
    {
        var skipped = 0;
        var rows = 0;
        var wkbReader = new WKBReader();
        await using var reader = await command.ExecuteReaderAsync(System.Data.CommandBehavior.SequentialAccess, cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            rows++;
            if (features.Count >= cap)
            {
                return (skipped, true);
            }

            var feature = ToFeature(layer, columns, reader, wkbReader, forTile);
            if (feature == null)
            {
                skipped++;
                continue;
            }

            features.Add(feature);
        }

        // The statement asks for one row more than the cap. When it returns that many there may be more it
        // did not return, even if a row that could not be read kept the features under the cap.
        return (skipped, rows > cap);
    }

    private MapLayerReadResult Finish(IMapLayerSource layer, List<IFeature> features, bool truncated, int skipped, int cap)
    {
        if (skipped > 0)
        {
            logger.LogWarning("Map layer {MapLayerKey}: skipped {SkippedRows} row(s) with unreadable geometry.", layer.Name, skipped);
        }

        if (truncated)
        {
            logger.LogWarning("Map layer {MapLayerKey}: result truncated at {FeatureCap} features.", layer.Name, cap);
        }

        return new MapLayerReadResult(features, truncated, skipped);
    }

    // The id column always comes first; an attribute list that repeats it doesn't select it twice.
    private static List<string> Columns(IMapLayerSource layer, IReadOnlyList<string> attributes) =>
        new[] { layer.IDColumn }.Concat(attributes.Where(x => !string.Equals(x, layer.IDColumn, StringComparison.OrdinalIgnoreCase))).ToList();

    private static string BuildSelect(IMapLayerSource layer, List<string> columns, IReadOnlyList<BoundFilter> filters, int? top, bool orderByID = false,
        bool withGeometry = true)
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
        var order = orderByID ? $" order by {MapLayer.Quote(layer.IDColumn)}" : "";
        var geometryColumn = withGeometry ? $", {geometry}.STAsBinary() as {GeometryAlias}" : "";
        return $"select {topClause}{string.Join(", ", columns.Select(MapLayer.Quote))}{geometryColumn} from {layer.QuotedView}{where}{order}";
    }

    private Feature? ToFeature(IMapLayerSource layer, List<string> columns, SqlDataReader reader, WKBReader wkbReader, bool forTile)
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
            logger.LogWarning(failure, "Map layer {MapLayerKey}: unreadable geometry on {IDColumn} {FeatureID}.", layer.Name, layer.IDColumn, id);
        }

        return null;
    }
}
