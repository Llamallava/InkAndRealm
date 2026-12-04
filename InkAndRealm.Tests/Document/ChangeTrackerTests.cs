using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

public sealed class ChangeTrackerTests
{
    [Fact]
    public void TracksUpsertsAndDeletes()
    {
        var (doc, layer) = TestMaps.WithLayer();
        using var tracker = new ChangeTracker(doc);
        var history = new History(doc);
        var tree = TestMaps.Tree(layer.Id, 1, 1);

        history.Execute("Place", EntityChange.Create(tree));
        var pending = tracker.Snapshot();
        Assert.Equal(PendingKind.Upsert, pending[tree.Id].Kind);
        Assert.Equal(EntityKind.Object, pending[tree.Id].EntityKind);

        // Undoing a creation is a delete to save.
        history.Undo();
        Assert.Equal(PendingKind.Delete, tracker.Snapshot()[tree.Id].Kind);
        Assert.Equal(1, tracker.Count);
    }

    [Fact]
    public void AcknowledgeClearsOnlyWhatDidNotChangeAgain()
    {
        var (doc, layer) = TestMaps.WithLayer();
        using var tracker = new ChangeTracker(doc);
        var a = TestMaps.Tree(layer.Id, 1, 1);
        var b = TestMaps.Tree(layer.Id, 2, 2);
        doc.Create(a, b);

        var sent = tracker.Snapshot();
        // While the save is in flight, b changes again.
        doc.Apply(ChangeSet.Of("move", doc.Replace(b with { X = 9 })));
        tracker.Acknowledge(sent);

        Assert.False(tracker.Snapshot().ContainsKey(a.Id));
        Assert.True(tracker.Snapshot().ContainsKey(b.Id));
        Assert.True(tracker.HasPending);

        tracker.Acknowledge(tracker.Snapshot());
        Assert.False(tracker.HasPending);
    }

    [Fact]
    public void SequenceIncreasesPerChange()
    {
        var (doc, layer) = TestMaps.WithLayer();
        using var tracker = new ChangeTracker(doc);
        Assert.Equal(0, tracker.LastSeq);
        doc.Create(TestMaps.Tree(layer.Id, 1, 1), TestMaps.Tree(layer.Id, 2, 2));
        Assert.Equal(2, tracker.LastSeq);
    }

    [Fact]
    public void DisposeStopsTracking()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var tracker = new ChangeTracker(doc);
        tracker.Dispose();
        doc.Create(TestMaps.Tree(layer.Id, 1, 1));
        Assert.Equal(0, tracker.Count);
    }
}
