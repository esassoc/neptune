using System.Buffers.Binary;
using System.IO.Compression;
using Microsoft.Extensions.Caching.Memory;
using System.Text;
using NetTopologySuite.Features;
using Neptune.MapLayers.Layers;

namespace Neptune.MapLayers.Kit;

/// <summary>
/// Reads single tiles out of a layer's built PMTiles file (spec version 3,
/// https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md), the way the map's PMTiles reader does in
/// the browser: the header, a directory or two, then the tile, each by its byte range.
///
/// For a layer limited by caller, whose file holds every row and so goes only to callers who may read every
/// row: everyone else's tiles are cut from the file's tiles (<see cref="MapLayerScope.KeepsFeature"/>), which
/// is as quick as the file and much quicker than building them from the database. A file's header and
/// directories never change, so they are kept in memory per layer and version.
/// </summary>
public sealed class MapLayerPmtilesReader(IMapLayerFileStore fileStore) : IDisposable
{
    private const int HeaderLength = 127;
    private const ushort Magic = 0x4D50; // "PM", read little-endian
    private const int MaxDirectoryDepth = 4;

    private readonly MemoryCache _directories = new(new MemoryCacheOptions { SizeLimit = 32L * 1024 * 1024 });

    public sealed record Header(
        ulong RootDirectoryOffset, ulong RootDirectoryLength, ulong LeafDirectoriesOffset, ulong TileDataOffset,
        byte InternalCompression, byte TileCompression, byte TileType, byte MinZoom, byte MaxZoom);

    public readonly record struct Entry(ulong TileID, ulong Offset, uint Length, uint RunLength);

    private const byte CompressionNone = 1;
    private const byte CompressionGzip = 2;

    /// <summary>
    /// The tile's bytes, uncompressed, or null when the file has no tile there. Null too when the layer has no
    /// file for <paramref name="version"/>.
    /// </summary>
    public async Task<byte[]?> ReadTileAsync(MapLayerKey key, long version, int z, int x, int y, CancellationToken cancellationToken)
    {
        var file = await fileStore.OpenReadAsync(key, version, cancellationToken);
        if (file == null)
        {
            return null;
        }

        await using var stream = file.Content;
        var cachePrefix = $"{key}|{version}|";
        var (header, root) = await _directories.GetOrCreateAsync(cachePrefix + "root", async entry =>
        {
            var start = await ReadRangeAsync(stream, 0, HeaderLength, cancellationToken);
            var read = ParseHeader(start);
            var directory = ParseDirectory(Decompress(await ReadRangeAsync(stream, read.RootDirectoryOffset, read.RootDirectoryLength, cancellationToken),
                read.InternalCompression));
            entry.Size = HeaderLength + directory.Length * 24L;
            return (read, directory);
        });

        if (z < header.MinZoom || z > header.MaxZoom)
        {
            return null;
        }

        var tileID = TileID(z, x, y);
        var directory = root;
        for (var depth = 0; depth < MaxDirectoryDepth; depth++)
        {
            if (FindTile(directory, tileID) is not { } found)
            {
                return null;
            }

            if (found.RunLength > 0)
            {
                return Decompress(await ReadRangeAsync(stream, header.TileDataOffset + found.Offset, found.Length, cancellationToken), header.TileCompression);
            }

            var leafOffset = header.LeafDirectoriesOffset + found.Offset;
            directory = (await _directories.GetOrCreateAsync($"{cachePrefix}{leafOffset}", async entry =>
            {
                var leaf = ParseDirectory(Decompress(await ReadRangeAsync(stream, leafOffset, found.Length, cancellationToken), header.InternalCompression));
                entry.Size = leaf.Length * 24L;
                return leaf;
            }))!;
        }

        throw new InvalidDataException($"{key} version {version}: PMTiles directories nested deeper than {MaxDirectoryDepth}.");
    }

    /// <summary>
    /// A vector tile with only the features of <paramref name="layerName"/> that <paramref name="keepsFeature"/>
    /// keeps, judged by their attributes; empty when none is kept. The kept features' bytes are copied as they
    /// are, so the shapes are exactly the file's: nothing is decoded but the attributes, and nothing re-encoded.
    /// </summary>
    public static byte[] Cut(byte[] tile, string layerName, Func<IAttributesTable, bool> keepsFeature)
    {
        using var output = new MemoryStream();
        foreach (var field in Fields(tile, 0, tile.Length))
        {
            // A tile holds only layers (field 3); another layer of the file is left out.
            if (field.Number != 3 || field.WireType != 2 || LayerName(tile, field) != layerName)
            {
                continue;
            }

            var layer = CutLayer(tile, field, keepsFeature);
            if (layer != null)
            {
                WriteVarint(output, (3 << 3) | 2);
                WriteVarint(output, (ulong)layer.Length);
                output.Write(layer);
            }
        }

        return output.ToArray();
    }

