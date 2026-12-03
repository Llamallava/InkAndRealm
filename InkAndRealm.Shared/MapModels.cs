namespace InkAndRealm.Shared;

//This file contains the data transfer objects (DTOs) used for map-related 
//operations. These DTOs are used to transfer data between the client and server over HTTP, 
//and to represent the structure of maps, features, and related requests and responses.

//This is the map itself. 
//The client sends this to the server when saving, and the server sends this to the client when loading.
public sealed class MapDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string BackgroundColor { get; set; } = "#b8d4e8";
    public bool ShowGrid { get; set; } = true;
    public string MapStyle { get; set; } = "FullColor";
    public float Width { get; set; } = MapScale.DefaultMapWidthMeters;   // meters
    public float Height { get; set; } = MapScale.DefaultMapHeightMeters; // meters
    public List<TreeFeatureDto> Trees { get; set; } = new();
    public List<HouseFeatureDto> Houses { get; set; } = new();
    public List<CharacterFeatureDto> Characters { get; set; } = new();
    public List<AssetFeatureDto> Assets { get; set; } = new();
    public List<TitleFeatureDto> Titles { get; set; } = new();
    public List<AreaLayerDto> AreaLayers { get; set; } = new();
    public List<AreaPolygonDto> AreaPolygons { get; set; } = new();
    public List<TreeNodePositionDto> TreeNodePositions { get; set; } = new();
    // How elevation regions are drawn map-wide; a region can override each value.
    public ElevationDisplayDto ElevationDisplay { get; set; } = new();
}

//This is a summary of a map, used for listing maps without loading all the details.
public sealed class MapSummaryDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool IsPublished { get; set; }
}

//This is a summary of a published map, used for listing published maps with additional info.
public sealed class PublishedMapSummaryDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string AuthorName { get; set; } = string.Empty;
    public DateTime PublishedUtc { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
}

public sealed class MapEngagementDto
{
    public int MapId { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
}

public sealed class LikeMapRequest
{
    public int MapId { get; set; }
}

public sealed class PublishMapRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
}

public sealed class MapShareStatusDto
{
    public int MapId { get; set; }
    public string MapName { get; set; } = string.Empty;
    public string? ShareCode { get; set; }
    public bool IsOpen { get; set; }
    public DateTime? ExpiresUtc { get; set; }
}

public sealed class MapShareAccessRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
}

public sealed class RenameMapRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public string Name { get; set; } = string.Empty;
}

public sealed class DeleteMapRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public string ConfirmName { get; set; } = string.Empty;
}

// Map coordinates (X, Y) are meters. Style values are asset-registry style ids ("oak").
// AssetVersion pins the registry version that draws the object (0 = the style's latest).
public sealed class TreeFeatureDto
{
    public int Id { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public string TreeType { get; set; } = "oak";
    public int LayerIndex { get; set; }
    public float Size { get; set; } = 1f;
    public int AssetVersion { get; set; }
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }
    public int Seed { get; set; }
}

public sealed class HouseFeatureDto
{
    public int Id { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public string HouseType { get; set; } = "cottage";
    public int LayerIndex { get; set; }
    public float Size { get; set; } = 1f;
    public int AssetVersion { get; set; }
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }
    public int Seed { get; set; }
}

// A placed object of any asset type that has no built-in feature of its own (mountain, well, ...).
public sealed class AssetFeatureDto
{
    public int Id { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public string AssetType { get; set; } = string.Empty;
    public string Style { get; set; } = string.Empty;
    public string Variant { get; set; } = "default";
    public int AssetVersion { get; set; }
    public int LayerIndex { get; set; }
    public float Size { get; set; } = 1f;
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }
    public int Seed { get; set; }
}

