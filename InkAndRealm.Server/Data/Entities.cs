using InkAndRealm.Shared;
using Microsoft.EntityFrameworkCore;
using System;

namespace InkAndRealm.Server.Data;

[Index(nameof(UsernameNormalized), IsUnique = true)]
public sealed class UserEntity
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string UsernameNormalized { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    public List<MapEntity> Maps { get; set; } = new();
    public List<SessionEntity> Sessions { get; set; } = new();
}

[Index(nameof(Token), IsUnique = true)]
public sealed class SessionEntity
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public UserEntity? User { get; set; }
    public string Token { get; set; } = string.Empty;
    public DateTime CreatedUtc { get; set; }
    public DateTime? ExpiresUtc { get; set; }
}

public sealed class MapEntity
{
    public int Id { get; set; }
    public int? UserId { get; set; }
    public UserEntity? User { get; set; }
    public string Name { get; set; } = string.Empty;
    public float Width { get; set; }
    public float Height { get; set; }
    public bool IsPublished { get; set; }
    public DateTime? PublishedUtc { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
    public string BackgroundColor { get; set; } = "#b8d4e8";
    public bool ShowGrid { get; set; } = true;
    public string MapStyle { get; set; } = "FullColor";

    // How elevation regions are drawn map-wide (each region can override these).
    public bool ElevationShowWallFaces { get; set; } = true;
    public bool ElevationShowHatching { get; set; } = true;
    public bool ElevationShowContours { get; set; }
    public bool ElevationShowRimOutline { get; set; } = true;
    public float ElevationContourIntervalMeters { get; set; } = ElevationRules.DefaultContourIntervalMeters;

    public MapShareEntity? Share { get; set; }
    public List<FeatureEntity> Features { get; set; } = new();
    public List<MapLayerEntity> Layers { get; set; } = new();
}

[Index(nameof(ShareCode), IsUnique = true)]
[Index(nameof(MapId), IsUnique = true)]
public sealed class MapShareEntity
{
    public int Id { get; set; }
    public int MapId { get; set; }
    public MapEntity? Map { get; set; }
    public string ShareCode { get; set; } = string.Empty;
    public bool IsOpen { get; set; }
    public DateTime CreatedUtc { get; set; }
    public DateTime UpdatedUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
}

public sealed class MapLayerEntity
{
    public int Id { get; set; }
    public int MapId { get; set; }
    public MapEntity? Map { get; set; }
    public string LayerKey { get; set; } = string.Empty;
    public int LayerIndex { get; set; }
    public string FeatureType { get; set; } = string.Empty;
}

public abstract class FeatureEntity
{
    public int Id { get; set; }
    public int MapId { get; set; }
    public MapEntity? Map { get; set; }
    public bool AllowPointPlacement { get; set; }
    public int ZIndex { get; set; }
    public List<FeaturePointEntity> Points { get; set; } = new();
}

// Everything placed as a single object (trees, houses, characters, generic assets). The look comes
// from the asset registry (InkAndRealm.Client/wwwroot/assets, see ASSET_GUIDE.md).
public abstract class PointFeatureEntity : FeatureEntity
{
    // Registry version that draws this object. 0 = follow the style's latest version (older rows,
    // and styles that only have a placeholder). Approved versions are frozen, so a pinned object
    // always looks the same.
    public int AssetVersion { get; set; }

    // Degrees clockwise about the anchor. Stored now; the editor has no rotate/mirror control yet.
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }

    // Seed for anything procedural about this object (see the asset's generator). Assigned once at
    // placement and saved, so the same object always regenerates the same way.
    public int Seed { get; set; }
}

public abstract class AreaFeatureEntity : FeatureEntity
{
}

public sealed class TitleFeatureEntity : FeatureEntity
{
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int? TargetFeatureId { get; set; }
    public float Size { get; set; } = 1f;
}

public sealed class TreeFeatureEntity : PointFeatureEntity
{
    // Registry style id, e.g. "oak". Any style in the registry is valid; there is no fixed list.
    public string TreeType { get; set; } = "oak";
    public float Size { get; set; } = 1f;
}

public sealed class HouseFeatureEntity : PointFeatureEntity
{
    // Registry style id, e.g. "cottage".
    public string HouseType { get; set; } = "cottage";
    public float Size { get; set; } = 1f;
}

