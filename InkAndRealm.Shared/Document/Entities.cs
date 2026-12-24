using System.Text.Json.Serialization;

namespace InkAndRealm.Shared.Document;

// Everything a map is made of. Immutable records keyed by client-generated GUIDs; the only way to
// change a map is MapDocument.Apply(ChangeSet). See refactor-plan.md, section A.
[JsonPolymorphic(TypeDiscriminatorPropertyName = "$t")]
[JsonDerivedType(typeof(MapSettings), "settings")]
[JsonDerivedType(typeof(Layer), "layer")]
[JsonDerivedType(typeof(PlacedObject), "object")]
[JsonDerivedType(typeof(Character), "character")]
[JsonDerivedType(typeof(Relationship), "relationship")]
[JsonDerivedType(typeof(Title), "title")]
[JsonDerivedType(typeof(RegionChunk), "chunk")]
[JsonDerivedType(typeof(BiomeRegion), "biome")]
[JsonDerivedType(typeof(River), "river")]
[JsonDerivedType(typeof(ElevationSource), "elevation")]
[JsonDerivedType(typeof(TreeNodePosition), "treeNode")]
[JsonDerivedType(typeof(Structure), "structure")]
public interface IMapEntity
{
    Guid Id { get; }

    [JsonIgnore]
    EntityKind Kind { get; }
}

// Entities that belong to a user layer.
public interface ILayered
{
    Guid LayerId { get; }
}

public enum EntityKind
{
    Settings,
    Layer,
    Object,
    Character,
    Relationship,
    Title,
    RegionChunk,
    Biome,
    River,
    Elevation,
    TreeNode,
    Structure
}

public sealed record ElevationDisplay(
    bool ShowWallFaces,
    bool ShowHatching,
    bool ShowContours,
    bool ShowRimOutline,
    float ContourIntervalMeters)
{
    public static readonly ElevationDisplay Default = new(true, true, false, true, ElevationRules.DefaultContourIntervalMeters);
}

// Map-wide settings. Its Id is the map's Id.
public sealed record MapSettings(
    Guid Id,
    string Name,
    float Width,
    float Height,
    string Background,
    bool ShowGrid,
    string MapStyle,
    bool BaseIsLand,
    float CoastRoughness,
    int Seed,
    Guid LandMaskId,
    float ChunkSize,
    ElevationDisplay Elevation) : IMapEntity
{
    public const string FullColor = "FullColor";
    public const string Parchment = "Parchment";
    public const float DefaultCoastRoughness = 0.2f;

    // The units distances are shown in (the map itself is always in meters). New maps get feet and
    // miles, as D&D uses them; maps made before units existed stay metric.
    public const string Metric = "Metric";
    public const string Imperial = "Imperial";
    public string Units { get; init; } = Metric;

    // The land mask's fixed "Coastline" row in the layer panel. Like a layer's visibility and lock,
    // these are saved but not undoable (History keeps them through undo and redo).
    public bool CoastVisible { get; init; } = true;
    public bool CoastLocked { get; init; }

    [JsonIgnore] public EntityKind Kind => EntityKind.Settings;
}

// A user layer; a layer with children is a group. Order is a double so a move between two
// siblings is one write (the midpoint). Visible/Locked/GmOnly changes are saved but not undoable.
// GmOnly: the owner sees the layer as usual, but nobody they share the map with receives it.
public sealed record Layer(Guid Id, Guid? ParentId, string Name, double Order, bool Visible, bool Locked, bool GmOnly = false) : IMapEntity
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Layer;
}

// A tree, house, or any other registry asset placed on the map.
public sealed record PlacedObject(
    Guid Id,
    Guid LayerId,
    string AssetType,
    string Style,
    string Variant,
    int AssetVersion,
    float X,
    float Y,
    float Size,
    float Rotation,
    bool MirrorX,
    int Seed) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Object;
}