    /// <summary>One field of a protocol buffer message: its number, wire type, where it starts, and where its payload starts and ends.</summary>
    private readonly record struct Field(int Number, int WireType, int Start, int PayloadStart, int End, ulong Varint);

    private static IEnumerable<Field> Fields(byte[] bytes, int start, int end)
    {
        var position = start;
        while (position < end)
        {
            var fieldStart = position;
            var key = ReadVarint(bytes, ref position);
            var number = (int)(key >> 3);
            var wireType = (int)(key & 7);
            ulong varint = 0;
            int payloadStart;
            switch (wireType)
            {
                case 0:
                    payloadStart = position;
                    varint = ReadVarint(bytes, ref position);
                    break;
                case 1:
                    payloadStart = position;
                    position += 8;
                    break;
                case 2:
                    var length = checked((int)ReadVarint(bytes, ref position));
                    payloadStart = position;
                    position += length;
                    break;
                case 5:
                    payloadStart = position;
                    position += 4;
                    break;
                default:
                    throw new InvalidDataException($"Unexpected protocol buffer wire type {wireType} in a vector tile.");
            }

            if (position > end)
            {
                throw new InvalidDataException("A vector tile field runs past its message.");
            }

            yield return new Field(number, wireType, fieldStart, payloadStart, position, varint);
        }
    }

    private static string? LayerName(byte[] tile, Field layer) =>
        Fields(tile, layer.PayloadStart, layer.End).Where(f => f.Number == 1 && f.WireType == 2)
            .Select(f => Encoding.UTF8.GetString(tile, f.PayloadStart, f.End - f.PayloadStart)).FirstOrDefault();

    /// <summary>
    /// The layer message with only the kept features, or null when none is kept. The layer's keys and values
    /// are shared by its features, so they are rebuilt from what the kept features use: a left-out feature's
    /// values (its id, its jurisdiction) must not stay in the tile, even where no feature points at them.
    /// </summary>
    private static byte[]? CutLayer(byte[] tile, Field layer, Func<IAttributesTable, bool> keepsFeature)
    {
        var fields = Fields(tile, layer.PayloadStart, layer.End).ToList();
        var keyFields = fields.Where(f => f.Number == 3 && f.WireType == 2).ToList();
        var valueFields = fields.Where(f => f.Number == 4 && f.WireType == 2).ToList();
        var keys = keyFields.Select(f => Encoding.UTF8.GetString(tile, f.PayloadStart, f.End - f.PayloadStart)).ToList();
        var values = valueFields.Select(f => Value(tile, f)).ToList();

        var features = fields.Where(f => f.Number == 2 && f.WireType == 2)
            .Select(f => (Field: f, Tags: Tags(tile, f)))
            .Select(f => (f.Field, f.Tags, Kept: keepsFeature(Attributes(f.Tags, keys, values))))
            .ToDictionary(f => f.Field.Start);
        if (!features.Values.Any(f => f.Kept))
        {
            return null;
        }

        if (features.Values.All(f => f.Kept))
        {
            return tile[layer.PayloadStart..layer.End];
        }

        // Old index to new, numbered in the order the kept features first use them.
        var keyIndexes = new Dictionary<int, int>();
        var valueIndexes = new Dictionary<int, int>();
        using var output = new MemoryStream();
        foreach (var field in fields)
        {
            if (features.TryGetValue(field.Start, out var feature) && field.Number == 2)
            {
                if (feature.Kept)
                {
                    WriteFeature(output, tile, field, feature.Tags, keys.Count, values.Count, keyIndexes, valueIndexes);
                }
            }
            else if (field.WireType != 2 || field.Number is not (3 or 4))
            {
                output.Write(tile, field.Start, field.End - field.Start);
            }
        }

        foreach (var index in keyIndexes.OrderBy(x => x.Value).Select(x => x.Key))
        {
            output.Write(tile, keyFields[index].Start, keyFields[index].End - keyFields[index].Start);
        }

        foreach (var index in valueIndexes.OrderBy(x => x.Value).Select(x => x.Key))
        {
            output.Write(tile, valueFields[index].Start, valueFields[index].End - valueFields[index].Start);
        }

        return output.ToArray();
    }

