using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// RiverEdits: checking river paths from the canvas, joins, widths and splitting.
public class RiverEditsTests
{
    private static River Make(Guid layerId, float[] points, Guid? joins = null) =>
        new(Guid.NewGuid(), layerId, RiverEdits.Encode(points), RiverEdits.DefaultStyle, 1, joins);

    [Fact]
    public void CleansAPathFromTheCanvas()
    {
        var settings = TestMaps.Settings(); // 1000 x 800
        Assert.NotNull(RiverEdits.Clean(settings, null, out _));
        Assert.NotNull(RiverEdits.Clean(settings, new float[] { 0, 0, 1 }, out _));
        Assert.NotNull(RiverEdits.Clean(settings, new float[] { 0, 0, 1, 5, 5 }, out _)); // not a multiple of 3
        Assert.NotNull(RiverEdits.Clean(settings, new float[] { 0, 0, 1, float.NaN, 5, 2 }, out _));
        Assert.NotNull(RiverEdits.Clean(settings, new float[] { 3, 3, 1, 3, 3, 2 }, out _)); // one point twice

        Assert.Null(RiverEdits.Clean(settings, new float[] { -5000, 10, 0.01f, 500, 500, 9000, 500, 500, 3 }, out var points));
        Assert.Equal(new float[] { -100, 10, RiverEdits.MinWidth, 500, 500, RiverEdits.MaxWidth }, points);
    }

    [Fact]
    public void RefusesJoinsThatFlowInACircle()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var a = Make(layer.Id, new float[] { 0, 0, 1, 100, 0, 4 });
        var b = Make(layer.Id, new float[] { 50, 50, 1, 50, 0, 2 }, a.Id);
        doc.Create(a, b);

        Assert.Null(RiverEdits.CheckJoin(doc, b.Id, a.Id));
        Assert.Null(RiverEdits.CheckJoin(doc, Guid.NewGuid(), b.Id));
        Assert.NotNull(RiverEdits.CheckJoin(doc, a.Id, b.Id)); // a -> b -> a
        Assert.NotNull(RiverEdits.CheckJoin(doc, a.Id, a.Id));
        Assert.NotNull(RiverEdits.CheckJoin(doc, a.Id, Guid.NewGuid()));
    }

    [Fact]
    public void RetapersBetweenTheEnds()
    {
        var points = RiverEdits.Retaper(new float[] { 0, 0, 9, 50, 0, 9, 100, 0, 9 }, 2, 10);
        Assert.Equal(2, points[2], 3);
        Assert.InRange(points[5], 2.1f, 9.9f);
        Assert.Equal(10, points[8], 3);
        Assert.Equal(50, points[3]); // positions stay
    }

    [Fact]
    public void SplittingKeepsTheLowerPartAndRepointsTributaries()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var main = Make(layer.Id, new float[] { 0, 0, 1, 100, 0, 2, 200, 0, 3, 300, 0, 4 });
        var nearSource = Make(layer.Id, new float[] { 20, 80, 0.5f, 20, 0, 0.7f }, main.Id);
        var nearMouth = Make(layer.Id, new float[] { 280, 80, 0.5f, 280, 0, 0.7f }, main.Id);
        doc.Create(main, nearSource, nearMouth);

        var upperId = Guid.NewGuid();
        Assert.Null(RiverEdits.Split(doc, main, 0, upperId)); // an end can't split it
        var changes = RiverEdits.Split(doc, main, 1, upperId)!;
        doc.Apply(ChangeSet.Of("split", changes));

        var upper = doc.Rivers[upperId];
        var lower = doc.Rivers[main.Id];
        Assert.Equal(new float[] { 0, 0, 1, 100, 0, 2 }, RiverEdits.PointsOf(upper));
        Assert.Equal(new float[] { 100, 0, 2, 200, 0, 3, 300, 0, 4 }, RiverEdits.PointsOf(lower));
        Assert.Equal(main.Id, upper.JoinsRiver);
        Assert.Equal(upperId, doc.Rivers[nearSource.Id].JoinsRiver);
        Assert.Equal(main.Id, doc.Rivers[nearMouth.Id].JoinsRiver);
    }

    [Fact]
    public void DeletingARiverLeavesItsTributariesOnTheirOwn()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var main = Make(layer.Id, new float[] { 0, 0, 1, 100, 0, 4 });
        var tributary = Make(layer.Id, new float[] { 50, 50, 1, 50, 0, 2 }, main.Id);
        doc.Create(main, tributary);
        var history = new History(doc);

        history.Execute("Delete river", doc.DeleteWithCascade(new[] { main.Id }));
        Assert.False(doc.Contains(main.Id));
        Assert.Null(doc.Rivers[tributary.Id].JoinsRiver);

        history.Undo();
        Assert.Equal(main.Id, doc.Rivers[tributary.Id].JoinsRiver);

        // Deleting both deletes, and doesn't also update, the tributary.
        var both = doc.DeleteWithCascade(new[] { main.Id, tributary.Id });
        Assert.All(both, c => Assert.Null(c.After));
    }
}
