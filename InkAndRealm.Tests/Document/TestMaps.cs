using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// Small builders for document tests.
internal static class TestMaps
{
    public static MapSettings Settings(float width = 1000f, float height = 800f) => new(
        Guid.NewGuid(), "Test map", width, height, "#b8d4e8", false, MapSettings.FullColor,
        BaseIsLand: true, MapSettings.DefaultCoastRoughness, Seed: 7, LandMaskId: Guid.NewGuid(), ChunkSize: 256f,
        ElevationDisplay.Default);

    // A document with one visible, unlocked layer.
    public static (MapDocument Doc, Layer Layer) WithLayer()
    {
        var doc = new MapDocument(Settings());
        var layer = new Layer(Guid.NewGuid(), null, "Layer 1", 1, Visible: true, Locked: false);
        doc.Load(new IMapEntity[] { layer });
        return (doc, layer);
    }

    public static PlacedObject Tree(Guid layerId, float x, float y) =>
        new(Guid.NewGuid(), layerId, "tree", "oak", "default", 1, x, y, 1f, 0f, false, 1);

    public static Character Person(Guid layerId, float x, float y, string name = "Ada") =>
        new(Guid.NewGuid(), layerId, "villager", 1, x, y, 1f, 1, name, string.Empty, string.Empty, string.Empty);

    public static Title Label(Guid layerId, float x, float y, Guid? target = null, string name = "Here") =>
        new(Guid.NewGuid(), layerId, name, x, y, 1f, target, null);

    public static void Create(this MapDocument doc, params IMapEntity[] entities) =>
        doc.Apply(ChangeSet.Of("create", entities.Select(EntityChange.Create)));
}