    /// <summary>A kept feature as it was, but for its tags, which point at the rebuilt keys and values.</summary>
    private static void WriteFeature(Stream output, byte[] tile, Field feature, List<int> tags, int keyCount, int valueCount,
        Dictionary<int, int> keyIndexes, Dictionary<int, int> valueIndexes)
    {
        static int NewIndex(Dictionary<int, int> indexes, int oldIndex)
        {
            if (!indexes.TryGetValue(oldIndex, out var newIndex))
            {
                newIndex = indexes.Count;
                indexes[oldIndex] = newIndex;
            }

            return newIndex;
        }

        using var body = new MemoryStream();
        var tagsWritten = false;
        foreach (var field in Fields(tile, feature.PayloadStart, feature.End))
        {
            if (field.Number != 2)
            {
                body.Write(tile, field.Start, field.End - field.Start);
                continue;
            }

            if (tagsWritten)
            {
                continue;
            }

            tagsWritten = true;
            using var packed = new MemoryStream();
            for (var i = 0; i + 1 < tags.Count; i += 2)
            {
                if (tags[i] < keyCount && tags[i + 1] < valueCount)
                {
                    WriteVarint(packed, (ulong)NewIndex(keyIndexes, tags[i]));
                    WriteVarint(packed, (ulong)NewIndex(valueIndexes, tags[i + 1]));
                }
            }

            WriteVarint(body, (2 << 3) | 2);
            WriteVarint(body, (ulong)packed.Length);
            packed.WriteTo(body);
        }

        WriteVarint(output, (2 << 3) | 2);
        WriteVarint(output, (ulong)body.Length);
        body.WriteTo(output);
    }

    /// <summary>A feature's tags: pairs of indexes into the layer's keys and values.</summary>
    private static List<int> Tags(byte[] tile, Field feature)
    {
        var tags = new List<int>();
        foreach (var field in Fields(tile, feature.PayloadStart, feature.End).Where(f => f.Number == 2))
        {
            if (field.WireType == 2)
            {
                var position = field.PayloadStart;
                while (position < field.End)
                {
                    tags.Add(checked((int)ReadVarint(tile, ref position)));
                }
            }
            else if (field.WireType == 0)
            {
                tags.Add(checked((int)field.Varint));
            }
        }

        return tags;
    }

    /// <summary>A feature's attributes, from its tags.</summary>
    private static AttributesTable Attributes(List<int> tags, List<string> keys, List<object?> values)
    {
        var attributes = new AttributesTable();
        for (var i = 0; i + 1 < tags.Count; i += 2)
        {
            if (tags[i] < keys.Count && tags[i + 1] < values.Count && !attributes.Exists(keys[tags[i]]))
            {
                attributes.Add(keys[tags[i]], values[tags[i + 1]]);
            }
        }

        return attributes;
    }

    private static object? Value(byte[] tile, Field value)
    {
        foreach (var field in Fields(tile, value.PayloadStart, value.End))
        {
            switch (field.Number)
            {
                case 1:
                    return Encoding.UTF8.GetString(tile, field.PayloadStart, field.End - field.PayloadStart);
                case 2:
                    return BinaryPrimitives.ReadSingleLittleEndian(tile.AsSpan(field.PayloadStart, 4));
                case 3:
                    return BinaryPrimitives.ReadDoubleLittleEndian(tile.AsSpan(field.PayloadStart, 8));
                case 4:
                    return (long)field.Varint;
                case 5:
                    return field.Varint;
                case 6:
                    return (long)(field.Varint >> 1) ^ -(long)(field.Varint & 1);
                case 7:
                    return field.Varint != 0;
            }
        }

        return null;
    }

    private static void WriteVarint(Stream stream, ulong value)
    {
        while (value >= 0x80)
        {
            stream.WriteByte((byte)(value | 0x80));
            value >>= 7;
        }

        stream.WriteByte((byte)value);
    }