public sealed class CharacterFeatureDto
{
    public int Id { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public string CharacterType { get; set; } = "villager";
    public int AssetVersion { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Background { get; set; } = string.Empty;
    public string Occupation { get; set; } = string.Empty;
    public string Personality { get; set; } = string.Empty;
    public int LayerIndex { get; set; }
    public List<CharacterRelationshipDto> Relationships { get; set; } = new();
}

public sealed class CharacterRelationshipDto
{
    public int Id { get; set; }
    public int TargetFeatureId { get; set; }
    public string TargetFeatureType { get; set; } = string.Empty;
    public List<string> RelationshipTypes { get; set; } = new();
    public string Description { get; set; } = string.Empty;
}

public sealed class TitleFeatureDto
{
    public int Id { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int? TargetFeatureId { get; set; }
    public float Size { get; set; } = 1f;
    public List<MapPointDto> Points { get; set; } = new();
}

public sealed class AddTreeRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public TreeFeatureDto Tree { get; set; } = new();
}

public sealed class AddHouseRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public HouseFeatureDto House { get; set; } = new();
}

//Characters are added with a separate request that includes relationships
//since relationships can be complex and involve multiple characters.
public sealed class MapEditsRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public string? BackgroundColor { get; set; }
    public bool? ShowGrid { get; set; }
    public string? MapStyle { get; set; }
    public float? Width { get; set; }
    public float? Height { get; set; }
    public List<AreaLayerDto> AreaLayers { get; set; } = new();
    public List<TreeFeatureDto> AddedTrees { get; set; } = new();
    public List<HouseFeatureDto> AddedHouses { get; set; } = new();
    public List<CharacterFeatureDto> AddedCharacters { get; set; } = new();
    public List<AssetFeatureDto> AddedAssets { get; set; } = new();
    public List<TitleFeatureDto> AddedTitles { get; set; } = new();
    public List<TreeFeatureDto> UpdatedTrees { get; set; } = new();
    public List<HouseFeatureDto> UpdatedHouses { get; set; } = new();
    public List<CharacterFeatureDto> UpdatedCharacters { get; set; } = new();
    public List<AssetFeatureDto> UpdatedAssets { get; set; } = new();
    public List<TitleFeatureDto> UpdatedTitles { get; set; } = new();
    public List<AddCharacterRelationshipDto> AddedRelationships { get; set; } = new();
    public List<UpdateCharacterRelationshipDto> UpdatedRelationships { get; set; } = new();
    public List<int> DeletedRelationshipIds { get; set; } = new();
    public List<int> DeletedTreeIds { get; set; } = new();
    public List<int> DeletedHouseIds { get; set; } = new();
    public List<int> DeletedCharacterIds { get; set; } = new();
    public List<int> DeletedAssetIds { get; set; } = new();
    public List<int> DeletedTitleIds { get; set; } = new();
    public List<AreaPolygonDto> AddedWaterPolygons { get; set; } = new();
    public List<int> DeletedWaterPolygonIds { get; set; } = new();
    public List<AreaPolygonDto> UpdatedWaterPolygons { get; set; } = new();
    public List<AreaPolygonDto> AddedLandPolygons { get; set; } = new();
    public List<int> DeletedLandPolygonIds { get; set; } = new();
    public List<AreaPolygonDto> UpdatedLandPolygons { get; set; } = new();
    public List<AreaPolygonDto> AddedElevationPolygons { get; set; } = new();
    public List<int> DeletedElevationPolygonIds { get; set; } = new();
    public List<AreaPolygonDto> UpdatedElevationPolygons { get; set; } = new();
    public ElevationDisplayDto? ElevationDisplay { get; set; }
}

public sealed class AddCharacterRelationshipDto
{
    public int SourceCharacterId { get; set; }
    public int TargetFeatureId { get; set; }
    public List<string> RelationshipTypes { get; set; } = new();
    public string Description { get; set; } = string.Empty;
    public bool CreateReciprocal { get; set; }
    public List<string>? ReciprocalRelationshipTypes { get; set; }
    public string? ReciprocalDescription { get; set; }
}

public sealed class UpdateCharacterRelationshipDto
{
    public int Id { get; set; }
    public int SourceCharacterId { get; set; }
    public int TargetFeatureId { get; set; }
    public List<string> RelationshipTypes { get; set; } = new();
    public string Description { get; set; } = string.Empty;
}

public sealed class TreeNodePositionDto
{
    public int FeatureId { get; set; }
    public string FeatureType { get; set; } = string.Empty;
    public float X { get; set; }
    public float Y { get; set; }
}

public sealed class SaveTreeNodePositionsRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public int MapId { get; set; }
    public bool ClearAll { get; set; }
    public List<TreeNodePositionDto> Positions { get; set; } = new();
}

public sealed class CreateMapRequest
{
    public int? UserId { get; set; }
    public string? SessionToken { get; set; }
    public string? Name { get; set; }
}

public sealed class AreaLayerDto
{
    public string LayerKey { get; set; } = string.Empty;
    public int LayerIndex { get; set; }
    public string FeatureType { get; set; } = string.Empty;
    public string? Name { get; set; }
}

public sealed class AreaPolygonDto
{
    public int Id { get; set; }
    public string FeatureType { get; set; } = string.Empty;
    public int LayerIndex { get; set; }
    public List<MapPointDto> Points { get; set; } = new();
    public bool UseCurves { get; set; } = true;
    public string? Style { get; set; }
    // Set only when FeatureType is "Elevation". Points are the region's footprint (where the
    // slope meets the surrounding ground); the slope runs inward from it.
    public ElevationDto? Elevation { get; set; }
}

