using System.Buffers.Binary;
using System.Text.Json.Serialization;
using InkAndRealm.Shared.Api;

namespace InkAndRealm.Shared.Document;

// A point in world meters.
public readonly record struct MapPoint(float X, float Y);

// Packed geometry shared by C#, TypeScript (ts/src/shared/geometryBlob.ts) and the database.
// Client C# treats it as opaque: it stores, compares (by reference), saves and undoes it, but the
// heavy geometry work happens in the TypeScript geometry worker.
//
// Layout, little-endian:
//   byte    version (1)
//   byte    stride  (floats per vertex: 2 = x,y; 3 = x,y,width for river paths)
//   uint16  reserved (0)
//   int32   ringCount
//   int32   ringLength[ringCount]   (vertices per ring)
//   float32 values[sum(ringLength) * stride]
//
// For areas the first ring of each polygon is its outer ring, followed by its holes; ring
// orientation tells them apart (outer counter-clockwise in y-down screen space is not assumed:
// consumers use the even-odd rule).
[JsonConverter(typeof(GeometryBlobJsonConverter))]
public sealed class GeometryBlob
{
    public const byte FormatVersion = 1;
    public const int HeaderBytes = 8;
    public const int MaxBytes = 4 * 1024 * 1024;

    public static readonly GeometryBlob Empty = new(Encode(Array.Empty<float[]>(), 2));

    private readonly byte[] _bytes;

    public GeometryBlob(byte[] bytes)
    {
        _bytes = bytes ?? throw new ArgumentNullException(nameof(bytes));
    }

    public ReadOnlySpan<byte> Span => _bytes;
    public int ByteLength => _bytes.Length;

    // The raw bytes. Callers must not modify them (the blob is shared by undo history).
    public byte[] UnsafeBytes => _bytes;

    public int Stride => _bytes.Length >= HeaderBytes ? _bytes[1] : 2;
    public int RingCount => _bytes.Length >= HeaderBytes ? BinaryPrimitives.ReadInt32LittleEndian(_bytes.AsSpan(4)) : 0;
    public bool IsEmpty => RingCount == 0;

    public static GeometryBlob FromRings(IEnumerable<IReadOnlyList<MapPoint>> rings)
    {
        var flat = rings.Select(ring =>
        {
            var values = new float[ring.Count * 2];
            for (var i = 0; i < ring.Count; i += 1)
            {
                values[i * 2] = ring[i].X;
                values[i * 2 + 1] = ring[i].Y;
            }
            return values;
        }).ToList();
        return new GeometryBlob(Encode(flat, 2));
    }

    public static GeometryBlob FromRing(IReadOnlyList<MapPoint> ring) => FromRings(new[] { ring });

    // rings: each entry holds ringLength * stride floats.
    public static byte[] Encode(IReadOnlyList<float[]> rings, int stride)
    {
        if (stride is < 2 or > 4)
        {
            throw new ArgumentOutOfRangeException(nameof(stride));
        }

        var valueCount = 0;
        foreach (var ring in rings)
        {
            if (ring.Length % stride != 0)
            {
                throw new ArgumentException("Ring length is not a multiple of the stride.", nameof(rings));
            }
            valueCount += ring.Length;
        }

        var bytes = new byte[HeaderBytes + rings.Count * 4 + valueCount * 4];
        bytes[0] = FormatVersion;
        bytes[1] = (byte)stride;
        BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(4), rings.Count);
        var offset = HeaderBytes;
        foreach (var ring in rings)
        {
            BinaryPrimitives.WriteInt32LittleEndian(bytes.AsSpan(offset), ring.Length / stride);
            offset += 4;
        }

        foreach (var ring in rings)
        {
            foreach (var value in ring)
            {
                BinaryPrimitives.WriteSingleLittleEndian(bytes.AsSpan(offset), value);
                offset += 4;
            }
        }

        return bytes;
    }

    // Each ring as stride-interleaved floats.
    public List<float[]> DecodeRings()
    {
        var result = new List<float[]>();
        if (_bytes.Length < HeaderBytes)
        {
            return result;
        }

        var stride = Stride;
        var count = RingCount;
        var offset = HeaderBytes + count * 4;
        for (var r = 0; r < count; r += 1)
        {
            var length = BinaryPrimitives.ReadInt32LittleEndian(_bytes.AsSpan(HeaderBytes + r * 4));
            var values = new float[length * stride];
            for (var i = 0; i < values.Length; i += 1)
            {
                values[i] = BinaryPrimitives.ReadSingleLittleEndian(_bytes.AsSpan(offset));
                offset += 4;
            }
            result.Add(values);
        }

        return result;
    }

    public List<MapPoint[]> DecodePoints()
    {
        var stride = Stride;
        return DecodeRings().Select(values =>
        {
            var points = new MapPoint[values.Length / stride];
            for (var i = 0; i < points.Length; i += 1)
            {
                points[i] = new MapPoint(values[i * stride], values[i * stride + 1]);
            }
            return points;
        }).ToList();
    }

    // Structural check used by the server before storing a blob. Returns an error or null.
    public static string? Validate(byte[]? bytes, float minX, float minY, float maxX, float maxY, int? requiredStride = null)
    {
        if (bytes is null || bytes.Length < HeaderBytes) return "Geometry is missing its header.";
        if (bytes.Length > MaxBytes) return "Geometry is too large.";
        if (bytes[0] != FormatVersion) return "Unknown geometry format version.";
        var stride = bytes[1];
        if (stride is < 2 or > 4) return "Invalid geometry stride.";
        if (requiredStride.HasValue && stride != requiredStride.Value) return "Unexpected geometry stride.";
        var count = BinaryPrimitives.ReadInt32LittleEndian(bytes.AsSpan(4));
        if (count < 0 || HeaderBytes + (long)count * 4 > bytes.Length) return "Invalid ring count.";
        long vertices = 0;
        for (var r = 0; r < count; r += 1)
        {
            var length = BinaryPrimitives.ReadInt32LittleEndian(bytes.AsSpan(HeaderBytes + r * 4));
            if (length < 0) return "Invalid ring length.";
            vertices += length;
        }

        var expected = HeaderBytes + count * 4L + vertices * stride * 4L;
        if (expected != bytes.Length) return "Geometry length does not match its rings.";
        var offset = HeaderBytes + count * 4;
        for (long v = 0; v < vertices; v += 1)
        {
            var x = BinaryPrimitives.ReadSingleLittleEndian(bytes.AsSpan(offset));
            var y = BinaryPrimitives.ReadSingleLittleEndian(bytes.AsSpan(offset + 4));
            if (!float.IsFinite(x) || !float.IsFinite(y)) return "Geometry has non-finite coordinates.";
            if (x < minX || x > maxX || y < minY || y > maxY) return "Geometry lies outside the map.";
            for (var k = 2; k < stride; k += 1)
            {
                if (!float.IsFinite(BinaryPrimitives.ReadSingleLittleEndian(bytes.AsSpan(offset + k * 4))))
                {
                    return "Geometry has non-finite values.";
                }
            }
            offset += stride * 4;
        }

        return null;
    }
}
