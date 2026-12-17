using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO.VectorTiles.Mapbox;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;

namespace Neptune.Tests;

/// <summary>
/// NPT-1165 requirement 29: the land use blocks of a user limited to some jurisdictions are cut from the
/// layer's PMTiles file, read here one tile at a time. The archives are written by the tests, to the spec.
/// </summary>
[TestClass]
public class MapLayerPmtilesReaderTests
{
    private const long Version = 7;
    private const int Z = 14;
    private string _folder = null!;

    [TestInitialize]
    public void MakeFolder() => _folder = Path.Combine(Path.GetTempPath(), "neptune-pmtiles-reader-tests", Guid.NewGuid().ToString("N"));

    [TestCleanup]
    public void RemoveFolder()
    {
        if (System.IO.Directory.Exists(_folder))
        {
            System.IO.Directory.Delete(_folder, recursive: true);
        }
    }

    [TestMethod]
    public void TileIDs_FollowTheSpecsHilbertCurve()
    {
        // From the PMTiles specification's own tests.
        Assert.AreEqual(0UL, MapLayerPmtilesReader.TileID(0, 0, 0));
        Assert.AreEqual(1UL, MapLayerPmtilesReader.TileID(1, 0, 0));
        Assert.AreEqual(2UL, MapLayerPmtilesReader.TileID(1, 0, 1));
        Assert.AreEqual(3UL, MapLayerPmtilesReader.TileID(1, 1, 1));
        Assert.AreEqual(4UL, MapLayerPmtilesReader.TileID(1, 1, 0));
        Assert.AreEqual(5UL, MapLayerPmtilesReader.TileID(2, 0, 0));
        Assert.AreEqual(19078479UL, MapLayerPmtilesReader.TileID(12, 3423, 1763));
    }

    // ---- writing an archive ----