    public static Header ParseHeader(byte[] bytes)
    {
        if (bytes.Length < HeaderLength || BinaryPrimitives.ReadUInt16LittleEndian(bytes) != Magic)
        {
            throw new InvalidDataException("Not a PMTiles file.");
        }

        if (bytes[7] != 3)
        {
            throw new InvalidDataException($"PMTiles spec version {bytes[7]} is not supported; only version 3.");
        }

        ulong At(int offset) => BinaryPrimitives.ReadUInt64LittleEndian(bytes.AsSpan(offset, 8));
        return new Header(At(8), At(16), At(40), At(56), bytes[97], bytes[98], bytes[99], bytes[100], bytes[101]);
    }

    public static Entry[] ParseDirectory(byte[] bytes)
    {
        var position = 0;
        ulong Next() => ReadVarint(bytes, ref position);

        var count = checked((int)Next());
        var entries = new Entry[count];
        ulong lastID = 0;
        for (var i = 0; i < count; i++)
        {
            lastID += Next();
            entries[i] = entries[i] with { TileID = lastID };
        }

        for (var i = 0; i < count; i++)
        {
            entries[i] = entries[i] with { RunLength = checked((uint)Next()) };
        }

        for (var i = 0; i < count; i++)
        {
            entries[i] = entries[i] with { Length = checked((uint)Next()) };
        }

        for (var i = 0; i < count; i++)
        {
            var value = Next();
            // Zero means "right after the previous entry's data".
            entries[i] = entries[i] with { Offset = value == 0 && i > 0 ? entries[i - 1].Offset + entries[i - 1].Length : value - 1 };
        }

        return entries;
    }

    /// <summary>The entry for a tile: its own, or the run or leaf directory that covers it.</summary>
    public static Entry? FindTile(Entry[] entries, ulong tileID)
    {
        int low = 0, high = entries.Length - 1;
        while (low <= high)
        {
            var middle = (low + high) >> 1;
            var comparison = tileID.CompareTo(entries[middle].TileID);
            if (comparison > 0)
            {
                low = middle + 1;
            }
            else if (comparison < 0)
            {
                high = middle - 1;
            }
            else
            {
                return entries[middle];
            }
        }

        // A run of identical tiles starting before the tile, or a leaf directory (run length 0) covering it.
        if (high >= 0 && (entries[high].RunLength == 0 || tileID - entries[high].TileID < entries[high].RunLength))
        {
            return entries[high];
        }

        return null;
    }

    /// <summary>A tile's position along the Hilbert curve that orders a PMTiles file, counted across all lower zooms.</summary>
    public static ulong TileID(int z, int x, int y)
    {
        if (z is < 0 or > 26)
        {
            throw new ArgumentOutOfRangeException(nameof(z), "PMTiles tile ids are defined up to zoom 26.");
        }

        var side = 1UL << z;
        var id = (side * side - 1) / 3;
        ulong tx = (ulong)x, ty = (ulong)y;
        var power = z - 1;
        for (var s = side >> 1; s > 0; s >>= 1, power--)
        {
            var rx = tx & s;
            var ry = ty & s;
            id += ((3 * rx) ^ ry) * (1UL << power);
            if (ry == 0)
            {
                if (rx != 0)
                {
                    tx = s - 1 - tx;
                    ty = s - 1 - ty;
                }

                (tx, ty) = (ty, tx);
            }
        }

        return id;
    }

    private static ulong ReadVarint(byte[] bytes, ref int position)
    {
        ulong value = 0;
        for (var shift = 0; shift < 64; shift += 7)
        {
            var b = bytes[position++];
            value |= (ulong)(b & 0x7F) << shift;
            if (b < 0x80)
            {
                return value;
            }
        }

        throw new InvalidDataException("A PMTiles varint is longer than ten bytes.");
    }

    private static byte[] Decompress(byte[] bytes, byte compression)
    {
        switch (compression)
        {
            case CompressionNone or 0:
                return bytes;
            case CompressionGzip:
                using (var input = new GZipStream(new MemoryStream(bytes), CompressionMode.Decompress))
                using (var output = new MemoryStream())
                {
                    input.CopyTo(output);
                    return output.ToArray();
                }
            default:
                throw new InvalidDataException($"PMTiles compression {compression} is not supported.");
        }
    }

    private static async Task<byte[]> ReadRangeAsync(Stream stream, ulong offset, ulong length, CancellationToken cancellationToken)
    {
        stream.Seek(checked((long)offset), SeekOrigin.Begin);
        var buffer = new byte[checked((int)length)];
        await stream.ReadExactlyAsync(buffer, cancellationToken);
        return buffer;
    }

    public void Dispose() => _directories.Dispose();
}
