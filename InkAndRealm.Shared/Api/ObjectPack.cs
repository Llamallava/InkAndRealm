using System.Buffers.Binary;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Api;

// A compact binary form of a snapshot's placed objects. Big maps hold tens of thousands of them,
// and parsing their JSON text (GUIDs, floats) in the WebAssembly interpreter took ~4 s for 20k.
// The browser parses the JSON natively instead and packs the objects with this layout
// (ts/src/shared/objectPack.ts writes it; the shared fixture keeps both sides byte for byte):
//
//   "IRO1"                      magic
//   uint32  count               objects
//   uint32  stringCount         then each: uint16 byteLength, UTF-8 bytes
//   zero padding to a multiple of 4
//   count × 64-byte records (ObjectRecord), little-endian:
//     0  id        16 bytes in .NET's Guid layout (Guid.ToByteArray: the first three groups
//                  little-endian, the last eight bytes in text order)
//    16  layerId   16 bytes, likewise
//    32  assetType uint16 string index
//    34  style     uint16 string index
//    36  variant   uint16 string index
//    38  flags     uint8 (bit 0: mirrorX)
//    39  reserved  uint8 (0)
//    40  assetVersion int32
//    44  x, y, size, rotation  float32 × 4
//    60  seed      int32
public static class ObjectPack
{
    // One record as it lies in the pack; read with a single MemoryMarshal.Cast, which the
    // interpreter does far faster than field-by-field decoding.
    [StructLayout(LayoutKind.Sequential)]
    private struct ObjectRecord
    {
        public Guid Id;
        public Guid LayerId;
        public ushort AssetType;
        public ushort Style;
        public ushort Variant;
        public byte Flags;
        public byte Reserved;
        public int AssetVersion;
        public float X;
        public float Y;
        public float Size;
        public float Rotation;
        public int Seed;
    }

    public const int RecordBytes = 64;
    private static ReadOnlySpan<byte> Magic => "IRO1"u8;

    public static byte[] Write(IReadOnlyList<PlacedObject> objects)
    {
        var strings = new List<string>();
        var index = new Dictionary<string, ushort>(StringComparer.Ordinal);
        ushort Intern(string value)
        {
            if (index.TryGetValue(value, out var i)) return i;
            if (strings.Count > ushort.MaxValue) throw new InvalidOperationException("Too many distinct asset strings.");
            i = (ushort)strings.Count;
            strings.Add(value);
            index[value] = i;
            return i;
        }

        var refs = new (ushort Type, ushort Style, ushort Variant)[objects.Count];
        for (var i = 0; i < objects.Count; i++)
            refs[i] = (Intern(objects[i].AssetType), Intern(objects[i].Style), Intern(objects[i].Variant));

        var encoded = strings.Select(Encoding.UTF8.GetBytes).ToArray();
        var head = 12 + encoded.Sum(s => 2 + s.Length);
        var start = Align4(head);
        var bytes = new byte[start + objects.Count * RecordBytes];
        var span = bytes.AsSpan();
        Magic.CopyTo(span);
        BinaryPrimitives.WriteUInt32LittleEndian(span[4..], (uint)objects.Count);
        BinaryPrimitives.WriteUInt32LittleEndian(span[8..], (uint)strings.Count);
        var at = 12;
        foreach (var s in encoded)
        {
            if (s.Length > ushort.MaxValue) throw new InvalidOperationException("Asset string too long.");
            BinaryPrimitives.WriteUInt16LittleEndian(span[at..], (ushort)s.Length);
            s.CopyTo(span[(at + 2)..]);
            at += 2 + s.Length;
        }

        EnsureLittleEndian();
        var records = MemoryMarshal.Cast<byte, ObjectRecord>(span[start..]);
        for (var i = 0; i < objects.Count; i++)
        {
            var o = objects[i];
            records[i] = new ObjectRecord
            {
                Id = o.Id,
                LayerId = o.LayerId,
                AssetType = refs[i].Type,
                Style = refs[i].Style,
                Variant = refs[i].Variant,
                Flags = o.MirrorX ? (byte)1 : (byte)0,
                AssetVersion = o.AssetVersion,
                X = o.X,
                Y = o.Y,
                Size = o.Size,
                Rotation = o.Rotation,
                Seed = o.Seed
            };
        }
        return bytes;
    }

    public static List<PlacedObject> Read(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 12 || !bytes[..4].SequenceEqual(Magic)) throw new FormatException("Not an object pack.");
        var count = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(bytes[4..]));
        var stringCount = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(bytes[8..]));
        var strings = new string[stringCount];
        var at = 12;
        for (var i = 0; i < stringCount; i++)
        {
            int length = BinaryPrimitives.ReadUInt16LittleEndian(bytes[at..]);
            strings[i] = Encoding.UTF8.GetString(bytes.Slice(at + 2, length));
            at += 2 + length;
        }

        var start = Align4(at);
        if ((long)start + (long)count * RecordBytes != bytes.Length) throw new FormatException("Object pack has the wrong length.");
        EnsureLittleEndian();
        var records = MemoryMarshal.Cast<byte, ObjectRecord>(bytes[start..]);
        var objects = new List<PlacedObject>(count);
        for (var i = 0; i < records.Length; i++)
        {
            ref readonly var r = ref records[i];
            if (r.AssetType >= strings.Length || r.Style >= strings.Length || r.Variant >= strings.Length)
                throw new FormatException("Object pack string index out of range.");
            objects.Add(new PlacedObject(r.Id, r.LayerId, strings[r.AssetType], strings[r.Style], strings[r.Variant],
                r.AssetVersion, r.X, r.Y, r.Size, r.Rotation, (r.Flags & 1) != 0, r.Seed));
        }
        return objects;
    }

    // The browser's split of a snapshot: uint32 restLength, the snapshot JSON without its objects
    // (restLength bytes), then the object pack.
    public static MapSnapshot? ReadSplitSnapshot(ReadOnlySpan<byte> envelope)
    {
        if (envelope.Length < 4) throw new FormatException("Snapshot envelope is too short.");
        var restLength = checked((int)BinaryPrimitives.ReadUInt32LittleEndian(envelope));
        if (4L + restLength > envelope.Length) throw new FormatException("Snapshot envelope is truncated.");
        var snapshot = JsonSerializer.Deserialize<MapSnapshot>(envelope.Slice(4, restLength), MapJson.Options);
        if (snapshot is not null) snapshot.Objects = Read(envelope[(4 + restLength)..]);
        return snapshot;
    }

    private static int Align4(int value) => (value + 3) & ~3;

    // WebAssembly and every .NET desktop target are little-endian; the record cast relies on it.
    private static void EnsureLittleEndian()
    {
        if (!BitConverter.IsLittleEndian) throw new PlatformNotSupportedException("Object packs need a little-endian machine.");
        if (System.Runtime.CompilerServices.Unsafe.SizeOf<ObjectRecord>() != RecordBytes) throw new InvalidOperationException("ObjectRecord layout changed.");
    }
}