    private static byte[] Gzip(byte[] bytes)
    {
        using var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Fastest, leaveOpen: true))
        {
            gzip.Write(bytes);
        }

        return output.ToArray();
    }

    private static void Varint(List<byte> into, ulong value)
    {
        while (value >= 0x80)
        {
            into.Add((byte)(value | 0x80));
            value >>= 7;
        }

        into.Add((byte)value);
    }

    private static byte[] Directory(IReadOnlyList<MapLayerPmtilesReader.Entry> entries)
    {
        var bytes = new List<byte>();
        Varint(bytes, (ulong)entries.Count);
        ulong last = 0;
        foreach (var entry in entries)
        {
            Varint(bytes, entry.TileID - last);
            last = entry.TileID;
        }

        entries.ToList().ForEach(e => Varint(bytes, e.RunLength));
        entries.ToList().ForEach(e => Varint(bytes, e.Length));
        entries.ToList().ForEach(e => Varint(bytes, e.Offset + 1));
        return Gzip(bytes.ToArray());
    }

    /// <summary>An archive holding one tile, gzipped, for the endpoint tests.</summary>
    internal static byte[] OneTileArchive(int z, int x, int y, byte[] tile)
    {
        var data = Gzip(tile);
        var root = Directory([new MapLayerPmtilesReader.Entry(MapLayerPmtilesReader.TileID(z, x, y), 0, (uint)data.Length, 1)]);
        return Header(root.Length, 0, data.Length, minZoom: 0, maxZoom: 22).Concat(root).Concat(data).ToArray();
    }

    private static byte[] Header(int rootLength, int leafLength, int dataLength, byte minZoom = 10, byte maxZoom = 16)
    {
        var header = new byte[127];
        Encoding.ASCII.GetBytes("PMTiles").CopyTo(header, 0);
        header[7] = 3;
        void Put(int at, ulong value) => BitConverter.GetBytes(value).CopyTo(header, at);
        Put(8, 127);
        Put(16, (ulong)rootLength);
        Put(40, (ulong)(127 + rootLength));
        Put(48, (ulong)leafLength);
        Put(56, (ulong)(127 + rootLength + leafLength));
        Put(64, (ulong)dataLength);
        header[97] = 2; // directories gzipped
        header[98] = 2; // tiles gzipped
        header[99] = 1; // vector tiles
        header[100] = minZoom;
        header[101] = maxZoom;
        return header;
    }

    /// <summary>An archive with <paramref name="rootTile"/> (run over <paramref name="runLength"/> tile ids) in the root directory and <paramref name="leafTile"/> behind a leaf directory.</summary>
    private static byte[] Archive(ulong rootTile, uint runLength, byte[] rootContent, ulong leafTile, byte[] leafContent)
    {
        var first = Gzip(rootContent);
        var second = Gzip(leafContent);
        var data = first.Concat(second).ToArray();
        var leaf = Directory([new MapLayerPmtilesReader.Entry(leafTile, (ulong)first.Length, (uint)second.Length, 1)]);
        var root = Directory(
        [
            new MapLayerPmtilesReader.Entry(rootTile, 0, (uint)first.Length, runLength),
            new MapLayerPmtilesReader.Entry(leafTile, 0, (uint)leaf.Length, 0),
        ]);

        return Header(root.Length, leaf.Length, data.Length).Concat(root).Concat(leaf).Concat(data).ToArray();
    }

    private async Task<MapLayerPmtilesReader> ReaderOverAsync(byte[] archive)
    {
        var store = new FolderMapLayerFileStore(_folder);
        using var content = new MemoryStream(archive);
        await store.WriteAsync(MapLayerKey.LandUseBlocks, Version, content, CancellationToken.None);
        return new MapLayerPmtilesReader(store);
    }

    private static (int X, int Y) TileWithID(ulong id, int nearX, int nearY)
    {
        for (var x = nearX - 2; x <= nearX + 2; x++)
        for (var y = nearY - 2; y <= nearY + 2; y++)
        {
            if (MapLayerPmtilesReader.TileID(Z, x, y) == id)
            {
                return (x, y);
            }
        }

        throw new InvalidOperationException("No neighbouring tile has that id.");
    }

    /// <summary>A nearby tile further along the curve than the tile after <paramref name="id"/>, for a leaf directory.</summary>
    private static (ulong ID, int X, int Y) ALaterTile(ulong id, int nearX, int nearY)
    {
        var candidates = from x in Enumerable.Range(nearX - 8, 17)
            from y in Enumerable.Range(nearY - 8, 17)
            let tileID = MapLayerPmtilesReader.TileID(Z, x, y)
            where tileID > id + 1
            orderby tileID
            select (tileID, x, y);
        return candidates.First();
    }

    [TestMethod]
    public async Task ATile_IsReadFromTheRootDirectory_ARun_AndALeafDirectory()
    {
        const int x = 2829, y = 6548;
        var rootTile = MapLayerPmtilesReader.TileID(Z, x, y);
        var (leafTile, leafX, leafY) = ALaterTile(rootTile, x, y);
        using var reader = await ReaderOverAsync(Archive(rootTile, 2, [1, 2, 3], leafTile, [9, 8]));

        CollectionAssert.AreEqual(new byte[] { 1, 2, 3 }, await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, x, y, CancellationToken.None));

        var (runX, runY) = TileWithID(rootTile + 1, x, y);
        CollectionAssert.AreEqual(new byte[] { 1, 2, 3 }, await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, runX, runY, CancellationToken.None),
            "The next tile id is in the same run.");

        CollectionAssert.AreEqual(new byte[] { 9, 8 }, await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, leafX, leafY, CancellationToken.None));
        // Read again, with the directories already in memory.
        CollectionAssert.AreEqual(new byte[] { 9, 8 }, await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, leafX, leafY, CancellationToken.None));
    }

    [TestMethod]
    public async Task NoTile_IsNull()
    {
        const int x = 2829, y = 6548;
        var rootTile = MapLayerPmtilesReader.TileID(Z, x, y);
        using var reader = await ReaderOverAsync(Archive(rootTile, 1, [1], ALaterTile(rootTile, x, y).ID, [2]));

        var (afterRunX, afterRunY) = TileWithID(rootTile + 1, x, y);
        Assert.IsNull(await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, afterRunX, afterRunY, CancellationToken.None), "Past the run.");
        Assert.IsNull(await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, 17, 0, 0, CancellationToken.None), "Above the file's zooms.");
        Assert.IsNull(await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, 3, 1, 3, CancellationToken.None), "Below them.");
        Assert.IsNull(await reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version + 1, Z, x, y, CancellationToken.None), "No file for that version.");
    }

    [TestMethod]
    public void AHostWithNoFileStore_StillPassesTheStartupCheck()
    {
        // The external API serves only the OGC endpoints and registers no file store. Development checks every
        // registration when the app is built, so the reader must not need one until it is asked for.
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddMemoryCache();
        services.AddMapLayers(o => o.ConnectionString = "Server=unused");

        using var provider = services.BuildServiceProvider(new ServiceProviderOptions { ValidateOnBuild = true, ValidateScopes = true });
        Assert.IsNotNull(provider.GetRequiredService<MapLayerReader>());
    }

    [TestMethod]
    public async Task NotAPmtilesFile_IsAnError()
    {
        using var reader = await ReaderOverAsync(Enumerable.Repeat((byte)7, 200).ToArray());
        await Assert.ThrowsExactlyAsync<InvalidDataException>(() => reader.ReadTileAsync(MapLayerKey.LandUseBlocks, Version, Z, 0, 0, CancellationToken.None));
    }

    // ---- cutting a tile ----

    private static IFeature Block(int landUseBlockID, int jurisdictionID, Envelope tile, double inset, string landUse = "Residential")
    {
        var factory = new GeometryFactory(new PrecisionModel(), 4326);
        var box = new Envelope(tile.MinX + tile.Width * inset, tile.MinX + tile.Width * (inset + 0.3), tile.MinY + tile.Height * 0.2, tile.MinY + tile.Height * 0.6);
        return new Feature(factory.ToGeometry(box), new AttributesTable
        {
            { "LandUseBlockID", landUseBlockID },
            { "StormwaterJurisdictionID", jurisdictionID },
            { "LandUse", landUse },
            { VectorTileEncoder.FeatureIDAttribute, landUseBlockID },
        });
    }

    private static List<IFeature> Decode(byte[] tile, int x, int y)
    {
        using var stream = new MemoryStream(tile);
        return new MapboxTileReader().Read(stream, new NetTopologySuite.IO.VectorTiles.Tiles.Tile(x, y, Z), VectorTileEncoder.FeatureIDAttribute)
            .Layers.SelectMany(l => l.Features).ToList();
    }

    [TestMethod]
    public void ACutTile_KeepsOnlyTheKeptFeatures_WithTheirAttributesAndShapes()
    {
        const int x = 2829, y = 6548;
        var envelope = VectorTileEncoder.TileEnvelope(Z, x, y);
        var whole = VectorTileEncoder.Encode(Z, x, y, "LandUseBlocks", [Block(11, 1, envelope, 0.1), Block(22, 2, envelope, 0.5)]);

        var cut = MapLayerPmtilesReader.Cut(whole, "LandUseBlocks", a => Convert.ToInt32(a["StormwaterJurisdictionID"]) == 1);

        var kept = Decode(cut, x, y);
        Assert.AreEqual(1, kept.Count);
        Assert.AreEqual(11, Convert.ToInt32(kept[0].Attributes["LandUseBlockID"]));
        Assert.AreEqual(1, Convert.ToInt32(kept[0].Attributes["StormwaterJurisdictionID"]));
        var original = Decode(whole, x, y).Single(f => Convert.ToInt32(f.Attributes["LandUseBlockID"]) == 11);
        Assert.IsTrue(original.Geometry.EqualsExact(kept[0].Geometry, 1e-9), "The shape comes through unchanged.");

        Assert.AreEqual(0, MapLayerPmtilesReader.Cut(whole, "LandUseBlocks", _ => false).Length, "Nothing kept, an empty tile.");
        Assert.AreEqual(0, MapLayerPmtilesReader.Cut(whole, "SomethingElse", _ => true).Length, "Only the layer's own features.");
        CollectionAssert.AreEqual(whole, MapLayerPmtilesReader.Cut(whole, "LandUseBlocks", _ => true), "Everything kept, the tile as it was.");
    }

    [TestMethod]
    public void ACutTile_HoldsNothingOfALeftOutFeature()
    {
        // A layer's keys and values are shared by its features. Ones only a left-out feature used would still
        // be in the tile's bytes, where a map shows nothing of them but anyone reading the tile can see them.
        const int x = 2829, y = 6548;
        var envelope = VectorTileEncoder.TileEnvelope(Z, x, y);
        var whole = VectorTileEncoder.Encode(Z, x, y, "LandUseBlocks",
        [
            Block(11, 1, envelope, 0.1, "Kept land use"),
            Block(22, 2, envelope, 0.5, "Left-out land use"),
            Block(33, 1, envelope, 0.3, "Kept land use"),
        ]);
        Assert.IsTrue(Encoding.UTF8.GetString(whole).Contains("Left-out land use"));

        var cut = MapLayerPmtilesReader.Cut(whole, "LandUseBlocks", a => Convert.ToInt32(a["StormwaterJurisdictionID"]) == 1);

        Assert.IsFalse(Encoding.UTF8.GetString(cut).Contains("Left-out land use"));
        var kept = Decode(cut, x, y);
        CollectionAssert.AreEquivalent(new[] { 11, 33 }, kept.Select(f => Convert.ToInt32(f.Attributes["LandUseBlockID"])).ToList());
        Assert.IsTrue(kept.All(f => (string)f.Attributes["LandUse"] == "Kept land use" && Convert.ToInt32(f.Attributes["StormwaterJurisdictionID"]) == 1));
        var originals = Decode(whole, x, y).ToDictionary(f => Convert.ToInt32(f.Attributes["LandUseBlockID"]));
        Assert.IsTrue(kept.All(f => originals[Convert.ToInt32(f.Attributes["LandUseBlockID"])].Geometry.EqualsExact(f.Geometry, 1e-9)));
        Assert.AreEqual(kept.Count, Decode(MapLayerPmtilesReader.Cut(cut, "LandUseBlocks", _ => true), x, y).Count, "A cut tile reads as a tile.");
    }
}
