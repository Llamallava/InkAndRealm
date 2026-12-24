using InkAndRealm.Shared.Document;

namespace InkAndRealm.Server.Data;

// Database rows. Map content rows mirror the immutable records in InkAndRealm.Shared/Document one
// to one; CopyFrom/ToEntity convert between them. GUID keys come from the client.

public sealed class UserRow
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string UsernameNormalized { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string EmailNormalized { get; set; } = string.Empty;
    // Password sign-in is refused until the owner opens the confirmation link (or proves the
    // address another way: a password reset link, or Google vouching for it).
    public bool EmailConfirmed { get; set; }
    // Null for accounts that only sign in with Google.
    public string? PasswordHash { get; set; }
    // Google's stable account id (the ID token's "sub"), once the account has signed in with Google.
    public string? GoogleSubject { get; set; }
    public DateTime CreatedUtc { get; set; }
}

public enum AccountTokenPurpose
{
    ConfirmEmail = 1,
    ResetPassword = 2
}

// Single-use links sent by email. Like sessions, only the SHA-256 of the token is stored.
public sealed class AccountTokenRow
{
    public long Id { get; set; }
    public int UserId { get; set; }
    public UserRow? User { get; set; }
    public AccountTokenPurpose Purpose { get; set; }
    public byte[] TokenHash { get; set; } = Array.Empty<byte>();
    public DateTime CreatedUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
}

public sealed class SessionRow
{
    public long Id { get; set; }
    public int UserId { get; set; }
    public UserRow? User { get; set; }
    // SHA-256 of the bearer token; the token itself is never stored.
    public byte[] TokenHash { get; set; } = Array.Empty<byte>();
    public DateTime CreatedUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
}

public sealed class MapRow
{
    public Guid Id { get; set; }
    public int OwnerId { get; set; }
    public UserRow? Owner { get; set; }
    public long Revision { get; set; }
    public DateTime CreatedUtc { get; set; }
    public DateTime UpdatedUtc { get; set; }

    // MapSettings
    public string Name { get; set; } = string.Empty;
    public float Width { get; set; }
    public float Height { get; set; }
    public string Background { get; set; } = "#b8d4e8";
    public bool ShowGrid { get; set; } = true;
    public string MapStyle { get; set; } = MapSettings.FullColor;
    public bool BaseIsLand { get; set; } = true;
    public float CoastRoughness { get; set; } = MapSettings.DefaultCoastRoughness;
    public int Seed { get; set; }
    public Guid LandMaskId { get; set; }
    public float ChunkSize { get; set; }
    public bool ElevationShowWallFaces { get; set; } = true;
    public bool ElevationShowHatching { get; set; } = true;
    public bool ElevationShowContours { get; set; }
    public bool ElevationShowRimOutline { get; set; } = true;
    public float ElevationContourInterval { get; set; } = 10f;
    public bool CoastVisible { get; set; } = true;
    public bool CoastLocked { get; set; }
    public string Units { get; set; } = MapSettings.Metric;

    // Gallery
    public bool IsPublished { get; set; }
    public DateTime? PublishedUtc { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }

    public MapSettings ToSettings() => new(
        Id, Name, Width, Height, Background, ShowGrid, MapStyle, BaseIsLand, CoastRoughness, Seed, LandMaskId, ChunkSize,
        new ElevationDisplay(ElevationShowWallFaces, ElevationShowHatching, ElevationShowContours, ElevationShowRimOutline, ElevationContourInterval))
    {
        CoastVisible = CoastVisible,
        CoastLocked = CoastLocked,
        Units = Units
    };

    public void CopyFrom(MapSettings s)
    {
        Name = s.Name;
        Width = s.Width;
        Height = s.Height;
        Background = s.Background;
        ShowGrid = s.ShowGrid;
        MapStyle = s.MapStyle;
        BaseIsLand = s.BaseIsLand;
        CoastRoughness = s.CoastRoughness;
        Seed = s.Seed;
        LandMaskId = s.LandMaskId;
        ChunkSize = s.ChunkSize;
        ElevationShowWallFaces = s.Elevation.ShowWallFaces;
        ElevationShowHatching = s.Elevation.ShowHatching;
        ElevationShowContours = s.Elevation.ShowContours;
        ElevationShowRimOutline = s.Elevation.ShowRimOutline;
        ElevationContourInterval = s.Elevation.ContourIntervalMeters;
        CoastVisible = s.CoastVisible;
        CoastLocked = s.CoastLocked;
        Units = s.Units;
    }
}

