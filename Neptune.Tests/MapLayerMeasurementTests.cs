using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.Common.GeoSpatial.Gdal;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Tests;

/// <summary>
/// Not tests: measurements of the map layers against a production-sized database, printed to the test
/// output. They run only when asked for, because the PMTiles build takes minutes and writes a large file.
///
///   NEPTUNE_MAP_MEASURE=1                 run the tile timings
///   NEPTUNE_MAP_TILE_FOLDER=C:\some\dir   also build the Parcels PMTiles file into that folder and record
///                                         it in dbo.MapLayerVersion, so a local API serves it
/// </summary>
[TestClass]
[TestCategory("Measurement")]
public class MapLayerMeasurementTests
{
    private static readonly MapLayerRegistry Registry = NeptuneMapLayers.CreateRegistry();

    private static void RequireOptIn()
    {
        if (Environment.GetEnvironmentVariable("NEPTUNE_MAP_MEASURE") != "1")
        {
            Assert.Inconclusive("Set NEPTUNE_MAP_MEASURE=1 to run the map-layer measurements.");
        }
    }

    private static MapLayersController Controller(string folder)
    {
        // The tile cache is off: these measure building a tile, not fetching one already built.
        var options = Options.Create(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString, CommandTimeoutSeconds = 120, TileCacheMegabytes = 0 });
        return new MapLayersController(Registry, new MapLayerReader(options, NullLogger<MapLayerReader>.Instance),
            new MapLayerVersions(options, TimeProvider.System), new FolderMapLayerFileStore(folder), new MapLayerTileCache(options), options)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };
    }

    // The zoom-12 tile holding the most features of a layer, as the longitude/latitude of its centre.
    private static async Task<(double Longitude, double Latitude, int Count)> DensestSpotAsync(MapLayer layer)
    {
        var sql = $"""
            with points as (
                select {layer.GeometryColumn}.STEnvelope().STCentroid() as p from {layer.View}
            ), tiles as (
                select floor((p.STX + 180.0) / 360.0 * 4096) as x,
                       floor((1.0 - log(tan(radians(p.STY)) + 1.0 / cos(radians(p.STY))) / pi()) / 2.0 * 4096) as y
                from points where p is not null
            )
            select top 1 x, y, count(*) as n from tiles group by x, y order by count(*) desc
            """;
        await using var connection = new SqlConnection(TestDatabase.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.CommandTimeout = 600;
        await using var reader = await command.ExecuteReaderAsync();
        Assert.IsTrue(await reader.ReadAsync(), $"{layer.Key} has no features.");
        var x = Convert.ToInt32(reader.GetValue(0));
        var y = Convert.ToInt32(reader.GetValue(1));
        var centre = VectorTileEncoder.TileEnvelope(12, x, y).Centre;
        return (centre.X, centre.Y, reader.GetInt32(2));
    }

    private static (int X, int Y) TileAt(double longitude, double latitude, int z)
    {
        var tilesPerSide = Math.Pow(2, z);
        var x = (int)Math.Floor((longitude + 180d) / 360d * tilesPerSide);
        var latitudeRadians = latitude * Math.PI / 180d;
        var y = (int)Math.Floor((1d - Math.Log(Math.Tan(latitudeRadians) + 1d / Math.Cos(latitudeRadians)) / Math.PI) / 2d * tilesPerSide);
        return (x, y);
    }

    // Counts the features straight from the tile's bytes. The library's reader rebuilds every polygon and
    // refuses a tile holding a sliver thinner than the tile grid, which a map draws without complaint.
    private static int CountFeatures(byte[] bytes)
    {
        const int layerField = 3;
        const int featureField = 2;
        var count = 0;
        foreach (var layer in LengthDelimitedFields(bytes, layerField))
        {
            count += LengthDelimitedFields(layer.Span, featureField).Count;
        }

        return count;
    }

    private static List<ReadOnlyMemory<byte>> LengthDelimitedFields(ReadOnlySpan<byte> message, int wanted)
    {
        var found = new List<ReadOnlyMemory<byte>>();
        var position = 0;
        while (position < message.Length)
        {
            var tag = ReadVarint(message, ref position);
            var wireType = (int)(tag & 7);
            switch (wireType)
            {
                case 0:
                    ReadVarint(message, ref position);
                    break;
                case 1:
                    position += 8;
                    break;
                case 2:
                    var length = (int)ReadVarint(message, ref position);
                    if ((int)(tag >> 3) == wanted)
                    {
                        found.Add(message.Slice(position, length).ToArray());
                    }

                    position += length;
                    break;
                case 5:
                    position += 4;
                    break;
                default:
                    throw new InvalidDataException($"Unexpected wire type {wireType} in a vector tile.");
            }
        }

        return found;
    }

    private static ulong ReadVarint(ReadOnlySpan<byte> message, ref int position)
    {
        ulong value = 0;
        var shift = 0;
        while (true)
        {
            var next = message[position++];
            value |= (ulong)(next & 0x7F) << shift;
            if ((next & 0x80) == 0)
            {
                return value;
            }

            shift += 7;
        }
    }

    private static int Compressed(byte[] bytes, Func<Stream, Stream> wrap)
    {
        using var output = new MemoryStream();
        using (var compressor = wrap(output))
        {
            compressor.Write(bytes);
        }

        return (int)output.Length;
    }

    private static async Task MeasureTilesAsync(MapLayerKey key, int fromZoom, int toZoom)
    {
        var layer = Registry.Get(key);
        var folder = Path.Combine(Path.GetTempPath(), "neptune-map-measure-empty");
        var (longitude, latitude, count) = await DensestSpotAsync(layer);
        Console.WriteLine($"{key}: densest zoom-12 tile is centred on {longitude:F4}, {latitude:F4} with {count:N0} features.");
        Console.WriteLine("| Zoom | Features | Raw | Gzip | Brotli | Median time (5 warm runs) |");
        Console.WriteLine("|---|---|---|---|---|---|");
        // There are no tiles above a layer's maximum zoom to measure: the map magnifies that zoom's tiles.
        for (var z = fromZoom; z <= Math.Min(toZoom, layer.MaxZoom); z++)
        {
            var (x, y) = TileAt(longitude, latitude, z);
            var times = new List<double>();
            byte[] bytes = [];
            var features = 0;
            for (var run = 0; run < 6; run++)
            {
                var controller = Controller(folder);
                var stopwatch = Stopwatch.StartNew();
                var result = await controller.GetTile(key.ToString(), z, x, y, CancellationToken.None);
                stopwatch.Stop();
                if (run > 0)
                {
                    times.Add(stopwatch.Elapsed.TotalMilliseconds);
                }

                bytes = result is FileContentResult file ? file.FileContents : [];
            }

            features = CountFeatures(bytes);

            times.Sort();
            var gzip = bytes.Length == 0 ? 0 : Compressed(bytes, s => new GZipStream(s, CompressionLevel.Optimal, leaveOpen: true));
            var brotli = bytes.Length == 0 ? 0 : Compressed(bytes, s => new BrotliStream(s, CompressionLevel.Optimal, leaveOpen: true));
            Console.WriteLine($"| {z} | {features:N0} | {bytes.Length / 1024d:F1} KB | {gzip / 1024d:F1} KB | {brotli / 1024d:F1} KB | {times[times.Count / 2]:F0} ms |");
        }
    }

    /// <summary>
    /// Where a zoomed-out delineation tile spends its time (reading from the database against encoding),
    /// and what leaving out sub-pixel shapes and simplifying harder does to it.
    /// </summary>
    [TestMethod]
    public async Task Measure_DelineationLowZoomBreakdown()
    {
        RequireOptIn();
        var baseLayer = Registry.Get(MapLayerKey.Delineations);
        var (longitude, latitude, _) = await DensestSpotAsync(baseLayer);
        var options = Options.Create(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString, CommandTimeoutSeconds = 120 });
        var reader = new MapLayerReader(options, NullLogger<MapLayerReader>.Instance);

        Console.WriteLine("| Zoom | Small shapes as dots under (px) | Simplify (units) | Features | Read | Encode | Raw | Brotli (fastest) | Brotli time |");
        Console.WriteLine("|---|---|---|---|---|---|---|---|---|");
        foreach (var z in new[] { 7, 8, 9, 10, 11, 12, 13 })
        {
            var (x, y) = TileAt(longitude, latitude, z);
            foreach (var (minPixels, tolerance) in new (double?, double)[] { (null, 2), (2, 2), (4, 2), (6, 2) })
            {
                var layer = baseLayer with
                {
                    Overview = minPixels.HasValue ? new MapLayerOverview(minPixels.Value, ["DelineationType", "DelineationStatus"], UpToZoom: 22) : null,
                    MinZoom = 0,
                };
                var readTimes = new List<double>();
                var encodeTimes = new List<double>();
                byte[] bytes = [];
                var featureCount = 0;
                for (var run = 0; run < 4; run++)
                {
                    var stopwatch = Stopwatch.StartNew();
                    var result = await reader.ReadTileAsync(layer, z, x, y, [], CancellationToken.None);
                    var readMs = stopwatch.Elapsed.TotalMilliseconds;
                    stopwatch.Restart();
                    bytes = VectorTileEncoder.Encode(z, x, y, layer.SourceLayerName, result.Features, tolerance, minPixels.HasValue ? 16 : 0);
                    var encodeMs = stopwatch.Elapsed.TotalMilliseconds;
                    featureCount = CountFeatures(bytes);
                    if (run > 0)
                    {
                        readTimes.Add(readMs);
                        encodeTimes.Add(encodeMs);
                    }
                }

                readTimes.Sort();
                encodeTimes.Sort();
                var brotliWatch = Stopwatch.StartNew();
                var brotli = bytes.Length == 0 ? 0 : Compressed(bytes, s => new BrotliStream(s, CompressionLevel.Fastest, leaveOpen: true));
                var brotliMs = brotliWatch.Elapsed.TotalMilliseconds;
                Console.WriteLine($"| {z} | {(minPixels.HasValue ? minPixels.Value.ToString("0") : "all")} | {tolerance:0.#} | {featureCount:N0} | {readTimes[1]:F0} ms | {encodeTimes[1]:F0} ms | {bytes.Length / 1024d:F0} KB | {brotli / 1024d:F0} KB | {brotliMs:F0} ms |");
            }
        }
    }

    [TestMethod]
    public async Task Measure_DelineationTiles()
    {
        RequireOptIn();
        await MeasureTilesAsync(MapLayerKey.Delineations, 7, 18);
    }

    [TestMethod]
    public async Task Measure_ReferenceLayerTiles()
    {
        RequireOptIn();
        await MeasureTilesAsync(MapLayerKey.RegionalSubbasins, 11, 15);
        await MeasureTilesAsync(MapLayerKey.Jurisdictions, 6, 13);
        await MeasureTilesAsync(MapLayerKey.WaterQualityManagementPlans, 7, 14);
    }

    [TestMethod]
    public async Task Measure_ParcelTilesFromTheDatabase()
    {
        RequireOptIn();
        await MeasureTilesAsync(MapLayerKey.Parcels, 12, 17);
    }

    [TestMethod]
    [Timeout(4 * 60 * 60 * 1000)]
    public async Task Measure_AndBuildTheParcelsPmtilesFile()
    {
        RequireOptIn();
        var tileFolder = Environment.GetEnvironmentVariable("NEPTUNE_MAP_TILE_FOLDER");
        if (string.IsNullOrWhiteSpace(tileFolder))
        {
            Assert.Inconclusive("Set NEPTUNE_MAP_TILE_FOLDER to build the Parcels PMTiles file.");
        }

        var layer = Registry.Get(MapLayerKey.Parcels);
        var options = Options.Create(new MapLayerOptions { ConnectionString = TestDatabase.ConnectionString });
        var reader = new MapLayerReader(options, NullLogger<MapLayerReader>.Instance);
        var store = new FolderMapLayerFileStore(tileFolder!);

        long version;
        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            version = await MapLayerVersions.ReadCurrentAsync(connection, layer.Key);
            if (version == 0)
            {
                version = await MapLayerVersions.BumpAsync(connection, layer.Key);
            }
        }

        // The same steps MapLayerPmtilesBuildJob runs, with the conversion in this process instead of in
        // the GDAL API, and files in a folder instead of blob storage.
        var stagingPath = store.LocalPath(MapLayerStaging.Name(layer, version));
        Directory.CreateDirectory(Path.GetDirectoryName(stagingPath)!);
        var stopwatch = Stopwatch.StartNew();
        int featureCount;
        await using (var output = File.Create(stagingPath))
        {
            featureCount = await MapLayerStaging.WriteAsync(reader.StreamAllAsync(layer, CancellationToken.None), layer.IDColumn, output, CancellationToken.None);
        }

        var stagingSeconds = stopwatch.Elapsed.TotalSeconds;
        var stagingMegabytes = new FileInfo(stagingPath).Length / 1024d / 1024d;

        var builtPath = store.LocalPath(MapLayerFiles.Name(layer.Key, version));
        Directory.CreateDirectory(Path.GetDirectoryName(builtPath)!);
        stopwatch.Restart();
        GdalVectorOperations.GeoJsonToPmtiles(stagingPath, builtPath, layer.SourceLayerName, layer.TileAttributes, layer.MinZoom, layer.MaxZoom);
        var buildSeconds = stopwatch.Elapsed.TotalSeconds;
        var builtMegabytes = new FileInfo(builtPath).Length / 1024d / 1024d;
        File.Delete(stagingPath);

        await using (var connection = new SqlConnection(TestDatabase.ConnectionString))
        {
            await MapLayerVersions.RecordPmtilesBuiltAsync(connection, layer.Key, version);
        }

        Console.WriteLine($"Parcels PMTiles, version {version}, zoom {layer.MinZoom}-{layer.MaxZoom}:");
        Console.WriteLine($"| Step | Result |");
        Console.WriteLine($"|---|---|");
        Console.WriteLine($"| Features staged | {featureCount:N0} |");
        Console.WriteLine($"| Staging time | {stagingSeconds:F0} s |");
        Console.WriteLine($"| Staged file | {stagingMegabytes:F0} MB |");
        Console.WriteLine($"| PMTiles build time | {buildSeconds:F0} s |");
        Console.WriteLine($"| PMTiles file | {builtMegabytes:F0} MB |");
        Console.WriteLine($"| Peak memory of the building process | {Process.GetCurrentProcess().PeakWorkingSet64 / 1024d / 1024d:F0} MB |");
        Console.WriteLine($"Built file: {builtPath}");
    }
}
