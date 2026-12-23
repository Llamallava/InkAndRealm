using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

public sealed class HistoryTests
{
    [Fact]
    public void UndoAndRedoAStep()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        var tree = TestMaps.Tree(layer.Id, 1, 1);

        history.Execute("Place tree", EntityChange.Create(tree));
        Assert.True(history.CanUndo);
        Assert.Equal("Place tree", history.UndoLabel);

        Assert.True(history.Undo());
        Assert.False(doc.Contains(tree.Id));
        Assert.Equal("Place tree", history.RedoLabel);

        Assert.True(history.Redo());
        Assert.Equal(tree, doc.Get(tree.Id));
        Assert.False(history.CanRedo);
    }

    [Fact]
    public void ANewStepClearsRedo()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        history.Execute("a", EntityChange.Create(TestMaps.Tree(layer.Id, 1, 1)));
        history.Undo();
        history.Execute("b", EntityChange.Create(TestMaps.Tree(layer.Id, 2, 2)));
        Assert.False(history.CanRedo);
        Assert.Equal(1, history.UndoCount);
    }

    [Fact]
    public void UnrecordedChangesApplyWithoutAHistoryEntry()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        history.Execute(ChangeSet.Of("hide", new[] { doc.Replace(layer with { Visible = false }) }, undoable: false));
        Assert.False(doc.Layers[layer.Id].Visible);
        Assert.False(history.CanUndo);
    }

    [Fact]
    public void UndoKeepsLaterVisibilityAndLock()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        history.Execute("Rename", doc.Replace(layer with { Name = "Forest" }));
        history.Execute(ChangeSet.Of("hide", new[] { doc.Replace(doc.Layers[layer.Id] with { Visible = false, Locked = true, GmOnly = true }) }, undoable: false));

        history.Undo();

        var now = doc.Layers[layer.Id];
        Assert.True(now.GmOnly);
        Assert.Equal("Layer 1", now.Name);
        Assert.False(now.Visible);
        Assert.True(now.Locked);
    }

    [Fact]
    public void UndoKeepsLaterCoastlineVisibilityAndLock()
    {
        var (doc, _) = TestMaps.WithLayer();
        var history = new History(doc);
        history.Execute("Rename map", doc.Replace(doc.Settings with { Name = "Isles" }));
        history.Execute(ChangeSet.Of("hide coast", new[] { doc.Replace(doc.Settings with { CoastVisible = false, CoastLocked = true }) }, undoable: false));

        history.Undo();
        Assert.Equal("Test map", doc.Settings.Name);
        Assert.False(doc.Settings.CoastVisible);
        Assert.True(doc.Settings.CoastLocked);

        history.Redo();
        Assert.Equal("Isles", doc.Settings.Name);
        Assert.False(doc.Settings.CoastVisible);
    }

    [Fact]
    public void UndoIsExactAfterAnUnrelatedEdit()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        var tree = TestMaps.Tree(layer.Id, 1, 1);
        history.Execute("Place", EntityChange.Create(tree));
        history.Execute("Move", doc.Replace(tree with { X = 9 }));

        history.Undo();
        history.Undo();

        Assert.False(doc.Contains(tree.Id));
        history.Redo();
        Assert.Equal(1f, doc.Objects[tree.Id].X);
    }

    [Fact]
    public void ATransactionIsOneEntryAndShowsChangesAsTheyCome()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        var tx = history.Begin("Scatter");
        var a = TestMaps.Tree(layer.Id, 1, 1);
        var b = TestMaps.Tree(layer.Id, 2, 2);
        tx.Apply(EntityChange.Create(a));
        Assert.True(doc.Contains(a.Id));
        Assert.False(history.CanUndo);
        Assert.True(history.InTransaction);
        tx.Apply(EntityChange.Create(b), doc.Replace(a with { X = 5 }));
        // Executing inside a transaction joins it.
        var c = TestMaps.Tree(layer.Id, 3, 3);
        history.Execute("ignored", EntityChange.Create(c));
        tx.Commit();

        Assert.Equal(1, history.UndoCount);
        Assert.Equal("Scatter", history.UndoLabel);
        history.Undo();
        Assert.Empty(doc.Objects);
        history.Redo();
        Assert.Equal(3, doc.Objects.Count);
        Assert.Equal(5f, doc.Objects[a.Id].X);
    }

    [Fact]
    public void CreatedThenDeletedInsideATransactionLeavesNothing()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        var tx = history.Begin("Scatter");
        var a = TestMaps.Tree(layer.Id, 1, 1);
        tx.Apply(EntityChange.Create(a));
        tx.Apply(EntityChange.Delete(a));
        Assert.False(tx.HasChanges);
        tx.Commit();
        Assert.False(history.CanUndo);
    }

    [Fact]
    public void RollbackRestoresAndRecordsNothing()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        var tree = TestMaps.Tree(layer.Id, 1, 1);
        history.Execute("Place", EntityChange.Create(tree));

        using (var tx = history.Begin("Drag"))
        {
            tx.Apply(doc.Replace(tree with { X = 40 }));
            tx.Apply(EntityChange.Create(TestMaps.Tree(layer.Id, 2, 2)));
        } // disposed without Commit

        Assert.Equal(tree, doc.Get(tree.Id));
        Assert.Single(doc.Objects);
        Assert.Equal(1, history.UndoCount);
        Assert.False(history.InTransaction);
    }

    [Fact]
    public void OnlyOneTransactionAtATime()
    {
        var (doc, _) = TestMaps.WithLayer();
        var history = new History(doc);
        var tx = history.Begin("a");
        Assert.Throws<InvalidOperationException>(() => history.Begin("b"));
        tx.Commit();
        history.Begin("c").Commit();
    }

    [Fact]
    public void TheHistoryIsCapped()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var history = new History(doc);
        for (var i = 0; i < History.MaxEntries + 25; i++)
        {
            history.Execute($"Place {i}", EntityChange.Create(TestMaps.Tree(layer.Id, i, 1)));
        }
        Assert.Equal(History.MaxEntries, history.UndoCount);
        while (history.Undo()) { }
        // The oldest 25 placements can no longer be undone.
        Assert.Equal(25, doc.Objects.Count);
    }
}