public sealed class MapShareRow
{
    public Guid MapId { get; set; }
    public string ShareCode { get; set; } = string.Empty;
    public bool IsOpen { get; set; }
    public DateTime CreatedUtc { get; set; }
    public DateTime UpdatedUtc { get; set; }
    // Null = until the owner turns the link off. Only codes from before links were permanent have one.
    public DateTime? ExpiresUtc { get; set; }
}

// One account's like of a published map; MapRow.LikeCount is kept in step (see LikeService).
public sealed class MapLikeRow
{
    public Guid MapId { get; set; }
    public MapRow? Map { get; set; }
    public int UserId { get; set; }
    public UserRow? User { get; set; }
    public DateTime CreatedUtc { get; set; }
}

// Someone the owner invited to view the map from their own account (see PlayerService).
public sealed class MapPlayerRow
{
    public Guid MapId { get; set; }
    public MapRow? Map { get; set; }
    public int UserId { get; set; }
    public UserRow? User { get; set; }
    public DateTime InvitedUtc { get; set; }
}

// A picture of a published map for the gallery (see ThumbnailService).
public sealed class MapThumbnailRow
{
    public Guid MapId { get; set; }
    public MapRow? Map { get; set; }
    // The map revision the picture shows; it is only used while the map is still at it.
    public long Revision { get; set; }
    public string ContentType { get; set; } = string.Empty;
    public byte[] Image { get; set; } = Array.Empty<byte>();
    public DateTime UpdatedUtc { get; set; }
}

// Base of every map content row.
public abstract class ContentRow
{
    public Guid Id { get; set; }
    public Guid MapId { get; set; }
}

public interface IContentRow<TEntity> where TEntity : IMapEntity
{
    void CopyFrom(TEntity entity);
    TEntity ToEntity();
}

public sealed class LayerRow : ContentRow, IContentRow<Layer>
{
    public Guid? ParentId { get; set; }
    public string Name { get; set; } = string.Empty;
    public double SortOrder { get; set; }
    public bool Visible { get; set; } = true;
    public bool Locked { get; set; }
    public bool GmOnly { get; set; }

    public void CopyFrom(Layer e) { ParentId = e.ParentId; Name = e.Name; SortOrder = e.Order; Visible = e.Visible; Locked = e.Locked; GmOnly = e.GmOnly; }
    public Layer ToEntity() => new(Id, ParentId, Name, SortOrder, Visible, Locked, GmOnly);
}

public sealed class PlacedObjectRow : ContentRow, IContentRow<PlacedObject>
{
    public Guid LayerId { get; set; }
    public string AssetType { get; set; } = string.Empty;
    public string Style { get; set; } = string.Empty;
    public string Variant { get; set; } = "default";
    public int AssetVersion { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public float Size { get; set; } = 1f;
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }
    public int Seed { get; set; }

    public void CopyFrom(PlacedObject e)
    {
        LayerId = e.LayerId; AssetType = e.AssetType; Style = e.Style; Variant = e.Variant; AssetVersion = e.AssetVersion;
        X = e.X; Y = e.Y; Size = e.Size; Rotation = e.Rotation; MirrorX = e.MirrorX; Seed = e.Seed;
    }

    public PlacedObject ToEntity() => new(Id, LayerId, AssetType, Style, Variant, AssetVersion, X, Y, Size, Rotation, MirrorX, Seed);
}

