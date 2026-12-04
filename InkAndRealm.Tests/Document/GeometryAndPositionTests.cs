using System.Buffers.Binary;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

public sealed class GeometryBlobTests
{
    [Fact]
    public void RoundTripsRings()
    {
        var outer = new[] { new MapPoint(0, 0), new MapPoint(10, 0), new MapPoint(10, 10) };
        var hole = new[] { new MapPoint(2, 2), new MapPoint(4, 2), new MapPoint(3, 4), new MapPoint(2.5f, 3) };
        var blob = GeometryBlob.FromRings(new IReadOnlyList<MapPoint>[] { outer, hole });

        Assert.Equal(2, blob.RingCount);
        Assert.Equal(2, blob.Stride);
        Assert.Equal(GeometryBlob.HeaderBytes + 2 * 4 + 7 * 2 * 4, blob.ByteLength);
        var decoded = blob.DecodePoints();
        Assert.Equal(outer, decoded[0]);
        Assert.Equal(hole, decoded[1]);
        Assert.Null(GeometryBlob.Validate(blob.UnsafeBytes, 0, 0, 10, 10, requiredStride: 2));
    }

    [Fact]
    public void Stride3KeepsWidths()
    {
        var bytes = GeometryBlob.Encode(new[] { new float[] { 0, 0, 2, 5, 5, 3 } }, 3);
        var blob = new GeometryBlob(bytes);
        Assert.Equal(new float[] { 0, 0, 2, 5, 5, 3 }, blob.DecodeRings()[0]);
        Assert.Equal(new[] { new MapPoint(0, 0), new MapPoint(5, 5) }, blob.DecodePoints()[0]);
        Assert.Equal("Unexpected geometry stride.", GeometryBlob.Validate(bytes, 0, 0, 10, 10, requiredStride: 2));
    }

    [Fact]
    public void EmptyIsEmpty()
    {
        Assert.True(GeometryBlob.Empty.IsEmpty);
        Assert.Empty(GeometryBlob.Empty.DecodeRings());
        Assert.Null(GeometryBlob.Validate(GeometryBlob.Empty.UnsafeBytes, 0, 0, 1, 1));
    }

    [Fact]
    public void ValidateRejectsBadBlobs()
    {
        var good = GeometryBlob.FromRing(new[] { new MapPoint(1, 1), new MapPoint(2, 2), new MapPoint(3, 1) }).UnsafeBytes;

        Assert.NotNull(GeometryBlob.Validate(null, 0, 0, 10, 10));
        Assert.NotNull(GeometryBlob.Validate(new byte[3], 0, 0, 10, 10));
        Assert.Equal("Geometry lies outside the map.", GeometryBlob.Validate(good, 0, 0, 2.5f, 10));

        var badVersion = (byte[])good.Clone();
        badVersion[0] = 9;
        Assert.Equal("Unknown geometry format version.", GeometryBlob.Validate(badVersion, 0, 0, 10, 10));

        var truncated = good[..^4];
        Assert.Equal("Geometry length does not match its rings.", GeometryBlob.Validate(truncated, 0, 0, 10, 10));

        var hugeCount = (byte[])good.Clone();
        BinaryPrimitives.WriteInt32LittleEndian(hugeCount.AsSpan(4), int.MaxValue);
        Assert.Equal("Invalid ring count.", GeometryBlob.Validate(hugeCount, 0, 0, 10, 10));

        var nan = (byte[])good.Clone();
        BinaryPrimitives.WriteSingleLittleEndian(nan.AsSpan(GeometryBlob.HeaderBytes + 4), float.NaN);
        Assert.Equal("Geometry has non-finite coordinates.", GeometryBlob.Validate(nan, 0, 0, 10, 10));
    }

    [Fact]
    public void EncodeRejectsRaggedRings()
    {
        Assert.Throws<ArgumentException>(() => GeometryBlob.Encode(new[] { new float[] { 1, 2, 3 } }, 2));
        Assert.Throws<ArgumentOutOfRangeException>(() => GeometryBlob.Encode(Array.Empty<float[]>(), 5));
    }
}

public sealed class PositionIndexTests
{
    [Fact]
    public void FindsWhatStandsNearby()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var near = TestMaps.Tree(layer.Id, 100, 100);
        var far = TestMaps.Tree(layer.Id, 400, 400);
        var person = TestMaps.Person(layer.Id, 104, 100);
        doc.Create(near, far, person, TestMaps.Label(layer.Id, 100, 100));
        using var index = new PositionIndex(doc);

        Assert.Equal(3, index.Count); // titles are not indexed
        var found = new List<Guid>();
        index.Near(100, 100, 5, found);
        Assert.Equal(new[] { near.Id, person.Id }.OrderBy(g => g), found.OrderBy(g => g));
        Assert.True(index.AnyNear(400, 403, 4));
        Assert.False(index.AnyNear(400, 404, 4)); // strictly closer than the radius
    }

    [Fact]
    public void ChangesBeforeTheFirstQueryAreSeen()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var tree = TestMaps.Tree(layer.Id, 10, 10);
        doc.Create(tree);
        using var index = new PositionIndex(doc); // built lazily, on the first query
        var history = new History(doc);
        history.Execute("Move", EntityChange.Update(tree, tree with { X = 300 }));
        history.Execute("Place", EntityChange.Create(TestMaps.Tree(layer.Id, 50, 50)));

        Assert.False(index.AnyNear(10, 10, 1));
        Assert.True(index.AnyNear(300, 10, 1));
        Assert.True(index.AnyNear(50, 50, 1));
        history.Undo();
        Assert.False(index.AnyNear(50, 50, 1));
        Assert.Equal(1, index.Count);
    }

    [Fact]
    public void FollowsChangesUndoAndRedo()
    {
        var (doc, layer) = TestMaps.WithLayer();
        using var index = new PositionIndex(doc);
        var history = new History(doc);
        var tree = TestMaps.Tree(layer.Id, 10, 10);

        history.Execute("Place", EntityChange.Create(tree));
        Assert.True(index.AnyNear(10, 10, 1));

        history.Execute("Move", doc.Replace(tree with { X = 700, Y = 600 }));
        Assert.False(index.AnyNear(10, 10, 1));
        Assert.True(index.AnyNear(700, 600, 1));

        history.Undo();
        Assert.True(index.AnyNear(10, 10, 1));
        Assert.False(index.AnyNear(700, 600, 1));

        history.Undo();
        Assert.Equal(0, index.Count);
        history.Redo();
        Assert.Equal(1, index.Count);
    }

    [Fact]
    public void LargeRadiusScansEverything()
    {
        var (doc, layer) = TestMaps.WithLayer();
        doc.Create(TestMaps.Tree(layer.Id, 0, 0), TestMaps.Tree(layer.Id, 999, 799), TestMaps.Tree(layer.Id, -5, 850));
        using var index = new PositionIndex(doc);
        var found = new List<Guid>();
        index.Near(500, 400, 5000, found);
        Assert.Equal(3, found.Count);
    }
}
