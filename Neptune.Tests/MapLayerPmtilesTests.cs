using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using Neptune.Common.GeoSpatial.Gdal;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;

namespace Neptune.Tests;

/// <summary>
/// The PMTiles build, without a database or blob storage: the staged newline-delimited GeoJSON the build
/// reads, and the in-process GDAL conversion the GDAL API runs.
/// </summary>
[TestClass]
public class MapLayerPmtilesTests
{
    private static readonly GeometryFactory Wgs84 = new(new PrecisionModel(), 4326);
    private string _folder = null!;

    [TestInitialize]
    public void Setup()
    {
        _folder = Path.Combine(Path.GetTempPath(), "neptune-pmtiles-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_folder);
    }

    [TestCleanup]
    public void Cleanup()
    {
        if (Directory.Exists(_folder))
        {
            Directory.Delete(_folder, recursive: true);
        }
    }

    // Small squares near Santa Ana, about 50 m on a side.
    private static async IAsyncEnumerable<IFeature> Parcels(int count)
    {
        for (var i = 0; i < count; i++)
        {
            var west = -117.87 + i * 0.001;
            var box = new Envelope(west, west + 0.0005, 33.745, 33.7455);
            yield return new Feature(Wgs84.ToGeometry(box), new AttributesTable
            {
                { "ParcelID", 1000 + i },
                { "ParcelNumber", $"123-45-{i:000}" },
                { "ParcelAddress", null },
            });
            await Task.Yield();
        }
    }

    private async Task<string> StageAsync(int count)
    {
        var path = Path.Combine(_folder, "parcels" + MapLayerStaging.FileExtension);
        await using var output = File.Create(path);
        Assert.AreEqual(count, await MapLayerStaging.WriteAsync(Parcels(count), "ParcelID", output, CancellationToken.None));
        return path;
    }

    [TestMethod]
    public void GdalHasThePmtilesDrivers()
    {
        Console.WriteLine(GdalSetup.VersionInfo());
        using var pmtiles = OSGeo.OGR.Ogr.GetDriverByName("PMTiles");
        using var vectorTiles = OSGeo.OGR.Ogr.GetDriverByName("MVT");
        using var geoJsonSequence = OSGeo.OGR.Ogr.GetDriverByName("GeoJSONSeq");
        Assert.IsNotNull(pmtiles, "No PMTiles driver in this GDAL build.");
        Assert.IsNotNull(vectorTiles, "No MVT driver in this GDAL build.");
        Assert.IsNotNull(geoJsonSequence, "No GeoJSONSeq driver in this GDAL build.");
        Assert.IsTrue(pmtiles.TestCapability("CreateDataSource"), "This GDAL build can read PMTiles but not write them.");
    }

    [TestMethod]
    public async Task Staging_WritesOneValidGeoJsonFeaturePerLine()
    {
        var path = await StageAsync(3);

        var lines = (await File.ReadAllLinesAsync(path, Encoding.UTF8)).Where(l => l.Length > 0).ToList();
        Assert.AreEqual(3, lines.Count);
        using var first = JsonDocument.Parse(lines[0]);
        var root = first.RootElement;
        Assert.AreEqual("Feature", root.GetProperty("type").GetString());
        Assert.AreEqual(1000, root.GetProperty("id").GetInt64(), "The record id is also the GeoJSON feature id.");
        Assert.AreEqual(1000, root.GetProperty("properties").GetProperty("ParcelID").GetInt32());
        Assert.AreEqual("123-45-000", root.GetProperty("properties").GetProperty("ParcelNumber").GetString());
        Assert.AreEqual(JsonValueKind.Null, root.GetProperty("properties").GetProperty("ParcelAddress").ValueKind);
        Assert.AreEqual("Polygon", root.GetProperty("geometry").GetProperty("type").GetString());
        var firstCoordinate = root.GetProperty("geometry").GetProperty("coordinates")[0][0];
        Assert.AreEqual(-117.87, firstCoordinate[0].GetDouble(), 1e-6, "Coordinates are longitude first.");
        Assert.AreEqual(33.745, firstCoordinate[1].GetDouble(), 1e-6);
    }

    [TestMethod]
    public async Task GeoJsonToPmtiles_BuildsAnArchiveHoldingTheLayerAndOnlyTheNamedAttributes()
    {
        var staged = await StageAsync(25);
        var pmtiles = Path.Combine(_folder, "parcels.pmtiles");

        GdalVectorOperations.GeoJsonToPmtiles(staged, pmtiles, nameof(MapLayerKey.Parcels), ["ParcelID", "ParcelNumber"], minZoom: 12, maxZoom: 16);

        Assert.IsTrue(new FileInfo(pmtiles).Length > 0);
        var header = new byte[7];
        await using (var file = File.OpenRead(pmtiles))
        {
            await file.ReadExactlyAsync(header);
        }

        Assert.AreEqual("PMTiles", Encoding.ASCII.GetString(header), "A PMTiles archive starts with its magic bytes.");

        using var dataset = OSGeo.GDAL.Gdal.OpenEx(pmtiles, (uint)(OSGeo.GDAL.GdalConst.OF_VECTOR | OSGeo.GDAL.GdalConst.OF_READONLY), null, null, null);
        Assert.IsNotNull(dataset, "GDAL could not reopen the archive it wrote.");
        Assert.AreEqual(1, dataset.GetLayerCount());
        using var layer = dataset.GetLayer(0);
        Assert.AreEqual(nameof(MapLayerKey.Parcels), layer.GetName());
        using var definition = layer.GetLayerDefn();
        var fields = Enumerable.Range(0, definition.GetFieldCount()).Select(i =>
        {
            using var field = definition.GetFieldDefn(i);
            return field.GetName();
        }).ToList();
        CollectionAssert.Contains(fields, "ParcelID");
        CollectionAssert.Contains(fields, "ParcelNumber");
        CollectionAssert.DoesNotContain(fields, "ParcelAddress", "An attribute that wasn't asked for must not be in the tiles.");

        var ids = new HashSet<long>();
        layer.ResetReading();
        while (layer.GetNextFeature() is { } feature)
        {
            using (feature)
            {
                ids.Add(feature.GetFieldAsInteger64("ParcelID"));
            }
        }

        Assert.AreEqual(25, ids.Count, "Every staged parcel is in the archive at its highest zoom.");
    }

    [TestMethod]
    public async Task GeoJsonToPmtiles_ReplacesAnExistingFile()
    {
        var staged = await StageAsync(2);
        var pmtiles = Path.Combine(_folder, "parcels.pmtiles");
        await File.WriteAllTextAsync(pmtiles, "left over from an earlier build");

        GdalVectorOperations.GeoJsonToPmtiles(staged, pmtiles, nameof(MapLayerKey.Parcels), ["ParcelID"], 12, 14);

        var header = new byte[7];
        await using var file = File.OpenRead(pmtiles);
        await file.ReadExactlyAsync(header);
        Assert.AreEqual("PMTiles", Encoding.ASCII.GetString(header));
    }

    [TestMethod]
    [DataRow("Parcels; drop", "ParcelID", DisplayName = "a layer name that isn't a plain identifier")]
    [DataRow("Parcels", "ParcelID\" FROM x --", DisplayName = "an attribute that isn't a plain identifier")]
    public async Task GeoJsonToPmtiles_RefusesNamesThatArentPlainIdentifiers(string layerName, string attribute)
    {
        var staged = await StageAsync(1);

        Assert.Throws<Exception>(() =>
            GdalVectorOperations.GeoJsonToPmtiles(staged, Path.Combine(_folder, "x.pmtiles"), layerName, [attribute], 12, 14));
    }
}