public sealed class CharacterRow : ContentRow, IContentRow<Character>
{
    public Guid LayerId { get; set; }
    public string Style { get; set; } = string.Empty;
    public int AssetVersion { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public float Size { get; set; } = 1f;
    public int Seed { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Background { get; set; } = string.Empty;
    public string Occupation { get; set; } = string.Empty;
    public string Personality { get; set; } = string.Empty;

    public void CopyFrom(Character e)
    {
        LayerId = e.LayerId; Style = e.Style; AssetVersion = e.AssetVersion; X = e.X; Y = e.Y; Size = e.Size; Seed = e.Seed;
        Name = e.Name; Background = e.Background; Occupation = e.Occupation; Personality = e.Personality;
    }

    public Character ToEntity() => new(Id, LayerId, Style, AssetVersion, X, Y, Size, Seed, Name, Background, Occupation, Personality);
}

public sealed class RelationshipRow : ContentRow, IContentRow<Relationship>
{
    public Guid SourceId { get; set; }
    public Guid TargetId { get; set; }
    public string Type { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;

    public void CopyFrom(Relationship e) { SourceId = e.SourceId; TargetId = e.TargetId; Type = e.Type; Description = e.Description; }
    public Relationship ToEntity() => new(Id, SourceId, TargetId, Type, Description);
}

public sealed class TitleRow : ContentRow, IContentRow<Title>
{
    public Guid LayerId { get; set; }
    public string Name { get; set; } = string.Empty;
    public float X { get; set; }
    public float Y { get; set; }
    public float Size { get; set; } = 1f;
    public Guid? TargetId { get; set; }
    public byte[]? Area { get; set; }
    public string Note { get; set; } = string.Empty;
    public string GmNote { get; set; } = string.Empty;
    public bool Pin { get; set; }

    public void CopyFrom(Title e)
    {
        LayerId = e.LayerId; Name = e.Name; X = e.X; Y = e.Y; Size = e.Size; TargetId = e.TargetId; Area = e.Area?.UnsafeBytes;
        Note = e.Note; GmNote = e.GmNote; Pin = e.Pin;
    }

    public Title ToEntity() => new(Id, LayerId, Name, X, Y, Size, TargetId, Area is null ? null : new GeometryBlob(Area), Note, GmNote, Pin);
}

public sealed class RegionChunkRow : ContentRow, IContentRow<RegionChunk>
{
    public Guid OwnerId { get; set; }
    public int Cx { get; set; }
    public int Cy { get; set; }
    public byte[] Geometry { get; set; } = Array.Empty<byte>();

    public void CopyFrom(RegionChunk e) { OwnerId = e.OwnerId; Cx = e.Cx; Cy = e.Cy; Geometry = e.Geometry.UnsafeBytes; }
    public RegionChunk ToEntity() => new(Id, OwnerId, Cx, Cy, new GeometryBlob(Geometry));
}

public sealed class BiomeRow : ContentRow, IContentRow<BiomeRegion>
{
    public Guid LayerId { get; set; }
    public string Style { get; set; } = string.Empty;
    public int Seed { get; set; }
    public float EdgeSoftness { get; set; }
    public double SortOrder { get; set; }
    public bool OnWater { get; set; }

    public void CopyFrom(BiomeRegion e) { LayerId = e.LayerId; Style = e.Style; Seed = e.Seed; EdgeSoftness = e.EdgeSoftness; SortOrder = e.Order; OnWater = e.OnWater; }
    public BiomeRegion ToEntity() => new(Id, LayerId, Style, Seed, EdgeSoftness, SortOrder, OnWater);
}

public sealed class RiverRow : ContentRow, IContentRow<River>
{
    public Guid LayerId { get; set; }
    public byte[] Path { get; set; } = Array.Empty<byte>();
    public string Style { get; set; } = string.Empty;
    public int Seed { get; set; }
    public Guid? JoinsRiver { get; set; }

    public void CopyFrom(River e) { LayerId = e.LayerId; Path = e.Path.UnsafeBytes; Style = e.Style; Seed = e.Seed; JoinsRiver = e.JoinsRiver; }
    public River ToEntity() => new(Id, LayerId, new GeometryBlob(Path), Style, Seed, JoinsRiver);
}

public sealed class ElevationSourceRow : ContentRow, IContentRow<ElevationSource>
{
    public Guid LayerId { get; set; }
    public string SourceKind { get; set; } = string.Empty;
    public int KindVersion { get; set; }
    public string Data { get; set; } = string.Empty;

    public void CopyFrom(ElevationSource e) { LayerId = e.LayerId; SourceKind = e.SourceKind; KindVersion = e.KindVersion; Data = e.Data; }
    public ElevationSource ToEntity() => new(Id, LayerId, SourceKind, KindVersion, Data);
}

public sealed class StructureRow : ContentRow, IContentRow<Structure>
{
    public Guid LayerId { get; set; }
    public string Style { get; set; } = string.Empty;
    public int StyleVersion { get; set; }
    public int Seed { get; set; }
    public string Data { get; set; } = string.Empty;

    public void CopyFrom(Structure e) { LayerId = e.LayerId; Style = e.Style; StyleVersion = e.StyleVersion; Seed = e.Seed; Data = e.Data; }
    public Structure ToEntity() => new(Id, LayerId, Style, StyleVersion, Seed, Data);
}

public sealed class TreeNodeRow : ContentRow, IContentRow<TreeNodePosition>
{
    public Guid EntityId { get; set; }
    public float X { get; set; }
    public float Y { get; set; }

    public void CopyFrom(TreeNodePosition e) { EntityId = e.EntityId; X = e.X; Y = e.Y; }
    public TreeNodePosition ToEntity() => new(Id, EntityId, X, Y);
}