public sealed record Character(
    Guid Id,
    Guid LayerId,
    string Style,
    int AssetVersion,
    float X,
    float Y,
    float Size,
    int Seed,
    string Name,
    string Background,
    string Occupation,
    string Personality) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Character;
}

// From a character to anything with an Id (another character, an object, a title, ...).
// Type holds one or more comma-separated relationship words ("friend, rival").
public sealed record Relationship(Guid Id, Guid SourceId, Guid TargetId, string Type, string Description) : IMapEntity
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Relationship;

    public IReadOnlyList<string> Types => Type
        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
}

// A map label: on a point (optionally attached to an entity, TargetId) or over an area (Area: one ring).
// Pin: drawn as a map pin standing on the point. Note: what players can read when they click it;
// GmNote: the owner's own notes, never sent to viewers (MapQueryService).
public sealed record Title(
    Guid Id,
    Guid LayerId,
    string Name,
    float X,
    float Y,
    float Size,
    Guid? TargetId,
    GeometryBlob? Area,
    string Note = "",
    string GmNote = "",
    bool Pin = false) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Title;
}

// One grid cell's piece of a region (the land mask or a biome). Its Id is derived from
// (OwnerId, Cx, Cy), so a cell always has the same Id.
public sealed record RegionChunk(Guid Id, Guid OwnerId, int Cx, int Cy, GeometryBlob Geometry) : IMapEntity
{
    [JsonIgnore] public EntityKind Kind => EntityKind.RegionChunk;

    public static Guid MakeId(Guid ownerId, int cx, int cy)
    {
        Span<byte> bytes = stackalloc byte[16];
        ownerId.TryWriteBytes(bytes);
        var a = BitConverter.ToUInt64(bytes);
        var b = BitConverter.ToUInt64(bytes[8..]);
        a = Mix(a ^ ((ulong)(uint)cx << 32 | (uint)cy));
        b = Mix(b ^ a ^ 0x9E3779B97F4A7C15UL);
        BitConverter.TryWriteBytes(bytes, a);
        BitConverter.TryWriteBytes(bytes[8..], b);
        return new Guid(bytes);
    }

    private static ulong Mix(ulong z)
    {
        z += 0x9E3779B97F4A7C15UL;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
        return z ^ (z >> 31);
    }
}

// A painted biome (forest, desert...). Its shape is the chunks it owns; biomes may overlap and
// are drawn in layer order, then by Order within a layer. OnWater: a water style (swamp, deep
// ocean) from the registry's "water" type, kept on water instead of land.
public sealed record BiomeRegion(Guid Id, Guid LayerId, string Style, int Seed, float EdgeSoftness, double Order, bool OnWater = false) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Biome;
}

// Path: stride-3 geometry (x, y, width) from source to mouth.
public sealed record River(Guid Id, Guid LayerId, GeometryBlob Path, string Style, int Seed, Guid? JoinsRiver) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.River;
}

// One elevation authoring source. Data is owned by its SourceKind (see Elevation/RegionSource for
// "region"); nothing outside that kind reads it.
public sealed record ElevationSource(Guid Id, Guid LayerId, string SourceKind, int KindVersion, string Data) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Elevation;
}

// A built line on the map: a castle wall, town wall, palisade, fence, hedge... Style names a
// structure style (Structures/structure-styles.json, or a later registry entry) that says what the
// line is made of; Data is its shape as JSON (Structures/StructureShape: points in meters, closed,
// height, thickness, per-segment and per-vertex overrides such as towers and gates). StyleVersion
// pins the style's look; Seed varies stone and plank detail.
public sealed record Structure(Guid Id, Guid LayerId, string Style, int StyleVersion, int Seed, string Data) : IMapEntity, ILayered
{
    [JsonIgnore] public EntityKind Kind => EntityKind.Structure;
}

// Where a node sits in the relationship tree view (EntityId: the character or feature it shows).
public sealed record TreeNodePosition(Guid Id, Guid EntityId, float X, float Y) : IMapEntity
{
    [JsonIgnore] public EntityKind Kind => EntityKind.TreeNode;
}
