using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// RegionEdits: turning geometry.worker's chunk edits into document changes.
public class RegionEditsTests
{
    private static string Square(float x0, float y0, float x1, float y1) =>
        Convert.ToBase64String(GeometryBlob.FromRing(new[] { new MapPoint(x0, y0), new MapPoint(x1, y0), new MapPoint(x1, y1), new MapPoint(x0, y1) }).Span);

    private static List<EntityChange> Build(MapDocument doc, IReadOnlyList<ChunkEdit> edits, BiomeRegion? newBiome, out string? error)
    {
        var changes = new List<EntityChange>();
        error = RegionEdits.Build(doc, edits, newBiome, changes);
        return changes;
    }

    [Fact]
    public void FingerprintMatchesTheTypeScriptOne()
    {
        // ts/test/regions.test.ts checks the same string and value.
        Assert.Equal(2611552677u, RegionEdits.Fingerprint("AQIAAAEAAAAEAAAA"));
        Assert.Equal(0u, RegionEdits.Fingerprint((string?)null));
        Assert.Equal(0u, RegionEdits.Fingerprint(""));
    }

    [Fact]
    public void CreatesUpdatesAndDeletesMaskChunks()
    {
        var (doc, _) = TestMaps.WithLayer();
        var mask = doc.Settings.LandMaskId;
        var lake = Square(10, 10, 50, 50);

        var created = Build(doc, new[] { new ChunkEdit(mask, 0, 0, 0, lake) }, null, out var error);
        Assert.Null(error);
        doc.Apply(ChangeSet.Of("lake", created));
        var chunk = Assert.Single(doc.ChunksOf(mask));
        Assert.Equal(RegionChunk.MakeId(mask, 0, 0), chunk.Id);
        Assert.Equal(lake, Convert.ToBase64String(chunk.Geometry.Span));

        var bigger = Square(10, 10, 90, 90);
        var updated = Build(doc, new[] { new ChunkEdit(mask, 0, 0, RegionEdits.Fingerprint(lake), bigger) }, null, out error);
        Assert.Null(error);
        doc.Apply(ChangeSet.Of("grow", updated));
        Assert.Equal(bigger, Convert.ToBase64String(doc.ChunksOf(mask).Single().Geometry.Span));

        var deleted = Build(doc, new[] { new ChunkEdit(mask, 0, 0, RegionEdits.Fingerprint(bigger), null) }, null, out error);
        Assert.Null(error);
        doc.Apply(ChangeSet.Of("fill", deleted));
        Assert.Empty(doc.ChunksOf(mask));
    }

    [Fact]
    public void RefusesAnEditComputedFromOldChunks()
    {
        var (doc, _) = TestMaps.WithLayer();
        var mask = doc.Settings.LandMaskId;
        doc.Apply(ChangeSet.Of("lake", Build(doc, new[] { new ChunkEdit(mask, 0, 0, 0, Square(10, 10, 50, 50)) }, null, out _)));

        // The worker still thought the cell was empty.
        var changes = Build(doc, new[] { new ChunkEdit(mask, 0, 0, 0, Square(0, 0, 20, 20)) }, null, out var error);
        Assert.Equal(RegionEdits.StaleMessage, error);
        Assert.Empty(changes);
    }

    [Fact]
    public void RefusesGeometryOutsideItsCell()
    {
        var (doc, _) = TestMaps.WithLayer();
        var mask = doc.Settings.LandMaskId; // chunk size 256
        Build(doc, new[] { new ChunkEdit(mask, 0, 0, 0, Square(200, 10, 300, 50)) }, null, out var error);
        Assert.NotNull(error);
        Build(doc, new[] { new ChunkEdit(mask, 0, 0, 0, "not base64!") }, null, out error);
        Assert.NotNull(error);
        Build(doc, new[] { new ChunkEdit(Guid.NewGuid(), 0, 0, 0, Square(0, 0, 10, 10)) }, null, out error);
        Assert.NotNull(error); // an owner that doesn't exist
    }

    [Fact]
    public void ANewBiomeIsCreatedWithItsFirstChunkAndRemovedWithItsLast()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var biome = new BiomeRegion(Guid.NewGuid(), layer.Id, "forest", 3, 4f, 1);

        var changes = Build(doc, new[] { new ChunkEdit(biome.Id, 1, 0, 0, Square(260, 10, 300, 50)) }, biome, out var error);
        Assert.Null(error);
        Assert.IsType<BiomeRegion>(changes[0].After); // the biome comes before its chunks
        doc.Apply(ChangeSet.Of("paint", changes));
        Assert.Equal(biome, doc.Biomes[biome.Id]);
        Assert.Single(doc.ChunksOf(biome.Id));

        var geometry = Convert.ToBase64String(doc.ChunksOf(biome.Id).Single().Geometry.Span);
        changes = Build(doc, new[] { new ChunkEdit(biome.Id, 1, 0, RegionEdits.Fingerprint(geometry), null) }, null, out error);
        Assert.Null(error);
        doc.Apply(ChangeSet.Of("erase", changes));
        Assert.False(doc.Contains(biome.Id));
        Assert.Empty(doc.ChunksOf(biome.Id));
    }

    [Fact]
    public void ANewBiomeThatGetsNothingIsNotCreated()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var biome = new BiomeRegion(Guid.NewGuid(), layer.Id, "forest", 3, 4f, 1);
        var changes = Build(doc, new[] { new ChunkEdit(biome.Id, 0, 0, 0, null) }, biome, out var error);
        Assert.Null(error);
        Assert.Empty(changes);
    }

    [Fact]
    public void OneEditIsOneUndoStep()
    {
        var (doc, _) = TestMaps.WithLayer();
        var history = new History(doc);
        var mask = doc.Settings.LandMaskId;
        var edits = new[]
        {
            new ChunkEdit(mask, 0, 0, 0, Square(200, 10, 256, 50)),
            new ChunkEdit(mask, 1, 0, 0, Square(256, 10, 300, 50)),
        };
        history.Execute("Paint water", Build(doc, edits, null, out _));
        Assert.Equal(2, doc.ChunksOf(mask).Count());
        history.Undo();
        Assert.Empty(doc.ChunksOf(mask));
        history.Redo();
        Assert.Equal(2, doc.ChunksOf(mask).Count());
    }
}