public sealed class LandFeatureEntity : AreaFeatureEntity
{
    // Registry style id of the land texture, e.g. "plains".
    public string LandType { get; set; } = "plains";
    public ElevationType ElevationType { get; set; }
}

// A raised or lowered area of ground (see InkAndRealm.Shared.ElevationModel). Points are the
// footprint; each point's SlopeAngle is an optional per-vertex override of SlopeAngle.
public sealed class ElevationFeatureEntity : AreaFeatureEntity
{
    public float HeightMeters { get; set; } = ElevationRules.DefaultHeightMeters;
    public float SlopeAngle { get; set; } = ElevationRules.DefaultSlopeAngle;
    // Registry style id of the "cliff" asset type for wall faces; null = built-in inked cliff.
    public string? WallStyle { get; set; }
    // Per-region overrides of the map's display settings (null = follow the map).
    public bool? ShowWallFaces { get; set; }
    public bool? ShowHatching { get; set; }
    public bool? ShowContours { get; set; }
    public bool? ShowRimOutline { get; set; }
    public float? ContourIntervalMeters { get; set; }
}

public sealed class WaterFeatureEntity : AreaFeatureEntity
{
    public WaterType WaterType { get; set; }
    public bool UseCurves { get; set; } = true;
}

public sealed class BridgeFeatureEntity : AreaFeatureEntity
{
    public BridgeType BridgeType { get; set; }
}

public sealed class TownFeatureEntity : AreaFeatureEntity
{
    public TownType TownType { get; set; }
    public List<TownStructureEntity> Structures { get; set; } = new();
}

public sealed class TownStructureEntity
{
    public int Id { get; set; }
    public int TownFeatureId { get; set; }
    public TownFeatureEntity? Town { get; set; }
    public TownStructureType TownStructureType { get; set; }
    public float RelativeX { get; set; }
    public float RelativeY { get; set; }
    public string TextureKey { get; set; } = string.Empty;
}

// Any registry asset type that has no built-in feature of its own (mountains, wells, ...).
// New asset types need no code or schema change: the registry defines them.
public sealed class AssetFeatureEntity : PointFeatureEntity
{
    public string AssetType { get; set; } = string.Empty;
    public string Style { get; set; } = string.Empty;
    public string Variant { get; set; } = "default";
    public float Size { get; set; } = 1f;
}

public sealed class CharacterFeatureEntity : PointFeatureEntity
{
    // Registry style id of the character's look, e.g. "villager".
    public string CharacterType { get; set; } = "villager";
    public string Name { get; set; } = string.Empty;
    public string Background { get; set; } = string.Empty;
    public string Occupation { get; set; } = string.Empty;
    public string Personality { get; set; } = string.Empty;
    public List<FeatureRelationshipEntity> Relationships { get; set; } = new();
}

public sealed class FeatureRelationshipEntity
{
    public int Id { get; set; }
    public int SourceCharacterId { get; set; }
    public CharacterFeatureEntity? SourceCharacter { get; set; }
    public int TargetFeatureId { get; set; }
    public FeatureEntity? TargetFeature { get; set; }
    public string RelationshipType { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
}

public sealed class FeaturePointEntity
{
    public int Id { get; set; }
    public int FeatureId { get; set; }
    public FeatureEntity? Feature { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public int SortOrder { get; set; }
    // Elevation regions only: this vertex's edge angle override in degrees (null = region default).
    public float? SlopeAngle { get; set; }
}

[Index(nameof(MapId), nameof(FeatureId), nameof(FeatureType), IsUnique = true)]
public sealed class TreeNodePositionEntity
{
    public int Id { get; set; }
    public int MapId { get; set; }
    public MapEntity? Map { get; set; }
    public int FeatureId { get; set; }
    public string FeatureType { get; set; } = string.Empty;
    public float X { get; set; }
    public float Y { get; set; }
}

public enum ElevationType
{
    Low,
    Medium,
    High
}

public enum WaterType
{
    Lake,
    River,
    Ocean
}

public enum BridgeType
{
    Stone,
    Wooden,
    Rope
}

public enum TownType
{
    Hamlet,
    Village,
    City
}

public enum TownStructureType
{
    House,
    Market,
    Tavern,
    Temple
}
