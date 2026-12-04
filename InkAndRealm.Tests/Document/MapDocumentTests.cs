using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

public sealed class MapDocumentTests
{
    [Fact]
    public void ApplyKeepsIndexesInStep()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var tree = TestMaps.Tree(layer.Id, 10, 10);
        var person = TestMaps.Person(layer.Id, 20, 20);
        var title = TestMaps.Label(layer.Id, 20, 18, person.Id);
        var rel = new Relationship(Guid.NewGuid(), person.Id, tree.Id, "friend", string.Empty);
        doc.Create(tree, person, title, rel);

        Assert.Equal(1, doc.CountsOf(layer.Id).Objects);
        Assert.Equal(1, doc.CountsOf(layer.Id).Characters);
        Assert.Equal(1, doc.CountsOf(layer.Id).Titles);
        Assert.Equal(3, doc.MembersOf(layer.Id).Count);
        Assert.Equal(new[] { title.Id }, doc.TitlesTargeting(person.Id));
        Assert.Single(doc.RelationshipsOf(person.Id));
        Assert.Single(doc.RelationshipsOf(tree.Id));

        // Retarget the title: the reverse index follows.
        var free = title with { TargetId = null };
        doc.Apply(ChangeSet.Of("free", doc.Replace(free)));
        Assert.Empty(doc.TitlesTargeting(person.Id));
        Assert.Same(free, doc.Get(title.Id));
    }

    [Fact]
    public void MovingToAnotherLayerMovesCounts()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var other = new Layer(Guid.NewGuid(), null, "Layer 2", 2, true, false);
        var tree = TestMaps.Tree(layer.Id, 1, 1);
        doc.Create(other, tree);

        doc.Apply(ChangeSet.Of("move", doc.Replace(tree with { LayerId = other.Id })));

        Assert.Equal(0, doc.CountsOf(layer.Id).Total);
        Assert.Equal(1, doc.CountsOf(other.Id).Objects);
        Assert.Contains(tree.Id, doc.MembersOf(other.Id));
    }

    [Fact]
    public void BackwardApplyRestoresTheBeforeState()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var tree = TestMaps.Tree(layer.Id, 10, 10);
        doc.Create(tree);
        var moved = tree with { X = 50 };
        var set = ChangeSet.Of("move", doc.Replace(moved), EntityChange.Create(TestMaps.Person(layer.Id, 1, 1)));
        doc.Apply(set);
        Assert.Single(doc.Characters);

        doc.Apply(set, ChangeDirection.Backward);

        Assert.Equal(tree, doc.Get(tree.Id));
        Assert.Empty(doc.Characters);
    }

    [Fact]
    public void ChangedIsRaisedAndVersionIncreases()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var raised = 0;
        doc.Changed += (_, _) => raised += 1;
        var version = doc.Version;

        doc.Create(TestMaps.Tree(layer.Id, 1, 1));
        doc.Apply(ChangeSet.Of("nothing", Array.Empty<EntityChange>()));

        Assert.Equal(1, raised);
        Assert.Equal(version + 1, doc.Version);
    }

    [Fact]
    public void SettingsCannotBeDeletedAndIdsMustMatch()
    {
        var (doc, layer) = TestMaps.WithLayer();
        Assert.Throws<InvalidOperationException>(() => doc.Apply(ChangeSet.Of("x", EntityChange.Delete(doc.Settings))));

        var tree = TestMaps.Tree(layer.Id, 1, 1);
        var wrong = new EntityChange(Guid.NewGuid(), null, tree);
        Assert.Throws<InvalidOperationException>(() => doc.Apply(ChangeSet.Of("x", wrong)));
    }

    [Fact]
    public void SettingsUpdatesReplaceTheSettings()
    {
        var (doc, _) = TestMaps.WithLayer();
        var bigger = doc.Settings with { Width = 4000 };
        doc.Apply(ChangeSet.Of("resize", doc.Replace(bigger)));
        Assert.Equal(4000, doc.Settings.Width);
        Assert.Equal(doc.MapId, bigger.Id);
    }

    [Fact]
    public void DeleteWithCascadeTakesDependents()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var person = TestMaps.Person(layer.Id, 20, 20);
        var friend = TestMaps.Person(layer.Id, 30, 20, "Bo");
        var title = TestMaps.Label(layer.Id, 20, 18, person.Id);
        var rel = new Relationship(Guid.NewGuid(), friend.Id, person.Id, "friend", string.Empty);
        var node = new TreeNodePosition(Guid.NewGuid(), person.Id, 5, 5);
        doc.Create(person, friend, title, rel, node);

        var changes = doc.DeleteWithCascade(new[] { person.Id });

        Assert.Equal(new[] { person.Id, title.Id, rel.Id, node.Id }.OrderBy(g => g), changes.Select(c => c.Id).OrderBy(g => g));
        Assert.All(changes, c => Assert.Null(c.After));
        doc.Apply(ChangeSet.Of("delete", changes));
        Assert.Empty(doc.RelationshipsOf(friend.Id));
        Assert.Null(doc.TreeNodeFor(person.Id));
        Assert.True(doc.Contains(friend.Id));
    }

    [Fact]
    public void DeletingAGroupTakesChildLayersButNotTheirContents()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var group = new Layer(Guid.NewGuid(), null, "Group", 2, true, false);
        var child = new Layer(Guid.NewGuid(), group.Id, "Child", 1, true, false);
        var tree = TestMaps.Tree(child.Id, 1, 1);
        doc.Create(group, child, tree);

        var ids = doc.DeleteWithCascade(new[] { group.Id }).Select(c => c.Id).ToHashSet();

        Assert.Contains(group.Id, ids);
        Assert.Contains(child.Id, ids);
        Assert.DoesNotContain(tree.Id, ids);
        Assert.DoesNotContain(layer.Id, ids);
    }

    [Fact]
    public void LayerTreeOrderVisibilityAndLocking()
    {
        var (doc, first) = TestMaps.WithLayer();
        var group = new Layer(Guid.NewGuid(), null, "Group", 0.5, Visible: false, Locked: true);
        var child = new Layer(Guid.NewGuid(), group.Id, "Child", 1, true, false);
        var last = new Layer(Guid.NewGuid(), null, "Last", 3, true, false);
        doc.Create(last, child, group);

        Assert.Equal(new[] { group.Id, child.Id, first.Id, last.Id }, doc.LayersInOrder().Select(l => l.Id));
        Assert.Equal(new[] { child.Id }, doc.ChildLayers(group.Id).Select(l => l.Id));
        Assert.False(doc.IsLayerVisible(child.Id));
        Assert.True(doc.IsLayerLocked(child.Id));
        Assert.True(doc.IsDescendantLayer(child.Id, group.Id));
        Assert.False(doc.IsDescendantLayer(first.Id, group.Id));
        // The default layer skips hidden and locked ones.
        Assert.Equal(first.Id, doc.DefaultLayer()!.Id);
    }

    [Fact]
    public void RegionChunkIdsAreStable()
    {
        var owner = Guid.NewGuid();
        Assert.Equal(RegionChunk.MakeId(owner, 3, -2), RegionChunk.MakeId(owner, 3, -2));
        Assert.NotEqual(RegionChunk.MakeId(owner, 3, -2), RegionChunk.MakeId(owner, -2, 3));
        Assert.NotEqual(RegionChunk.MakeId(owner, 0, 0), RegionChunk.MakeId(Guid.NewGuid(), 0, 0));
    }
}