// One elevation region: a raised or lowered area of ground. See ElevationModel for the shape.
public sealed class ElevationDto
{
    // Meters, relative to the ground the region sits on (its parent region's top, or the map).
    // Positive raises, negative lowers.
    public float HeightMeters { get; set; } = ElevationRules.DefaultHeightMeters;

    // Steepest angle of the edge slope in degrees; 90 is a vertical cliff.
    public float SlopeAngle { get; set; } = ElevationRules.DefaultSlopeAngle;

    // Per-vertex angle overrides, parallel to the polygon's Points (null = use SlopeAngle).
    // The angle blends smoothly along each edge between its two vertices.
    public List<float?> VertexSlopeAngles { get; set; } = new();

    // Asset-registry style id of the "cliff" type used for wall faces; null = the built-in inked cliff.
    public string? WallStyle { get; set; }

    // Per-region overrides of the map-wide display settings (null = use the map's setting).
    public bool? ShowWallFaces { get; set; }
    public bool? ShowHatching { get; set; }
    public bool? ShowContours { get; set; }
    public bool? ShowRimOutline { get; set; }
    public float? ContourIntervalMeters { get; set; }
}

// Map-wide elevation drawing settings.
public sealed class ElevationDisplayDto
{
    public bool ShowWallFaces { get; set; } = true;
    public bool ShowHatching { get; set; } = true;
    public bool ShowContours { get; set; }
    public bool ShowRimOutline { get; set; } = true;
    public float ContourIntervalMeters { get; set; } = ElevationRules.DefaultContourIntervalMeters;
}

public sealed class MapPointDto
{
    public float X { get; set; }
    public float Y { get; set; }
}

//This is the data sent to the client to render the map. It includes all the features and the view state.
public sealed class MapRenderStateDto
{
    public List<MapPointFeatureDto> PointFeatures { get; set; } = new();
    public List<MapTitleFeatureDto> TitleFeatures { get; set; } = new();
    public List<AreaLayerDto> AreaLayers { get; set; } = new();
    public List<AreaPolygonDto> AreaPolygons { get; set; } = new();
    public AreaPolygonDto? ActivePolygon { get; set; }
    public List<AreaPolygonDto> ActivePolygons { get; set; } = new();
    public AreaPolygonDto? EditPolygon { get; set; }
    public MapPointFeatureDto? EditPointFeature { get; set; }
    public int? EditPolygonPointIndex { get; set; }
    public int? EditPolygonEdgeIndex { get; set; }
    public bool EditPolygonCenterActive { get; set; }
    public BrushPreviewDto? BrushPreview { get; set; }
    public MapViewStateDto ViewState { get; set; } = new();
    public bool ShowGrid { get; set; } = true;
    public string BackgroundColor { get; set; } = "#b8d4e8";
    public string MapStyle { get; set; } = "FullColor";
    public ElevationDisplayDto ElevationDisplay { get; set; } = new();
    // Elevation region outlines and vertex handles are drawn (Edit and Elevation tools).
    public bool ShowElevationOutlines { get; set; }
    // Id of the elevation region selected in the editor (its outline is highlighted).
    public int? SelectedElevationId { get; set; }
    // When EditPolygon is an elevation region: the height of the ground its outline sits on,
    // kept fixed by the editor while the region is selected so its handles stay under the cursor.
    public float? EditElevationBase { get; set; }
}

public sealed class BrushPreviewDto
{
    public float X { get; set; }
    public float Y { get; set; }
    public float Radius { get; set; }
    public bool IsActive { get; set; }
}

// One placed object as the canvas renderer (mapDemo.js) sees it.
public sealed class MapPointFeatureDto
{
    public string FeatureType { get; set; } = string.Empty;   // Tree, House, Character or Asset
    public string? AssetType { get; set; }                    // registry type, for FeatureType "Asset"
    public float X { get; set; }
    public float Y { get; set; }
    public string StyleKey { get; set; } = string.Empty;
    public string? Variant { get; set; }
    public int AssetVersion { get; set; }
    public bool IsStaged { get; set; }
    public float Size { get; set; } = 1f;
    public float Rotation { get; set; }
    public bool MirrorX { get; set; }
    public int Seed { get; set; }
}

public sealed class MapTitleFeatureDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public float X { get; set; }
    public float Y { get; set; }
    public bool IsStaged { get; set; }
    public float Size { get; set; } = 1f;
    public List<MapPointDto> Points { get; set; } = new();
}

public sealed class MapViewStateDto
{
    public float ViewX { get; set; }
    public float ViewY { get; set; }
    public float Zoom { get; set; } = 1f;
    public float MapWidth { get; set; }
    public float MapHeight { get; set; }
}
