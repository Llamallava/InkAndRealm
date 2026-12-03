using System;
using System.Net;
using System.Net.Http.Json;
using System.Linq;
using System.Text.Json;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Routing;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;
using InkAndRealm.Shared;
using InkAndRealm.Client.State;

namespace InkAndRealm.Client.Pages;

// Code-behind for MapEditor.razor.
// Separated from markup to keep template and logic in distinct, navigable files.
public partial class MapEditor
{
    // ── Constants & Fields ────────────────────────────────────────────────────────
    // Fields are grouped below by topic with // ── banners.
    // See also: Static Definitions, Computed Properties, and method sections below.

    private const string CanvasId = "map-demo-canvas";
    // ── Relationship staging ────────────────────────────────────────────────────────
    // Adds/updates/deletes are buffered in these three collections until the next save.
    // StageRelationship() also mirrors pending adds into _liveCharacters so ComputeDiff
    // can pick them up without a separate pass.
    private readonly List<AddCharacterRelationshipDto> _stagedRelationships = new();
    private readonly Dictionary<int, UpdateCharacterRelationshipDto> _updatedRelationships = new();
    private readonly Dictionary<int, (int SourceCharacterId, int TargetFeatureId)> _deletedRelationships = new();
    // World units are meters; zoom is CSS pixels per meter (see InkAndRealm.Shared/MapScale.cs).
    private const float MinMapWidth = MapScale.MinMapSizeMeters;
    private const float MaxMapWidth = MapScale.MaxMapSizeMeters;
    private const float MinMapHeight = MapScale.MinMapSizeMeters;
    private const float MaxMapHeight = MapScale.MaxMapSizeMeters;
    private float _mapWidth = MapScale.DefaultMapWidthMeters;
    private float _mapHeight = MapScale.DefaultMapHeightMeters;
    private float MapWidth => _mapWidth;
    private float MapHeight => _mapHeight;
    // Lower zoom bound adapts so large maps can always be zoomed out to fit the screen.
    // Furthest out: the whole map fits (with a margin). Closest in: one house fills the view.
    private float MinZoom => MathF.Min(FitZoom * 0.9f, MaxZoom);
    private const float MaxZoom = MapScale.MaxZoomPixelsPerMeter;
    // The canvas backing store now tracks its on-screen size (see syncCanvasSize in mapDemo.js),
    // so "canvas pixels" and CSS pixels are the same unit. The old fixed 1000×600 store was
    // stretched to fill the stage, which distorted sprites and blurred them.
    private const float DefaultCanvasWidth = 1000f;
    private const float DefaultCanvasHeight = 600f;
    private float CanvasWidth => _canvasClientWidth;
    private float CanvasHeight => _canvasClientHeight;
    private float FitZoom => Math.Min(CanvasWidth / Math.Max(1f, MapWidth), CanvasHeight / Math.Max(1f, MapHeight));
    private const float RelationshipTreeCanvasWidth = 1400f;
    private const float RelationshipTreeCanvasHeight = 900f;
    private const float RelationshipTreeMinZoom = 1f;
    private const float RelationshipTreeMaxZoom = 4f;
    private const float RelationshipTreeZoomStep = 1.12f;
    private float _canvasClientWidth = DefaultCanvasWidth;
    private float _canvasClientHeight = DefaultCanvasHeight;
    private float _lastX;
    private float _lastY;
    private bool _hasLastPlacement;
    // ── Viewport — all in map-world coordinates, not screen/CSS pixels ─────────────
    private float _viewX;
    private float _viewY;
    private float _zoom = 1f;
    private bool _isPanning;
    private float _panStartX;
    private float _panStartY;
    private float _panOriginX;
    private float _panOriginY;
    // mousedown starts a candidate; a move > PanDragThreshold promotes it to a pan,
    // while a mouseup without moving commits it as a click.
    private bool _isPanCandidate;
    private float _panCandidateStartX;
    private float _panCandidateStartY;
    private bool _isLoading;
    private bool _mapJustLoaded;
    private bool _isSaving;
    private bool _hasMap;
    // Status text guides the user ("Land can only be placed with the Polygon tool", "Changes saved"…).
    // It is now shown in the stage's hint pill; the version counter lets the pill re-animate
    // even when the same message is set twice in a row.
    private string _statusText = string.Empty;
    private int _statusVersion;
    private DateTime _statusSetAtUtc = DateTime.MinValue;
    private string _statusMessage
    {
        get => _statusText;
        set
        {
            var next = value ?? string.Empty;
            var now = DateTime.UtcNow;
            // Re-show the hint for new text, or for repeated text after a pause; messages set
            // continuously during a drag/brush stroke don't restart the animation.
            if (!string.Equals(next, _statusText, StringComparison.Ordinal) || (now - _statusSetAtUtc).TotalSeconds > 1.5)
            {
                _statusVersion++;
            }

            _statusText = next;
            _statusSetAtUtc = now;
        }
    }
    private bool _isRelationshipTreeOpen;
    // Set when navigating to a character editor from the Character Tree; causes DoneEditing to
    // reopen the tree instead of returning to the normal editor state.
    private bool _areYouComingToTheTree;
    private bool _isRelationshipTreeLoading;
    private string _relationshipTreeStatusMessage = string.Empty;
    private float _relationshipTreeZoom = 1f;
    private float _relationshipTreeViewX;
    private float _relationshipTreeViewY;
    private bool _isRelationshipTreePanning;
    private bool _relationshipTreeSuppressNodeClick;
    private float _relationshipTreePanStartClientX;
    private float _relationshipTreePanStartClientY;
    private float _relationshipTreePanOriginX;
    private float _relationshipTreePanOriginY;
    private readonly List<RelationshipTreeNode> _relationshipTreeNodes = new();
    private readonly List<RelationshipTreeMergedEdge> _relationshipTreeMergedEdges = new();
    private readonly Dictionary<int, RelationshipTreeNode> _relationshipTreeNodeLookup = new();
    private RelationshipTreeNode? _draggingNode;
    private float _nodeDragStartClientX;
    private float _nodeDragStartClientY;
    private float _nodeDragStartNodeX;
    private float _nodeDragStartNodeY;
    private float _nodeDragClientToSvgScaleX = 1f;
    private float _nodeDragClientToSvgScaleY = 1f;
    private bool _nodeDragMoved;
    private bool _isSavingTreePositions;
    private bool _isRecalculatePromptOpen;
    // ── Undo/redo ────────────────────────────────────────────────────────────────────
    // Characters are NOT stored in UndoState — their field edits are detected at save
    // time by ComputeDiff. Undo only covers spatial/layer/polygon changes.
    // A "batch" collapses an entire brush stroke or eraser drag into one undo step.
    private readonly List<UndoState> _undoStack = new();
    private readonly List<UndoState> _redoStack = new();
    private UndoBatchKind _undoBatchKind = UndoBatchKind.None;
    private bool _undoBatchPushed;
    private bool _isUndoing;
    private bool _isRedoing;
    private DotNetObjectReference<MapEditor>? _undoShortcutRef;
    private bool IsLoggedIn => UserState.CurrentUser is not null;
    private PlacementType _placementType = PlacementType.Tree;
    private PlacementType? _styleMenuOpenFor = null;
    private readonly Dictionary<PlacementType, string> _selectedStyleByPlacement = new()
    {
        { PlacementType.Tree, "oak" },
        { PlacementType.House, "cottage" },
        { PlacementType.Character, "villager" },
        { PlacementType.Water, "Water" },
        { PlacementType.Land, "plains" },
        { PlacementType.Title, "Title" }
    };
    private MapToolType _activeTool = MapToolType.Point;
    private bool _isBrushing;
    private bool _isErasing;
    private float _brushLastX;
    private float _brushLastY;
    private int _brushStrokeCount;
    private int _brushTightness = 6;
    private int _brushSize = 5;
    private int _polygonDensity = 6;
    private float _brushCursorX;
    private float _brushCursorY;
    private bool _hasBrushCursor;
    private float _eraseLastX;
    private float _eraseLastY;
    private int _eraseCount;
    // Brush radius is in screen pixels (divided by zoom), so the brush feels the same at any zoom.
    // Item spacing is a multiple of the selected asset's footprint width (meters, from the registry),
    // so trees pack by tree size and houses by house size.
    private const float BrushMinSpacing = 0.5f;
    private const float BrushMaxSpacing = 3f;
    private const float BrushMinRadius = 4f;
    private const float BrushMaxRadius = 48f;
    private const int BrushMaxPointsPerStamp = 220;
    private const float PointSizeMin = 0.1f;
    private const float PointSizeMax = 5f;
    private const float PointSizeStep = 0.1f;
    private const int TitleNameMaxLength = 128;
    private const int CharacterFieldMaxLength = 512;
    private const float TitleSizeMin = 0.5f;
    private const float TitleSizeMax = 3f;
    private const float TitleSizeStep = 0.1f;
    private const float EraseMinSpacing = 8f;          // screen pixels
    private const float PolygonMinSpacing = 0.6f;      // x asset footprint width
    private const float PolygonMaxSpacing = 4f;        // x asset footprint width
    private const int PolygonMaxPoints = 1600;
    // Coastline roughness, in screen pixels at the zoom the coast is drawn (then stored in meters).
    private const float LandChaosSegmentLengthMin = 10f;
    private const float LandChaosSegmentLengthMax = 42f;
    private const float LandChaosAmplitudeMin = 3f;
    private const float LandChaosAmplitudeMax = 22f;
    private readonly List<AreaLayerDto> _areaLayers = new();
    private AreaLayerDto? _activeAreaLayer;
    private AreaLayerDto? _renamingLayer;
    private string _renamingLayerName = string.Empty;
    private readonly List<MapPointDto> _activePolygonPoints = new();
    private List<TreeFeatureDto> _liveTrees = new();
    private List<HouseFeatureDto> _liveHouses = new();
    private List<AssetFeatureDto> _liveAssets = new();
    private List<CharacterFeatureDto> _liveCharacters = new();
    // Registry asset type chosen in the library when placing a generic asset (PlacementType.Asset).
    // Its style lives in _selectedStyleByPlacement[PlacementType.Asset] like every other placement.
    private string _selectedAssetTypeId = string.Empty;
    private List<TitleFeatureDto> _liveTitles = new();
    private List<AreaPolygonDto> _liveWaterPolygons = new();
    private List<AreaPolygonDto> _liveLandPolygons = new();
    // Baseline captured after each save; ComputeDiff diffs live state against this.
    // Separate from UndoState — UndoState snapshots don't track character fields.
    private LiveMapSnapshot? _lastSavedSnapshot;
    // Fires every 15 s; skipped when IsBlockingActionActive — deferred until TryReturnToIdle().
    private bool _autoSavePending;
    private System.Threading.Timer? _autoSaveTimer;
    private IDisposable? _locationChangingRegistration;
    private AreaPolygonDto? _editingPolygon;
    private List<MapPointDto>? _editingOriginalPoints;
    private int _editingPointIndex = -1;
    private int _editingEdgeIndex = -1;
    private bool _isDraggingEditPoint;
    private bool _isDraggingEditPolygon;
    private MapPointDto? _editingPolygonDragOrigin;
    private List<MapPointDto>? _editingPolygonDragOriginPoints;
    private EditingPointFeature? _editingPointFeature;
    private MapPointDto? _editingPointOriginalPosition;
    private bool _isDraggingEditPointFeature;
    private CharacterFeatureDto? _editingCharacter;
    private bool _isCharacterEditorOpen;
    private bool _isCharacterEditorReadOnly;
    private enum CharacterEditorTab { Character, Relationships, Style }
    private CharacterEditorTab _characterEditorActiveTab = CharacterEditorTab.Character;
    private bool _isRelationshipDetailModalOpen;
    private bool _relationshipReturnPointEditorOpen;
    private string _relationshipTypesInput = string.Empty;
    private string _relationshipDescription = string.Empty;
    private bool _relationshipCreateReciprocal;
    private string _relationshipReciprocalTypesInput = string.Empty;
    private string _relationshipReciprocalDescription = string.Empty;
    private string _relationshipStatusMessage = string.Empty;
    private int? _editingRelationshipId;
    private int _editingRelationshipTargetFeatureId;
    private string _editingRelationshipTargetFeatureType = string.Empty;
    private string _relationshipEditTypesInput = string.Empty;
    private string _relationshipEditDescription = string.Empty;
    private bool _isSelectingRelationshipTarget;
    private bool _isAddRelationshipOpen;
    private CharacterFeatureDto? _relationshipSourceCharacter;
    private RelationshipTargetSelection? _selectedRelationshipTarget;
    private MapToolType _relationshipReturnTool;
    private PlacementType _relationshipReturnPlacement;
    private bool _relationshipReturnReadOnly;
    private EditingTitleFeature? _editingTitleFeature;
    private MapPointDto? _editingTitleOriginalPosition;
    private bool _isDraggingTitleFeature;
    private EraserTarget _eraserTarget = EraserTarget.All;
    private bool _useChaoticLandEdges = true;
    private int _landChaosIntensity = 5;
    private bool _useWaterCurves = true;
    private bool _showGrid = true;
    private string _backgroundColor = "#b8d4e8";
    private bool _isMapSettingsModalOpen;
    private bool _isStyleSettingsModalOpen;
    private bool _isPostSettingsOpen;
    private bool _postSettingsLoading;
    private MapSummaryDto? _postSummary;
    private MapShareStatusDto? _postShare;
    private MapEngagementDto? _postEngagement;
    private bool _postShareBusy;
    private bool _postPublishBusy;
    private string? _postStatusMessage;

    // ── Native confirm/prompt dialogs ──────────────────────────
    private ConfirmDialogState _confirmDialog = new();
    private PromptDialogState _promptDialog = new();
    private ElementReference _promptDialogInputRef;
    private string _mapStyle = "FullColor";
    private int _mapSettingsWidthInput = (int)MapScale.DefaultMapWidthMeters;
    private int _mapSettingsHeightInput = (int)MapScale.DefaultMapHeightMeters;
    private bool _isPointFeatureEditorOpen;
    private bool _isRepositioning;
    private MapPointDto? _repositionOriginalPosition;
    private bool HasUnsavedChanges => _lastSavedSnapshot is not null && DiffHasChanges(ComputeDiff(_lastSavedSnapshot));
    private bool CanUndo => _undoStack.Count > 0;
    private bool CanRedo => _redoStack.Count > 0;
    [Parameter] public int MapId { get; set; }
    private const float PanDragThreshold = 6f;

    // ── Static Definitions (styles, placements, tools, eraser targets) ────────────

    private static readonly IReadOnlyList<string> TreeStyles = new List<string>
    {
        "Oak",
        "Pine",
        "Birch",
        "Palm"
    };
    private static readonly IReadOnlyList<string> HouseStyles = new List<string>
    {
        "Cottage",
        "Cabin",
        "Manor"
    };
    private static readonly IReadOnlyList<string> CharacterStyles = new List<string>
    {
        "Villager",
        "Noble",
        "Peasant",
        "Princess",
        "Worker",
        "Queen"
    };
    private static readonly IReadOnlyList<string> WaterStyles = new List<string>
    {
        "Water"
    };
    private static readonly IReadOnlyList<string> LandStyles = new List<string>
    {
        "Plains",
        "Forest",
        "Desert"
    };
    private static readonly IReadOnlyList<string> TitleStyles = new List<string>
    {
        "Title"
    };
    private static readonly IReadOnlyList<PlacementDefinition> PlacementDefinitions = new List<PlacementDefinition>
    {
        new(PlacementType.Tree, "Tree", "/assets/vendor/summer-set/tree_1.png"),
        new(PlacementType.House, "House", "/assets/vendor/summer-set/building_2.png"),
        new(PlacementType.Character, "Character", "/assets/vendor/minifolks-villagers/outline/MiniVillagerMan.png"),
        new(PlacementType.Title, "Title", "/assets/vendor/summer-set/decor_1.png"),
        new(PlacementType.Land, "Land", "/assets/vendor/summer-set/land_1.png"),
        new(PlacementType.Water, "Water", "/assets/vendor/summer-set/river.png")
    };
    private static readonly IReadOnlyDictionary<PlacementType, IReadOnlyDictionary<string, string>> StylePreviewImagesByPlacement
        = new Dictionary<PlacementType, IReadOnlyDictionary<string, string>>
        {
            [PlacementType.Tree] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Oak"] = "/assets/vendor/summer-set/tree_1.png",
                ["Pine"] = "/assets/vendor/summer-set/tree_4.png",
                ["Birch"] = "/assets/vendor/summer-set/tree_7.png",
                ["Palm"] = "/assets/vendor/summer-set/tree_14.png"
            },
            [PlacementType.House] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Cottage"] = "/assets/vendor/summer-set/building_2.png",
                ["Cabin"] = "/assets/vendor/summer-set/building_3.png",
                ["Manor"] = "/assets/vendor/summer-set/building_7.png"
            },
            [PlacementType.Character] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Villager"]  = "/assets/vendor/minifolks-villagers/outline/MiniVillagerMan.png",
                ["Noble"]     = "/assets/vendor/minifolks-villagers/outline/MiniNobleMan.png",
                ["Peasant"]   = "/assets/vendor/minifolks-villagers/outline/MiniPeasant.png",
                ["Princess"]  = "/assets/vendor/minifolks-villagers/outline/MiniPrincess.png",
                ["Worker"]    = "/assets/vendor/minifolks-villagers/outline/MiniWorker.png",
                ["Queen"]     = "/assets/vendor/minifolks-villagers/outline/MiniQueen.png"
            },
            [PlacementType.Title] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Title"] = "/assets/vendor/summer-set/decor_1.png"
            },
            [PlacementType.Land] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Plains"] = "/assets/vendor/summer-set/land_6.png",
                ["Forest"] = "/assets/vendor/summer-set/road_5.png",
                ["Desert"] = "/assets/vendor/summer-set/road_18.png"
            },
            [PlacementType.Water] = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                ["Water"] = "/assets/vendor/summer-set/river.png"
            }
        };
    private static readonly IReadOnlyList<EraserTargetDefinition> EraserTargetDefinitions = new List<EraserTargetDefinition>
    {
        new(EraserTarget.All, "All"),
        new(EraserTarget.Tree, "Trees"),
        new(EraserTarget.House, "Houses"),
        new(EraserTarget.Asset, "Other assets"),
        new(EraserTarget.Character, "Characters"),
        new(EraserTarget.Land, "Land"),
        new(EraserTarget.Water, "Water"),
        new(EraserTarget.Elevation, "Elevation")
    };
    private static readonly IReadOnlyList<FeatureStyleDefinition> FeatureStyleDefinitions = new List<FeatureStyleDefinition>
    {
        new(PlacementType.Tree, "Tree Style", TreeStyles),
        new(PlacementType.House, "House Style", HouseStyles),
        new(PlacementType.Character, "Character Style", CharacterStyles),
        new(PlacementType.Title, "Title", TitleStyles),
        new(PlacementType.Land, "Land Type", LandStyles),
        new(PlacementType.Water, "Water Type", WaterStyles),
        // Generic assets: styles come only from the registry (per asset type).
        new(PlacementType.Asset, "Asset Style", Array.Empty<string>())
    };
    private readonly Dictionary<PlacementType, float> _pointSizeByPlacement = new()
    {
        { PlacementType.Tree, 1f },
        { PlacementType.House, 1f },
        { PlacementType.Character, 1f },
        { PlacementType.Asset, 1f }
    };
    private static readonly IReadOnlyList<ToolDefinition> ToolDefinitions = new List<ToolDefinition>
    {
        new(MapToolType.Pointer, "Pointer", "Pan the map or click a character to view details.", true),
        new(MapToolType.Point, "Point", "Place one feature per click.", true),
        new(MapToolType.Brush, "Brush", "Paint features while dragging across the map.", true),
        new(MapToolType.Polygon, "Polygon", "Fill a polygonal area with a feature.", true),
        new(MapToolType.Elevation, "Elevation", "Outline ground to raise into a hill or plateau, or lower into a basin.", true),
        new(MapToolType.Eraser, "Eraser", "Remove a feature from the map.", true),
        new(MapToolType.Edit, "Edit", "Move or update an existing feature.", true),
        new(MapToolType.Duplicate, "Duplicate", "Clone an existing feature.", true),
        new(MapToolType.Undo, "Undo", "Undo the most recent change.", true),
        new(MapToolType.Redo, "Redo", "Redo the most recent undone change.", true)
    };

    // ── Computed Properties ───────────────────────────────────────────────────────

    private ToolDefinition ActiveToolDefinition => ToolDefinitions.First(tool => tool.Tool == _activeTool);
    private FeatureStyleDefinition ActiveStyleDefinition
        => FeatureStyleDefinitions.First(definition => definition.PlacementType == _placementType);
    private bool ShowPolygonDensity => _activeTool == MapToolType.Polygon
        && IsPointPlacement(_placementType)
        && _placementType != PlacementType.Character;
    private bool ShowPointSize => IsPointPlacement(_placementType) && _placementType != PlacementType.Character;
    private bool ShowTitleSize => _placementType == PlacementType.Title;
    private bool ShowChaoticEdgesToggle => _placementType == PlacementType.Land;
    private bool ShowWaterCurvesToggle => _placementType == PlacementType.Water && _activeTool == MapToolType.Polygon;
    private bool CanGenerateStarterLandMass => _placementType == PlacementType.Land && !_isLoading && !_isSaving && _hasMap;
    private static string GetToolIcon(MapToolType tool)
    {
        return tool switch
        {
            MapToolType.Pointer => "\u2316",
            MapToolType.Point => "\u25CF",
            MapToolType.Brush => "\U0001F58C",
            MapToolType.Polygon => "\u2B22",
            MapToolType.Elevation => "\u25B2",
            MapToolType.Eraser => "\u232B",
            MapToolType.Edit => "\u270E",
            MapToolType.Duplicate => "\u29C9",
            MapToolType.Undo => "\u21B6",
            MapToolType.Redo => "\u21B7",
            _ => "?"
        };
    }
    private float SelectedPointSize
    {
        get => GetPointSizeForPlacement(_placementType);
        set => SetPointSizeForPlacement(_placementType, value);
    }
    private float _selectedTitleSize = 1f;
    private float SelectedTitleSize
    {
        get => _selectedTitleSize;
        set
        {
            var normalized = NormalizeTitleSize(value);
            _selectedTitleSize = normalized;
            if (_editingTitleFeature is not null)
            {
                _editingTitleFeature.Title.Size = normalized;
                TrackEditedTitleFeature(_editingTitleFeature);
                _ = InvokeAsync(DrawAsync);
            }
        }
    }
    private bool UseChaoticLandEdges
    {
        get => _useChaoticLandEdges;
        set
        {
            if (_useChaoticLandEdges == value)
            {
                return;
            }

            _useChaoticLandEdges = value;
            _ = InvokeAsync(DrawAsync);
        }
    }
    private bool UseWaterCurves
    {
        get => _useWaterCurves;
        set
        {
            if (_useWaterCurves == value)
            {
                return;
            }

            _useWaterCurves = value;
            _ = InvokeAsync(DrawAsync);
        }
    }
    private int LandChaosIntensity
    {
        get => _landChaosIntensity;
        set
        {
            if (_landChaosIntensity == value)
            {
                return;
            }

            _landChaosIntensity = value;
            _ = InvokeAsync(DrawAsync);
        }
    }
    private float LandChaosSegmentLength =>
        (LandChaosSegmentLengthMax - ((_landChaosIntensity - 1) / 9f) * (LandChaosSegmentLengthMax - LandChaosSegmentLengthMin)) / _zoom;
    private float LandChaosAmplitude =>
        (LandChaosAmplitudeMin + ((_landChaosIntensity - 1) / 9f) * (LandChaosAmplitudeMax - LandChaosAmplitudeMin)) / _zoom;
    private bool ShowGrid
    {
        get => _showGrid;
        set
        {
            _showGrid = value;
            _dirtyHint = true;
            _ = InvokeAsync(DrawAsync);
        }
    }
    private string BackgroundColor
    {
        get => _backgroundColor;
        set
        {
            _backgroundColor = value;
            _dirtyHint = true;
            _ = InvokeAsync(DrawAsync);
        }
    }
    private string MapStyleValue
    {
        get => _mapStyle;
        set
        {
            _mapStyle = value;
            _dirtyHint = true;
            _ = InvokeAsync(DrawAsync);
        }
    }

    // ── Map Settings & Export ─────────────────────────────────────────────────────

    private void ToggleStyleSettingsModal()
    {
        _isStyleSettingsModalOpen = !_isStyleSettingsModalOpen;
        if (_isMapSettingsModalOpen) _isMapSettingsModalOpen = false;
        if (_isPostSettingsOpen) _isPostSettingsOpen = false;
    }
    private void SelectFullColorStyle(ChangeEventArgs _) => MapStyleValue = "FullColor";
    private void SelectParchmentStyle(ChangeEventArgs _) => MapStyleValue = "Parchment";
    // Map distances are meters: "800 m", "2 km", "1,250 km".
    private static string FormatDistance(float meters) => MapScale.FormatDistance(meters);

    private static string FormatAspectRatio(float w, float h)
    {
        if (w <= 0 || h <= 0) return "—";
        var gcd = Gcd((int)w, (int)h);
        return $"{(int)w / gcd}:{(int)h / gcd}";
    }

    private static int Gcd(int a, int b) => b == 0 ? a : Gcd(b, a % b);

    private void ToggleMapSettingsModal()
    {
        _isMapSettingsModalOpen = !_isMapSettingsModalOpen;
        if (_isMapSettingsModalOpen)
        {
            _mapSettingsWidthInput = (int)_mapWidth;
            _mapSettingsHeightInput = (int)_mapHeight;
            _isStyleSettingsModalOpen = false;
            _isPostSettingsOpen = false;
        }
    }

    private async Task TogglePostSettingsAsync()
    {
        _isPostSettingsOpen = !_isPostSettingsOpen;
        if (_isPostSettingsOpen)
        {
            _isMapSettingsModalOpen = false;
            _isStyleSettingsModalOpen = false;
            _postStatusMessage = null;
            await LoadPostSettingsDataAsync();
        }
    }

    private bool _isExportMenuOpen;
    private string _exportFileName = "map";

    private void ToggleExportMenu()
    {
        _isExportMenuOpen = !_isExportMenuOpen;
    }

    private async Task PerformExportAsync()
    {
        var fileName = string.IsNullOrWhiteSpace(_exportFileName) ? $"map-{MapId}" : _exportFileName.Trim();
        var renderState = BuildRenderState();
        renderState.ViewState = new MapViewStateDto
        {
            ViewX = 0,
            ViewY = 0,
            Zoom = 1,
            MapWidth = MapWidth,
            MapHeight = MapHeight
        };
        renderState.ActivePolygon = null;
        renderState.EditPolygon = null;
        renderState.EditPolygonPointIndex = null;
        renderState.EditPolygonEdgeIndex = null;
        renderState.EditPolygonCenterActive = false;
        renderState.BrushPreview = null;
        renderState.EditPointFeature = null;
        renderState.ShowElevationOutlines = false;
        renderState.SelectedElevationId = null;
        renderState.EditElevationBase = null;
        await JS.InvokeVoidAsync("inkAndRealmDemo.exportFullMap", renderState, fileName);
        _isExportMenuOpen = false;
    }

    private async Task LoadPostSettingsDataAsync()
    {
        if (MapId <= 0 || !IsLoggedIn) return;
        _postSettingsLoading = true;
        StateHasChanged();

        var sessionToken = UserState.CurrentUser?.SessionToken;
        var userId = UserState.CurrentUser?.UserId;

        // Load map summary for IsPublished
        string summaryUrl = !string.IsNullOrWhiteSpace(sessionToken)
            ? $"api/map?sessionToken={Uri.EscapeDataString(sessionToken)}"
            : userId is null ? "api/map" : $"api/map?userId={userId.Value}";

        try
        {
            var maps = await Http.GetFromJsonAsync<List<MapSummaryDto>>(summaryUrl);
            _postSummary = maps?.FirstOrDefault(m => m.Id == MapId);
        }
        catch { /* non-critical */ }

        // Load share status
        string shareUrl = !string.IsNullOrWhiteSpace(sessionToken)
            ? $"api/map/share?sessionToken={Uri.EscapeDataString(sessionToken)}"
            : userId is null ? "api/map/share" : $"api/map/share?userId={userId.Value}";

        try
        {
            var shares = await Http.GetFromJsonAsync<List<MapShareStatusDto>>(shareUrl);
            _postShare = shares?.FirstOrDefault(s => s.MapId == MapId);
        }
        catch { /* non-critical */ }

        // Load engagement (views + likes)
        string engagementUrl = !string.IsNullOrWhiteSpace(sessionToken)
            ? $"api/map/engagement/{MapId}?sessionToken={Uri.EscapeDataString(sessionToken)}"
            : userId is null ? $"api/map/engagement/{MapId}" : $"api/map/engagement/{MapId}?userId={userId.Value}";

        try
        {
            _postEngagement = await Http.GetFromJsonAsync<MapEngagementDto>(engagementUrl);
        }
        catch { /* non-critical */ }

        _postSettingsLoading = false;
    }

    // ── Post Settings (publish, share, engagement) ────────────────────────────────

    private async Task PostPublishAsync()
    {
        if (MapId <= 0 || _postPublishBusy) return;
        _postPublishBusy = true;
        _postStatusMessage = null;

        var response = await Http.PostAsJsonAsync("api/map/publish", new PublishMapRequest
        {
            UserId = UserState.CurrentUser?.UserId,
            SessionToken = UserState.CurrentUser?.SessionToken,
            MapId = MapId
        });

        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            await UserState.SetUserAsync(null);
            Navigation.NavigateTo("/");
            return;
        }

        if (response.IsSuccessStatusCode)
        {
            _postSummary = await response.Content.ReadFromJsonAsync<MapSummaryDto>();
        }
        else
        {
            var msg = await response.Content.ReadAsStringAsync();
            _postStatusMessage = string.IsNullOrWhiteSpace(msg) ? "Failed to publish map." : msg;
        }

        _postPublishBusy = false;
    }

    private async Task PostUnpublishAsync()
    {
        if (MapId <= 0 || _postPublishBusy) return;
        _postPublishBusy = true;
        _postStatusMessage = null;

        var response = await Http.PostAsJsonAsync("api/map/unpublish", new PublishMapRequest
        {
            UserId = UserState.CurrentUser?.UserId,
            SessionToken = UserState.CurrentUser?.SessionToken,
            MapId = MapId
        });

        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            await UserState.SetUserAsync(null);
            Navigation.NavigateTo("/");
            return;
        }

        if (response.IsSuccessStatusCode)
        {
            _postSummary = await response.Content.ReadFromJsonAsync<MapSummaryDto>();
        }
        else
        {
            var msg = await response.Content.ReadAsStringAsync();
            _postStatusMessage = string.IsNullOrWhiteSpace(msg) ? "Failed to unpublish map." : msg;
        }

        _postPublishBusy = false;
    }

    private async Task PostOpenShareAsync()
    {
        if (MapId <= 0 || _postShareBusy) return;
        _postShareBusy = true;
        _postStatusMessage = null;
        await SetPostShareStateAsync(true);
        _postShareBusy = false;
    }

    private async Task PostCloseShareAsync()
    {
        if (MapId <= 0 || _postShareBusy) return;
        _postShareBusy = true;
        _postStatusMessage = null;
        await SetPostShareStateAsync(false);
        _postShareBusy = false;
    }

    private async Task SetPostShareStateAsync(bool open)
    {
        var payload = new MapShareAccessRequest
        {
            UserId = UserState.CurrentUser?.UserId,
            SessionToken = UserState.CurrentUser?.SessionToken,
            MapId = MapId
        };

        var endpoint = open ? "api/map/share/open" : "api/map/share/close";
        using var response = await Http.PostAsJsonAsync(endpoint, payload);

        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            await UserState.SetUserAsync(null);
            Navigation.NavigateTo("/");
            return;
        }

        if (response.IsSuccessStatusCode)
        {
            _postShare = await response.Content.ReadFromJsonAsync<MapShareStatusDto>();
        }
        else
        {
            var failure = await response.Content.ReadAsStringAsync();
            _postStatusMessage = string.IsNullOrWhiteSpace(failure) ? "Failed to update sharing." : failure;
        }
    }

    private async Task CopyPostShareCodeAsync(string code)
    {
        try
        {
            await JS.InvokeVoidAsync("navigator.clipboard.writeText", code);
            _postStatusMessage = "Copied!";
        }
        catch
        {
            _postStatusMessage = code;
        }
    }

    private static string FormatPostUtc(DateTime? utc) =>
        utc.HasValue ? utc.Value.ToLocalTime().ToString("MMM d, yyyy h:mm tt") : "N/A";

    private void ApplyMapResize()
    {
        var newWidth = Math.Clamp(_mapSettingsWidthInput, (int)MinMapWidth, (int)MaxMapWidth);
        var newHeight = Math.Clamp(_mapSettingsHeightInput, (int)MinMapHeight, (int)MaxMapHeight);
        _mapSettingsWidthInput = newWidth;
        _mapSettingsHeightInput = newHeight;
        _mapWidth = newWidth;
        _mapHeight = newHeight;
        _dirtyHint = true;
        ClampView();
        _ = InvokeAsync(DrawAsync);
    }

    // ── Lifecycle ────────────────────────────────────────────────────────────────────

    protected override async Task OnInitializedAsync()
    {
        UserState.Changed += OnUserChanged;
        _locationChangingRegistration = Navigation.RegisterLocationChangingHandler(OnLocationChanging);
        EnsureAreaLayers();
        await AssetCatalog.EnsureLoadedAsync();
        await LoadMapAsync();
        _autoSaveTimer = new System.Threading.Timer(_ =>
        {
            _ = InvokeAsync(() =>
            {
                if (IsBlockingActionActive)
                    _autoSavePending = true;
                else
                    _ = AutoSaveFiredAsync();
            });
        }, null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            await UpdateCanvasClientSizeAsync();
            _undoShortcutRef ??= DotNetObjectReference.Create(this);
            await JS.InvokeVoidAsync("inkAndRealmDemo.registerUndoShortcut", CanvasId, _undoShortcutRef);
            // Keep the canvas backing store in step with the stage when panels open/close or the window resizes.
            await JS.InvokeVoidAsync("inkAndRealmDemo.observeCanvasResize", CanvasId, _undoShortcutRef);
            if (_fitViewPending && _hasMap)
            {
                _fitViewPending = false;
                FitView();
                StateHasChanged(); // refresh the zoom % readout
            }
            await DrawAsync();
        }
        else if (_mapJustLoaded)
        {
            _mapJustLoaded = false;
            await UpdateCanvasClientSizeAsync();
            if (_fitViewPending)
            {
                _fitViewPending = false;
                FitView();
                StateHasChanged(); // refresh the zoom % readout
            }
            await DrawAsync();
        }
    }

    // ── Input Handlers (pointer, wheel, keyboard) ─────────────────────────────────

    private async Task HandlePointerDown(MouseEventArgs args)
    {
        if (!ActiveToolDefinition.IsImplemented)
        {
            _statusMessage = $"{ActiveToolDefinition.Label} tool is not available yet.";
            return;
        }

        if (_isSelectingRelationshipTarget)
        {
            if (args.Button != 0)
            {
                return;
            }

            if (!TryGetMapPoint(args, out var mapX, out var mapY))
            {
                return;
            }

            HandleRelationshipTargetSelection(mapX, mapY);
            return;
        }

        if (_activeTool == MapToolType.Pointer)
        {
            if (args.Button != 0)
            {
                return;
            }

            BeginPanCandidate(args);
            return;
        }

        if (_activeTool == MapToolType.Point)
        {
            BeginPanCandidate(args);
            return;
        }

        if (_activeTool == MapToolType.Brush)
        {
            if (args.Button != 0)
            {
                return;
            }

            if (_placementType == PlacementType.Character)
            {
                _statusMessage = "Characters can only be placed with the Point tool.";
                return;
            }

            if (_placementType == PlacementType.Title)
            {
                _statusMessage = "Titles can only be placed with the Point or Polygon tool.";
                return;
            }

            if (_placementType == PlacementType.Land)
            {
                _statusMessage = "Land can only be placed with the Polygon tool.";
                return;
            }

            if (_placementType == PlacementType.Water)
            {
                _statusMessage = "Water can only be placed with the Polygon tool.";
                return;
            }

            if (!IsToolCompatible(MapToolType.Brush, _placementType))
            {
                _statusMessage = GetToolIncompatibilityReason(MapToolType.Brush);
                return;
            }

            await StartBrushAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Polygon)
        {
            if (args.Button != 0)
            {
                return;
            }

            if (_placementType == PlacementType.Character)
            {
                _statusMessage = "Characters can only be placed with the Point tool.";
                return;
            }

            if (!IsToolCompatible(MapToolType.Polygon, _placementType))
            {
                _statusMessage = GetToolIncompatibilityReason(MapToolType.Polygon);
                return;
            }

            // Title areas are drawn flat like titles; everything else is outlined on the ground.
            var gotPoint = _placementType == PlacementType.Title
                ? TryGetMapPoint(args, out var mapX, out var mapY)
                : TryGetGroundPoint(args, out mapX, out mapY);
            if (gotPoint)
            {
                EnsureAreaLayers();
                _activePolygonPoints.Add(new MapPointDto { X = mapX, Y = mapY });
                _statusMessage = $"Polygon point added ({_activePolygonPoints.Count}).";
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Elevation)
        {
            await HandleElevationToolPointerDownAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Eraser)
        {
            if (args.Button != 0)
            {
                return;
            }

            await StartEraserAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Edit)
        {
            if (args.Button != 0)
            {
                return;
            }

            // While the panel is open the canvas is locked — ignore clicks
            if (_isPointFeatureEditorOpen)
            {
                return;
            }

            // In reposition mode a left-click confirms the new position
            if (_isRepositioning && _editingPointFeature is not null)
            {
                if (TryGetGroundPoint(args, out var reposX, out var reposY))
                {
                    if (IsCliffAt(reposX, reposY))
                    {
                        _statusMessage = CliffPlacementMessage;
                        return;
                    }

                    UpdatePointFeaturePosition(_editingPointFeature, reposX, reposY);
                    TrackEditedPointFeature(_editingPointFeature);
                    _isRepositioning = false;
                    _repositionOriginalPosition = null;
                    _isPointFeatureEditorOpen = true;
                    if (_editingPointFeature.Character is not null)
                    {
                        _isCharacterEditorOpen = true;
                    }
                    CenterViewOnPointInEditor(reposX, reposY);
                }

                await DrawAsync();
                return;
            }

            if (!TryGetMapPoint(args, out var mapX, out var mapY))
            {
                return;
            }

            var hitRadius = GetEditHitRadius();
            // mapX/mapY is the flat point; handles are tested where they are drawn.
            var terrain = CurrentElevation;
            AreaPolygonDto? polygon = _editingPolygon;
            if (polygon is not null)
            {
                var drawnPolygon = GetDrawnEditPolygon(polygon, terrain);
                var isElevationPolygon = ElevationRules.IsElevation(polygon);
                var pointIndex = FindPointIndex(drawnPolygon, mapX, mapY, hitRadius);
                if (pointIndex >= 0)
                {
                    _editingPointIndex = pointIndex;
                    _isDraggingEditPoint = true;
                    BeginElevationDragSnapshot();
                    _statusMessage = IsEditingTitlePolygon()
                        ? "Adjusting title vertex..."
                        : isElevationPolygon ? "Adjusting region outline..." : "Adjusting polygon point...";
                    if (isElevationPolygon)
                    {
                        await DrawAsync();
                    }
                    return;
                }

                if (IsNearDrawnCenter(polygon, terrain, mapX, mapY, hitRadius))
                {
                    BeginPolygonDrag(mapX, mapY);
                    BeginElevationDragSnapshot();
                    _statusMessage = IsEditingTitlePolygon()
                        ? "Moving title area..."
                        : isElevationPolygon ? "Moving elevation region..." : "Moving polygon...";
                    await DrawAsync();
                    return;
                }

                if (isElevationPolygon)
                {
                    var elevationEdgeIndex = FindEdgeIndex(drawnPolygon, mapX, mapY, hitRadius);
                    if (elevationEdgeIndex >= 0)
                    {
                        InsertEditVertex(polygon, drawnPolygon, elevationEdgeIndex, mapX, mapY);
                        await DrawAsync();
                        return;
                    }

                    // Not on this region's handles: the click may pick something else (the
                    // region stays selected until then; see below).
                    polygon = null;
                }
            }

            var titlePolygon = FindTitlePolygonAtPoint(mapX, mapY, hitRadius, out var titlePointIndex, out var titleEdgeIndex);
            if (titlePolygon is not null)
            {
                ClearEditSelection(true);
                BeginUndoBatch(UndoBatchKind.Edit);
                _editingTitleFeature = titlePolygon;
                _editingTitleOriginalPosition = new MapPointDto { X = titlePolygon.Title.X, Y = titlePolygon.Title.Y };
                _editingPolygon = BuildTitlePolygon(titlePolygon.Title);
                _editingOriginalPoints = titlePolygon.Title.Points
                    .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                    .ToList();
                _editingPointIndex = -1;
                _editingEdgeIndex = -1;
                _isDraggingEditPoint = false;
                _isDraggingTitleFeature = false;
                _selectedTitleSize = NormalizeTitleSize(titlePolygon.Title.Size);

                if (titlePointIndex >= 0)
                {
                    _editingPointIndex = titlePointIndex;
                    _isDraggingEditPoint = true;
                    _statusMessage = "Adjusting title vertex...";
                    await DrawAsync();
                    return;
                }

                if (titleEdgeIndex >= 0)
                {
                    var closestPoint = GetClosestPointOnSegment(_editingPolygon, titleEdgeIndex, mapX, mapY);
                    var insertIndex = titleEdgeIndex + 1;
                    PushUndoState();
                    _editingPolygon.Points.Insert(insertIndex, closestPoint);
                    _editingPointIndex = insertIndex;
                    _editingEdgeIndex = -1;
                    _isDraggingEditPoint = true;
                    _statusMessage = "Title vertex added. Drag to position.";
                    await DrawAsync();
                    return;
                }

                _statusMessage = "Title area selected. Drag a point or center to edit; right-click to edit name.";
                await DrawAsync();
                return;
            }

            if (_placementType == PlacementType.Title)
            {
                var titleFeature = FindTitleFeatureAtPoint(mapX, mapY, hitRadius);
                if (titleFeature is not null)
                {
                    ClearEditSelection(true);
                    if (!titleFeature.Title.TargetFeatureId.HasValue)
                    {
                        BeginUndoBatch(UndoBatchKind.Edit);
                    }
                    _editingTitleFeature = titleFeature;
                    _editingTitleOriginalPosition = new MapPointDto { X = titleFeature.Title.X, Y = titleFeature.Title.Y };
                    _isDraggingTitleFeature = CanDragTitle(titleFeature.Title);
                    _selectedTitleSize = NormalizeTitleSize(titleFeature.Title.Size);
                    if (titleFeature.Title.Points is not null && titleFeature.Title.Points.Count >= 3)
                    {
                        _editingPolygon = BuildTitlePolygon(titleFeature.Title);
                        _editingOriginalPoints = titleFeature.Title.Points
                            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                            .ToList();
                        _editingPointIndex = -1;
                        _editingEdgeIndex = -1;
                        var titleAreaPolygon = _editingPolygon;
                        if (titleAreaPolygon is not null && IsPointNearPolygonCenter(titleAreaPolygon, mapX, mapY, hitRadius))
                        {
                            BeginPolygonDrag(mapX, mapY);
                            _statusMessage = "Moving title area...";
                        }
                        else
                        {
                            _statusMessage = "Title area selected. Drag a point or center to edit; right-click to edit name.";
                        }
                    }
                    else
                    {
                        _statusMessage = _isDraggingTitleFeature
                            ? "Moving title..."
                            : "Title selected. Right-click to edit name.";
                    }
                    await DrawAsync();
                    return;
                }
            }

            var pointFeature = FindPointFeatureAtPoint(mapX, mapY, hitRadius);
            if (pointFeature is not null)
            {
                ClearEditSelection(true);
                _editingPointFeature = pointFeature;
                _editingPointOriginalPosition = GetPointFeaturePosition(pointFeature);
                if (pointFeature.Character is not null)
                {
                    OpenCharacterEditor(pointFeature.Character, readOnly: false, resetRelationshipForm: true);
                    _characterEditorActiveTab = CharacterEditorTab.Character;
                    _statusMessage = "Character selected. Edit details in the panel.";
                    BeginUndoBatch(UndoBatchKind.Edit);
                    await OpenPointFeatureEditorAsync();
                    return;
                }

                BeginUndoBatch(UndoBatchKind.Edit);
                await OpenPointFeatureEditorAsync();
                return;
            }

            if (_placementType != PlacementType.Title)
            {
                var titleFeature = FindTitleFeatureAtPoint(mapX, mapY, hitRadius);
                if (titleFeature is not null)
                {
                    ClearEditSelection(true);
                    if (!titleFeature.Title.TargetFeatureId.HasValue)
                    {
                        BeginUndoBatch(UndoBatchKind.Edit);
                    }
                    _editingTitleFeature = titleFeature;
                    _editingTitleOriginalPosition = new MapPointDto { X = titleFeature.Title.X, Y = titleFeature.Title.Y };
                    _isDraggingTitleFeature = CanDragTitle(titleFeature.Title);
                    _selectedTitleSize = NormalizeTitleSize(titleFeature.Title.Size);
                    if (titleFeature.Title.Points is not null && titleFeature.Title.Points.Count >= 3)
                    {
                        _editingPolygon = BuildTitlePolygon(titleFeature.Title);
                        _editingOriginalPoints = titleFeature.Title.Points
                            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                            .ToList();
                        _editingPointIndex = -1;
                        _editingEdgeIndex = -1;
                        var titleAreaPolygon = _editingPolygon;
                        if (titleAreaPolygon is not null && IsPointNearPolygonCenter(titleAreaPolygon, mapX, mapY, hitRadius))
                        {
                            BeginPolygonDrag(mapX, mapY);
                            _statusMessage = "Moving title area...";
                        }
                        else
                        {
                            _statusMessage = "Title area selected. Drag a point or center to edit; right-click to edit name.";
                        }
                    }
                    else
                    {
                        _statusMessage = _isDraggingTitleFeature
                            ? "Moving title..."
                            : "Title selected. Right-click to edit name.";
                    }
                    await DrawAsync();
                    return;
                }
            }

            // Elevation regions: their outlines are shown while the Edit tool is active. A click
            // near an outline selects the region; a click inside one does too, unless land or water
            // is chosen in the library (then land and water polygons are what is being edited).
            if (await TrySelectElevationRegionAsync(mapX, mapY, hitRadius, terrain))
            {
                return;
            }

            var clearedElevationSelection = false;
            if (IsEditingElevation)
            {
                // Clicked away from the selected region.
                ClearEditSelection(true);
                clearedElevationSelection = true;
                if (IsPointPlacement(_placementType))
                {
                    _statusMessage = "Edit selection cleared.";
                    await DrawAsync();
                    return;
                }
            }

            if (IsPointPlacement(_placementType))
            {
                return;
            }

            if (polygon is null)
            {
                polygon = FindPolygonAtPoint(mapX, mapY);
            }

            if (polygon is not null)
            {
                _editingPolygon = polygon;
                _editingOriginalPoints = polygon.Points
                    .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                    .ToList();
                BeginUndoBatch(UndoBatchKind.Edit);

                if (IsNearDrawnCenter(polygon, terrain, mapX, mapY, hitRadius))
                {
                    BeginPolygonDrag(mapX, mapY);
                    _statusMessage = "Moving polygon...";
                    await DrawAsync();
                    return;
                }

                var drawnPolygon = GetDrawnEditPolygon(polygon, terrain);
                var edgeIndex = FindEdgeIndex(drawnPolygon, mapX, mapY, hitRadius);
                if (edgeIndex >= 0)
                {
                    InsertEditVertex(polygon, drawnPolygon, edgeIndex, mapX, mapY);
                    await DrawAsync();
                    return;
                }

                _editingPointIndex = -1;
                _editingEdgeIndex = -1;
                _isDraggingEditPoint = false;
                _statusMessage = "Polygon selected. Drag a point or center to edit.";
                await DrawAsync();
                return;
            }

            if (_editingPolygon is not null || _editingPointFeature is not null || clearedElevationSelection)
            {
                ClearEditSelection(false);
                _statusMessage = "Edit selection cleared.";
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Duplicate)
        {
            if (args.Button != 0)
            {
                return;
            }

            await DuplicateFeatureAsync(args);
            return;
        }

        _statusMessage = $"{ActiveToolDefinition.Label} tool is not available yet.";
    }

    private async Task HandlePointerMove(MouseEventArgs args)
    {
        // When the point feature editor panel is open, block all canvas interaction
        if (_isPointFeatureEditorOpen)
        {
            return;
        }

        // In reposition mode the feature follows the cursor
        if (_isRepositioning && _editingPointFeature is not null)
        {
            // Follows the ground under the cursor, but never onto a cliff.
            if (TryGetGroundPoint(args, out var reposX, out var reposY) && !IsCliffAt(reposX, reposY))
            {
                UpdatePointFeaturePosition(_editingPointFeature, reposX, reposY);
                await DrawAsync();
            }

            return;
        }

        if (_isPanning && (_activeTool == MapToolType.Pointer || _activeTool == MapToolType.Point))
        {
            UpdatePan(args);
            await DrawAsync();
            return;
        }

        if (_isPanCandidate && (_activeTool == MapToolType.Point || _activeTool == MapToolType.Pointer))
        {
            var dx = (float)args.OffsetX - _panCandidateStartX;
            var dy = (float)args.OffsetY - _panCandidateStartY;
            if ((dx * dx) + (dy * dy) >= (PanDragThreshold * PanDragThreshold))
            {
                StartPanFromCandidate();
                UpdatePan(args);
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Brush && _isBrushing)
        {
            await ContinueBrushAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Eraser && _isErasing)
        {
            await ContinueEraserAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPointFeature && _editingPointFeature is not null)
        {
            // Objects stand on the ground: drag along it, and stop at the edge of a cliff.
            if (!TryGetGroundPoint(args, out var mapX, out var mapY) || IsCliffAt(mapX, mapY))
            {
                return;
            }

            if (_undoBatchKind == UndoBatchKind.Edit && !_undoBatchPushed && _editingPointOriginalPosition is not null)
            {
                if (MathF.Abs(mapX - _editingPointOriginalPosition.X) > 0.01f
                    || MathF.Abs(mapY - _editingPointOriginalPosition.Y) > 0.01f)
                {
                    PushUndoState();
                }
            }

            UpdatePointFeaturePosition(_editingPointFeature, mapX, mapY);
            await DrawAsync();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingTitleFeature && _editingTitleFeature is not null)
        {
            if (!TryGetMapPoint(args, out var mapX, out var mapY))
            {
                return;
            }

            if (!_editingTitleFeature.Title.TargetFeatureId.HasValue)
            {
                if (_undoBatchKind == UndoBatchKind.Edit && !_undoBatchPushed && _editingTitleOriginalPosition is not null)
                {
                    if (MathF.Abs(mapX - _editingTitleOriginalPosition.X) > 0.01f
                        || MathF.Abs(mapY - _editingTitleOriginalPosition.Y) > 0.01f)
                    {
                        PushUndoState();
                    }
                }

                _editingTitleFeature.Title.X = mapX;
                _editingTitleFeature.Title.Y = mapY;
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPoint && _editingPolygon is not null && _editingPointIndex >= 0)
        {
            if (!TryGetEditDragPoint(args, out var mapX, out var mapY))
            {
                return;
            }

            if (_undoBatchKind == UndoBatchKind.Edit && !_undoBatchPushed && _editingOriginalPoints is not null)
            {
                var shouldPush = true;
                if (_editingPointIndex >= 0 && _editingPointIndex < _editingOriginalPoints.Count)
                {
                    var original = _editingOriginalPoints[_editingPointIndex];
                    shouldPush = MathF.Abs(mapX - original.X) > 0.01f || MathF.Abs(mapY - original.Y) > 0.01f;
                }

                if (shouldPush)
                {
                    PushUndoState();
                }
            }

            _editingPolygon.Points[_editingPointIndex] = new MapPointDto { X = mapX, Y = mapY };
            await DrawAsync();
            return;
        }

        if (_activeTool == MapToolType.Edit
            && _isDraggingEditPolygon
            && _editingPolygon is not null
            && _editingPolygonDragOrigin is not null
            && _editingPolygonDragOriginPoints is not null)
        {
            if (!TryGetMapPoint(args, out var mapX, out var mapY))
            {
                return;
            }

            var dx = mapX - _editingPolygonDragOrigin.X;
            var dy = mapY - _editingPolygonDragOrigin.Y;

            if (_undoBatchKind == UndoBatchKind.Edit
                && !_undoBatchPushed
                && (MathF.Abs(dx) > 0.01f || MathF.Abs(dy) > 0.01f))
            {
                PushUndoState();
            }

            var pointCount = Math.Min(_editingPolygon.Points.Count, _editingPolygonDragOriginPoints.Count);
            for (var i = 0; i < pointCount; i += 1)
            {
                var original = _editingPolygonDragOriginPoints[i];
                _editingPolygon.Points[i] = new MapPointDto
                {
                    X = original.X + dx,
                    Y = original.Y + dy
                };
            }

            // Regions nested on a dragged elevation region move with it.
            MoveElevationDescendants(dx, dy);

            await DrawAsync();
            return;
        }

        if (_activeTool == MapToolType.Edit && !_isDraggingEditPoint && !_isDraggingEditPolygon)
        {
            var previousEdge = _editingEdgeIndex;
            if (_editingPolygon is not null && TryGetMapPoint(args, out var mapX, out var mapY))
            {
                var drawnPolygon = GetDrawnEditPolygon(_editingPolygon, CurrentElevation);
                _editingEdgeIndex = FindEdgeIndex(drawnPolygon, mapX, mapY, GetEditHitRadius());
            }
            else
            {
                _editingEdgeIndex = -1;
            }

            if (previousEdge != _editingEdgeIndex)
            {
                await DrawAsync();
            }
        }

        if (_activeTool == MapToolType.Brush && !_isBrushing)
        {
            var wasVisible = _hasBrushCursor;
            var previousX = _brushCursorX;
            var previousY = _brushCursorY;
            _hasBrushCursor = TryGetGroundPoint(args, out _brushCursorX, out _brushCursorY);

            var moved = _hasBrushCursor
                && (MathF.Abs(previousX - _brushCursorX) > 0.5f || MathF.Abs(previousY - _brushCursorY) > 0.5f);

            if (wasVisible != _hasBrushCursor || moved)
            {
                await DrawAsync();
            }
            return;
        }

        return;
    }

    private async Task HandlePointerUp(MouseEventArgs args)
    {
        if (_isPanning && (_activeTool == MapToolType.Pointer || _activeTool == MapToolType.Point))
        {
            _isPanning = false;
            _isPanCandidate = false;
            return;
        }

        if (_isPanCandidate && _activeTool == MapToolType.Point)
        {
            _isPanCandidate = false;
            await HandlePointToolAsync(args);
            return;
        }

        if (_isPanCandidate && _activeTool == MapToolType.Pointer)
        {
            _isPanCandidate = false;
            await HandlePointerToolClickAsync(args);
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPolygon)
        {
            _isDraggingEditPolygon = false;
            _editingPolygonDragOrigin = null;
            _editingPolygonDragOriginPoints = null;
            _statusMessage = IsEditingTitlePolygon()
                ? "Title area updated. Right-click to confirm."
                : "Polygon updated. Right-click to confirm.";
            // Elevation regions are checked against the rules when the drag ends.
            FinishElevationDrag();
            await DrawAsync();
            TryReturnToIdle();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPoint)
        {
            _isDraggingEditPoint = false;
            _statusMessage = IsEditingTitlePolygon()
                ? "Title vertex updated. Right-click to confirm."
                : "Polygon point updated. Right-click to confirm.";
            if (IsEditingElevation)
            {
                FinishElevationDrag();
                await DrawAsync();
            }
            TryReturnToIdle();
            return;
        }

        if (_activeTool == MapToolType.Brush && _isBrushing)
        {
            _isBrushing = false;
            _hasBrushCursor = false;
            _statusMessage = _brushStrokeCount == 0
                ? "Brush stroke canceled."
                : $"Brush stroke placed ({_brushStrokeCount} item{(_brushStrokeCount == 1 ? string.Empty : "s")}).";
            EndUndoBatch(_brushStrokeCount > 0);
            TryReturnToIdle();
            return;
        }

        if (_activeTool == MapToolType.Eraser && _isErasing)
        {
            StopEraser();
            TryReturnToIdle();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPointFeature)
        {
            _isDraggingEditPointFeature = false;
            _statusMessage = "Point feature updated. Right-click to confirm.";
            TryReturnToIdle();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingTitleFeature)
        {
            _isDraggingTitleFeature = false;
            _statusMessage = "Title updated. Right-click to confirm.";
            TryReturnToIdle();
            return;
        }

        return;
    }

    private async Task HandleContextMenu(MouseEventArgs args)
    {
        // Panel open or reposition mode — right-click does nothing on the canvas
        if (_isPointFeatureEditorOpen || _isRepositioning)
        {
            return;
        }

        if (_activeTool == MapToolType.Edit)
        {
            if (_editingTitleFeature is not null)
            {
                var updated = false;
                if (IsEditingTitlePolygon())
                {
                    TrackEditedTitleFeature(_editingTitleFeature);
                    updated = true;
                }

                var newName = await PromptTitleRenameAsync(_editingTitleFeature.Title);
                if (newName is null)
                {
                    _statusMessage = updated ? "Title updated." : "Title edit canceled.";
                }
                else if (string.Equals(newName, _editingTitleFeature.Title.Name, StringComparison.Ordinal))
                {
                    _statusMessage = updated ? "Title updated." : "Title unchanged.";
                }
                else
                {
                    PushUndoState();
                    _editingTitleFeature.Title.Name = newName;
                    TrackEditedTitleFeature(_editingTitleFeature);
                    _statusMessage = "Title updated.";
                }

                ClearEditSelection(true);
                await DrawAsync();
            }
            else if (_editingPolygon is not null)
            {
                var wasElevation = IsEditingElevation;
                TrackEditedPolygon(_editingPolygon);
                ClearEditSelection(true);
                _statusMessage = wasElevation ? "Elevation region deselected." : "Polygon edit confirmed.";
                await DrawAsync();
            }
            else if (_editingPointFeature is not null)
            {
                TrackEditedPointFeature(_editingPointFeature);
                ClearEditSelection(true);
                _statusMessage = "Point feature edit confirmed.";
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Elevation)
        {
            await FinishElevationRegionAsync();
            return;
        }

        if (_activeTool != MapToolType.Polygon)
        {
            return;
        }

        if (_activePolygonPoints.Count < 3)
        {
            _activePolygonPoints.Clear();
            _statusMessage = "Polygon cleared (need at least 3 points).";
            await DrawAsync();
            return;
        }

        if (_placementType == PlacementType.Character)
        {
            _activePolygonPoints.Clear();
            _statusMessage = "Characters can only be placed with the Point tool.";
            await DrawAsync();
            return;
        }

        if (_placementType == PlacementType.Title)
        {
            var centroid = GetPolygonCentroid(_activePolygonPoints);
            var points = _activePolygonPoints
                .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                .ToList();
            var placed = await PlaceTitleAtPointAsync(
                centroid.X,
                centroid.Y,
                allowTargetSearch: false,
                polygonPoints: points);
            _activePolygonPoints.Clear();
            _statusMessage = placed
                ? "Title placed for area (unsaved)."
                : "Title placement canceled.";
        }
        else if (IsPointPlacement(_placementType) && _placementType != PlacementType.Character)
        {
            PushUndoState();
            var placedCount = PlacePolygonPointFeatures(_activePolygonPoints);
            _activePolygonPoints.Clear();
            var label = _placementType switch
            {
                PlacementType.House => "house",
                PlacementType.Asset => GetStyleLabel(PlacementType.Asset, GetStyleForPlacement(PlacementType.Asset)).ToLowerInvariant(),
                _ => "tree"
            };
            _statusMessage = placedCount == 0
                ? "Polygon placed with no points (adjust density)."
                : $"Polygon filled with {placedCount} {label} item{(placedCount == 1 ? string.Empty : "s")} (unsaved).";
            if (placedCount == 0 && _undoStack.Count > 0)
            {
                _undoStack.RemoveAt(_undoStack.Count - 1);
            }
        }
        else
        {
            EnsureAreaLayers();
            var layer = _activeAreaLayer;
            if (layer is null)
            {
                _statusMessage = "Select a layer before placing polygons.";
                return;
            }

            PushUndoState();
            var featureType = GetAreaPlacementFeatureType();
            var polygonPoints = _activePolygonPoints
                .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                .ToList();
            if (_useChaoticLandEdges && IsLandFeatureType(featureType))
            {
                polygonPoints = BuildChaoticLandEdgePoints(polygonPoints, LandChaosSegmentLength, LandChaosAmplitude);
            }

            var polygon = new AreaPolygonDto
            {
                FeatureType = featureType,
                LayerIndex = layer.LayerIndex,
                Points = polygonPoints,
                UseCurves = !IsWaterFeatureType(featureType) || _useWaterCurves,
                Style = IsLandFeatureType(featureType) ? GetStyleForPlacement(PlacementType.Land) : null
            };

            if (IsLandFeatureType(polygon.FeatureType))
            {
                _liveLandPolygons.Add(polygon);
            }
            else
            {
                _liveWaterPolygons.Add(polygon);
            }
            _activePolygonPoints.Clear();
            _statusMessage = $"Polygon placed on {GetLayerLabel(layer)} (unsaved).";
        }
        await DrawAsync();
    }

    private async Task HandlePointerLeave(MouseEventArgs args)
    {
        if ((_isPanning || _isPanCandidate) && (_activeTool == MapToolType.Pointer || _activeTool == MapToolType.Point))
        {
            _isPanning = false;
            _isPanCandidate = false;
            return;
        }

        if (_activeTool == MapToolType.Brush && _isBrushing)
        {
            _isBrushing = false;
            _hasBrushCursor = false;
            _statusMessage = _brushStrokeCount == 0
                ? "Brush stroke canceled."
                : $"Brush stroke placed ({_brushStrokeCount} item{(_brushStrokeCount == 1 ? string.Empty : "s")}).";
            EndUndoBatch(_brushStrokeCount > 0);
            return;
        }

        if (_activeTool == MapToolType.Eraser && _isErasing)
        {
            StopEraser();
            return;
        }

        if (_activeTool == MapToolType.Brush && _hasBrushCursor)
        {
            _hasBrushCursor = false;
            await DrawAsync();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPoint)
        {
            _isDraggingEditPoint = false;
            if (IsEditingElevation)
            {
                FinishElevationDrag();
                await DrawAsync();
            }
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPolygon)
        {
            _isDraggingEditPolygon = false;
            _editingPolygonDragOrigin = null;
            _editingPolygonDragOriginPoints = null;
            FinishElevationDrag();
            await DrawAsync();
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingEditPointFeature)
        {
            _isDraggingEditPointFeature = false;
            return;
        }

        if (_activeTool == MapToolType.Edit && _isDraggingTitleFeature)
        {
            _isDraggingTitleFeature = false;
            return;
        }

        if (_activeTool == MapToolType.Edit && _editingEdgeIndex >= 0)
        {
            _editingEdgeIndex = -1;
            await DrawAsync();
        }

        return;
    }

    private async Task HandleWheel(WheelEventArgs args)
    {
        // Canvas is locked while the point feature editor panel is open
        if (_isPointFeatureEditorOpen)
        {
            return;
        }

        var zoomFactor = args.DeltaY < 0 ? 1.1f : 0.9f;
        var newZoom = Math.Clamp(_zoom * zoomFactor, MinZoom, MaxZoom);
        // Relative: zoom (px per meter) can be as small as ~0.0005 on a continent map.
        if (Math.Abs(newZoom - _zoom) <= _zoom * 1e-4f)
        {
            return;
        }

        var before = ScreenToMap((float)args.OffsetX, (float)args.OffsetY);
        _zoom = newZoom;
        _viewX = before.X - ((float)args.OffsetX / _zoom);
        _viewY = before.Y - ((float)args.OffsetY / _zoom);
        ClampView();
        await DrawAsync();
    }

    private void StartPan(MouseEventArgs args)
    {
        _isPanning = true;
        _panStartX = (float)args.OffsetX;
        _panStartY = (float)args.OffsetY;
        _panOriginX = _viewX;
        _panOriginY = _viewY;
        _statusMessage = "Panning map...";
    }

    private void BeginPanCandidate(MouseEventArgs args)
    {
        _isPanCandidate = true;
        _panCandidateStartX = (float)args.OffsetX;
        _panCandidateStartY = (float)args.OffsetY;
    }

    private void StartPanFromCandidate()
    {
        _isPanning = true;
        _panStartX = _panCandidateStartX;
        _panStartY = _panCandidateStartY;
        _panOriginX = _viewX;
        _panOriginY = _viewY;
        _isPanCandidate = false;
        _statusMessage = "Panning map...";
    }

    private void UpdatePan(MouseEventArgs args)
    {
        var dx = ((float)args.OffsetX - _panStartX) / _zoom;
        var dy = ((float)args.OffsetY - _panStartY) / _zoom;
        _viewX = _panOriginX - dx;
        _viewY = _panOriginY - dy;
        ClampView();
    }

    // Converts canvas CSS pixel position to map-world coordinates, accounting for the
    // gap between the element's CSS render size and its internal pixel resolution.
    private (float X, float Y) ScreenToMap(float screenX, float screenY)
    {
        var scaleX = GetCanvasScaleX();
        var scaleY = GetCanvasScaleY();
        return (_viewX + ((screenX * scaleX) / _zoom), _viewY + ((screenY * scaleY) / _zoom));
    }

    private MapPointDto GetViewportCenterMapPoint()
    {
        var center = ScreenToMap(CanvasWidth * 0.5f, CanvasHeight * 0.5f);
        return new MapPointDto
        {
            X = Math.Clamp(center.X, 0f, MapWidth),
            Y = Math.Clamp(center.Y, 0f, MapHeight)
        };
    }

    private bool TryGetMapPoint(MouseEventArgs args, out float mapX, out float mapY)
    {
        var (rawX, rawY) = ScreenToMap((float)args.OffsetX, (float)args.OffsetY);
        if (rawX < 0 || rawX > MapWidth || rawY < 0 || rawY > MapHeight)
        {
            mapX = 0;
            mapY = 0;
            return false;
        }

        mapX = Math.Clamp(rawX, 0, MapWidth);
        mapY = Math.Clamp(rawY, 0, MapHeight);
        return true;
    }

    private void ClampView()
    {
        // When the map is smaller than the viewport on an axis, centre it on the "desk"
        // instead of pinning it to the top-left corner.
        var visibleWidth = CanvasWidth / _zoom;
        var visibleHeight = CanvasHeight / _zoom;
        _viewX = visibleWidth >= MapWidth
            ? -(visibleWidth - MapWidth) / 2f
            : Math.Clamp(_viewX, 0f, MapWidth - visibleWidth);
        _viewY = visibleHeight >= MapHeight
            ? -(visibleHeight - MapHeight) / 2f
            : Math.Clamp(_viewY, 0f, MapHeight - visibleHeight);
    }

    private async Task HandlePointToolAsync(MouseEventArgs args)
    {
        if (_placementType == PlacementType.Title)
        {
            if (!TryGetMapPoint(args, out var titleMapX, out var titleMapY))
            {
                return;
            }

            await PlaceTitleAtPointAsync(titleMapX, titleMapY);
            await DrawAsync();
            return;
        }

        if (_placementType == PlacementType.Land)
        {
            _statusMessage = "Land can only be placed with the Polygon tool.";
            return;
        }

        if (_placementType == PlacementType.Water)
        {
            _statusMessage = "Water can only be placed with the Polygon tool.";
            return;
        }

        if (!IsToolCompatible(MapToolType.Point, _placementType))
        {
            _statusMessage = GetToolIncompatibilityReason(MapToolType.Point);
            return;
        }

        if (!TryGetGroundPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        if (IsCliffAt(mapX, mapY))
        {
            _statusMessage = CliffPlacementMessage;
            return;
        }

        PushUndoState();
        PlacePointFeature(mapX, mapY);
        if (_placementType == PlacementType.House)
        {
            _statusMessage = $"Placed house at {_lastX:0}, {_lastY:0} (unsaved).";
        }
        else if (_placementType == PlacementType.Asset)
        {
            _statusMessage = $"Placed {GetStyleLabel(PlacementType.Asset, GetStyleForPlacement(PlacementType.Asset))} at {_lastX:0}, {_lastY:0} (unsaved).";
        }
        else if (_placementType == PlacementType.Character)
        {
            _statusMessage = $"Placed character at {_lastX:0}, {_lastY:0} (unsaved).";
        }
        else
        {
            _statusMessage = $"Placed tree at {_lastX:0}, {_lastY:0} (unsaved).";
        }

        await DrawAsync();
    }

    private async Task GenerateStarterLandMassAsync()
    {
        if (_placementType != PlacementType.Land)
        {
            _statusMessage = "Select Land before generating a starter land mass.";
            return;
        }

        EnsureAreaLayers();
        var layer = _activeAreaLayer;
        if (layer is null)
        {
            _statusMessage = "Select a layer before generating a starter land mass.";
            return;
        }

        var points = BuildStarterLandMassPoints();
        if (points.Count < 3)
        {
            _statusMessage = "Unable to generate a starter land mass.";
            return;
        }

        if (_useChaoticLandEdges)
        {
            points = BuildChaoticLandEdgePoints(points, LandChaosSegmentLength, LandChaosAmplitude);
        }

        PushUndoState();
        _activePolygonPoints.Clear();
        _liveLandPolygons.Add(new AreaPolygonDto
        {
            FeatureType = "Land",
            LayerIndex = layer.LayerIndex,
            Points = points,
            Style = GetStyleForPlacement(PlacementType.Land)
        });

        _statusMessage = $"Starter land mass placed on {GetLayerLabel(layer)} (unsaved).";
        await DrawAsync();
    }

    private async Task StartEraserAsync(MouseEventArgs args)
    {
        if (!TryGetMapPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        BeginUndoBatch(UndoBatchKind.Eraser);
        PushUndoState();
        _isErasing = true;
        _eraseCount = 0;
        _eraseLastX = mapX;
        _eraseLastY = mapY;

        string? status = null;
        var erased = TryEraseAtPoint(mapX, mapY, out status, showEmptyStatus: true);

        _statusMessage = erased
            ? "Erasing..."
            : status ?? "Nothing to erase.";

        if (!erased && status == "Select a layer before erasing.")
        {
            _isErasing = false;
            EndUndoBatch(false);
        }

        if (erased)
        {
            _eraseCount += 1;
            await DrawAsync();
        }
    }

    private async Task ContinueEraserAsync(MouseEventArgs args)
    {
        if (!TryGetMapPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        var dx = mapX - _eraseLastX;
        var dy = mapY - _eraseLastY;
        var distance = MathF.Sqrt((dx * dx) + (dy * dy));
        if (distance < EraseMinSpacing / _zoom)
        {
            return;
        }

        _eraseLastX = mapX;
        _eraseLastY = mapY;

        if (TryEraseAtPoint(mapX, mapY, out _, showEmptyStatus: false))
        {
            _eraseCount += 1;
            await DrawAsync();
        }
    }

    private void StopEraser()
    {
        _isErasing = false;
        _statusMessage = _eraseCount == 0
            ? "Nothing erased."
            : $"Erased {_eraseCount} item{(_eraseCount == 1 ? string.Empty : "s")}.";
        EndUndoBatch(_eraseCount > 0);
    }

    // ── Save / Load ───────────────────────────────────────────────────────────────

    private async Task SaveEditsAsync()
    {
        if (!HasUnsavedChanges)
        {
            return;
        }

        if (!IsLoggedIn)
        {
            _statusMessage = "Please log in to save features to the map.";
            return;
        }

        if (!_hasMap)
        {
            _statusMessage = "Create a new map before saving features.";
            return;
        }

        // Capture point-feature editor state so we can restore it after the save
        // replaces the live lists with fresh server clones.
        var wasPointEditorOpen = _isPointFeatureEditorOpen;
        var editingPos = wasPointEditorOpen && _editingPointFeature is not null
            ? GetPointFeaturePosition(_editingPointFeature)
            : null;
        var editingWasTree = _editingPointFeature?.Tree is not null;
        var editingWasHouse = _editingPointFeature?.House is not null;
        var editingWasAsset = _editingPointFeature?.Asset is not null;

        _isSaving = true;
        _statusMessage = "Saving changes...";

        var request = ComputeDiff(_lastSavedSnapshot!);

        using var response = await Http.PostAsJsonAsync("api/map/edits", request);

        if (response.IsSuccessStatusCode)
        {
            var map = await response.Content.ReadFromJsonAsync<MapDto>();
            _liveTrees = CloneList(map?.Trees ?? new List<TreeFeatureDto>());
            _liveHouses = CloneList(map?.Houses ?? new List<HouseFeatureDto>());
            _liveAssets = CloneList(map?.Assets ?? new List<AssetFeatureDto>());
            _liveCharacters = CloneList(map?.Characters ?? new List<CharacterFeatureDto>());
            _liveTitles = CloneList(map?.Titles ?? new List<TitleFeatureDto>());
            _liveWaterPolygons.Clear();
            _liveLandPolygons.Clear();
            _liveElevationPolygons.Clear();
            LoadAreaPolygons(map);
            LoadAreaLayers(map);
            _elevationDisplay = ElevationRules.Normalize(map?.ElevationDisplay);
            ClearStaged();
            _lastSavedSnapshot = CaptureLiveSnapshot();
            CancelRelationshipEdit();
            _dirtyHint = false;
            _lastSavedAt = DateTime.Now;
            _statusMessage = "Changes saved.";

            // Attempt to reopen the editor on the same feature in the fresh lists.
            // ClearStaged() already called ClearEditSelection, so editor state is cleared;
            // we re-establish it here if we can find the feature by position.
            if (wasPointEditorOpen && editingPos is not null)
            {
                TreeFeatureDto? matchTree = null;
                HouseFeatureDto? matchHouse = null;
                AssetFeatureDto? matchAsset = null;

                if (editingWasTree)
                {
                    matchTree = _liveTrees.FirstOrDefault(t =>
                        MathF.Abs(t.X - editingPos.X) < 1f && MathF.Abs(t.Y - editingPos.Y) < 1f);
                }
                else if (editingWasHouse)
                {
                    matchHouse = _liveHouses.FirstOrDefault(h =>
                        MathF.Abs(h.X - editingPos.X) < 1f && MathF.Abs(h.Y - editingPos.Y) < 1f);
                }
                else if (editingWasAsset)
                {
                    matchAsset = _liveAssets.FirstOrDefault(a =>
                        MathF.Abs(a.X - editingPos.X) < 1f && MathF.Abs(a.Y - editingPos.Y) < 1f);
                }

                if (matchTree is not null || matchHouse is not null || matchAsset is not null)
                {
                    _editingPointFeature = new EditingPointFeature { Tree = matchTree, House = matchHouse, Asset = matchAsset };
                    _editingPointOriginalPosition = GetPointFeaturePosition(_editingPointFeature);
                    BeginUndoBatch(UndoBatchKind.Edit);
                    _isPointFeatureEditorOpen = true;
                    CenterViewOnPointInEditor(editingPos.X, editingPos.Y);
                }
            }

            await DrawAsync();
        }
        else if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            await UserState.SetUserAsync(null);
            _statusMessage = "Your session is no longer valid. Please log in again.";
        }
        else
        {
            var message = await response.Content.ReadAsStringAsync();
            _statusMessage = string.IsNullOrWhiteSpace(message)
                ? "Failed to save changes."
                : message;
        }

        _isSaving = false;
        TryReturnToIdle();
    }

    private async Task ReloadAsync()
    {
        await LoadMapAsync();
        await DrawAsync();
    }

    private async Task HandlePointerToolClickAsync(MouseEventArgs args)
    {
        if (!TryGetMapPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        var hitRadius = GetEditHitRadius();
        var pointFeature = FindPointFeatureAtPoint(mapX, mapY, hitRadius, EraserTarget.Character, false);
        if (pointFeature?.Character is null)
        {
            _statusMessage = "Click a character to view details.";
            return;
        }

        ClearEditSelection(true);
        _editingPointFeature = pointFeature;
        _editingPointOriginalPosition = GetPointFeaturePosition(pointFeature);
        OpenCharacterEditor(pointFeature.Character, readOnly: true, resetRelationshipForm: true);
        _statusMessage = "Viewing character details.";
        await DrawAsync();
    }

    private async Task PerformUndoAsync()
    {
        if (_undoStack.Count == 0)
        {
            _statusMessage = "Nothing to undo.";
            return;
        }

        _redoStack.Add(CaptureUndoState());
        _isUndoing = true;
        _undoBatchKind = UndoBatchKind.None;
        _undoBatchPushed = false;

        var state = _undoStack[^1];
        _undoStack.RemoveAt(_undoStack.Count - 1);
        ApplyUndoState(state);
        ClearEditSelection(true);
        _dirtyHint = true;
        _statusMessage = "Undo complete.";
        _isUndoing = false;
        await DrawAsync();
    }

    private async Task PerformRedoAsync()
    {
        if (_redoStack.Count == 0)
        {
            _statusMessage = "Nothing to redo.";
            return;
        }

        _undoStack.Add(CaptureUndoState());
        _isRedoing = true;
        _undoBatchKind = UndoBatchKind.None;
        _undoBatchPushed = false;

        var state = _redoStack[^1];
        _redoStack.RemoveAt(_redoStack.Count - 1);
        ApplyUndoState(state);
        ClearEditSelection(true);
        _dirtyHint = true;
        _statusMessage = "Redo complete.";
        _isRedoing = false;
        await DrawAsync();
    }

    private async Task LoadMapAsync()
    {
        CloseRelationshipTree();
        _isLoading = true;
        _statusMessage = "Loading map from the server...";

        if (!IsLoggedIn)
        {
            _hasMap = false;
            ResetAreaLayers();
            ClearStaged();
            ClearUndoHistory();
            _liveTrees = new List<TreeFeatureDto>();
            _liveHouses = new List<HouseFeatureDto>();
            _liveAssets = new List<AssetFeatureDto>();
            _liveCharacters = new List<CharacterFeatureDto>();
            _liveTitles = new List<TitleFeatureDto>();
            _liveWaterPolygons.Clear();
            _liveLandPolygons.Clear();
            _liveElevationPolygons.Clear();
            _elevationDisplay = new ElevationDisplayDto();
            _lastSavedSnapshot = new LiveMapSnapshot();
            _statusMessage = "Log in, then return to Start to create a map.";
            _isLoading = false;
            return;
        }

        if (MapId <= 0)
        {
            _hasMap = false;
            ResetAreaLayers();
            ClearStaged();
            ClearUndoHistory();
            _liveTrees = new List<TreeFeatureDto>();
            _liveHouses = new List<HouseFeatureDto>();
            _liveAssets = new List<AssetFeatureDto>();
            _liveCharacters = new List<CharacterFeatureDto>();
            _liveTitles = new List<TitleFeatureDto>();
            _liveWaterPolygons.Clear();
            _liveLandPolygons.Clear();
            _liveElevationPolygons.Clear();
            _elevationDisplay = new ElevationDisplayDto();
            _lastSavedSnapshot = new LiveMapSnapshot();
            _statusMessage = "Select a map from Start.";
            _isLoading = false;
            return;
        }

        using var response = await Http.GetAsync(GetMapUrl());
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            await UserState.SetUserAsync(null);
            _statusMessage = "Your session is no longer valid. Please log in again.";
            _isLoading = false;
            return;
        }

        if (!response.IsSuccessStatusCode)
        {
            var message = await response.Content.ReadAsStringAsync();
            _statusMessage = string.IsNullOrWhiteSpace(message)
                ? "Failed to load map."
                : message;
            _isLoading = false;
            return;
        }

        var map = await response.Content.ReadFromJsonAsync<MapDto>();
        _liveTrees = CloneList(map?.Trees ?? new List<TreeFeatureDto>());
        _liveHouses = CloneList(map?.Houses ?? new List<HouseFeatureDto>());
        _liveAssets = CloneList(map?.Assets ?? new List<AssetFeatureDto>());
        _liveCharacters = CloneList(map?.Characters ?? new List<CharacterFeatureDto>());
        _liveTitles = CloneList(map?.Titles ?? new List<TitleFeatureDto>());
        _liveWaterPolygons.Clear();
        _liveLandPolygons.Clear();
        _liveElevationPolygons.Clear();
        LoadAreaPolygons(map);
        _hasMap = map?.Id > 0;
        LoadAreaLayers(map);
        _backgroundColor = map?.BackgroundColor ?? "#b8d4e8";
        _showGrid = map?.ShowGrid ?? true;
        _mapStyle = map?.MapStyle ?? "FullColor";
        _elevationDisplay = ElevationRules.Normalize(map?.ElevationDisplay);
        _mapWidth = (map?.Width > 0) ? map.Width : MapScale.DefaultMapWidthMeters;
        _mapHeight = (map?.Height > 0) ? map.Height : MapScale.DefaultMapHeightMeters;
        _mapSettingsWidthInput = (int)_mapWidth;
        _mapSettingsHeightInput = (int)_mapHeight;
        _exportFileName = string.IsNullOrWhiteSpace(map?.Name) ? $"map-{MapId}" : map.Name;
        _mapName = map?.Name ?? string.Empty;
        ClearStaged();
        ClearUndoHistory();
        _lastSavedSnapshot = CaptureLiveSnapshot();
        _dirtyHint = false;
        _fitViewPending = true;

        _statusMessage = _hasMap
            ? "Pick something from the library, then click the map to place it."
            : "No map found. Return to My Maps and create a new one.";
        _isLoading = false;
        _mapJustLoaded = true;
    }

    [JSInvokable]
    public async Task HandleUndoShortcut()
    {
        await PerformUndoAsync();
        // Invoked from JS, so Blazor won't re-render on its own (undo/redo buttons, hint).
        StateHasChanged();
    }

    private async Task DrawAsync()
    {
        var renderState = BuildRenderState();
        await JS.InvokeVoidAsync("inkAndRealmDemo.drawMap", CanvasId, renderState);
    }

    // ── Tool & Placement Selection ────────────────────────────────────────────────

    private Task SelectPlacement(PlacementType placementType)
    {
        _placementType = placementType;
        if (IsPointPlacement(placementType))
        {
            if (_editingPolygon is not null)
            {
                _editingPolygon = null;
                _editingOriginalPoints = null;
                _editingPointIndex = -1;
                _editingEdgeIndex = -1;
                _isDraggingEditPoint = false;
                _ = InvokeAsync(DrawAsync);
            }
        }
        return Task.CompletedTask;
    }

    private Task SelectPlacementStyle(PlacementType placementType, string style)
    {
        _selectedStyleByPlacement[placementType] = style;
        return SelectPlacement(placementType);
    }

    private void HandlePlacementButtonClick(PlacementType placementType)
    {
        if (_placementType == placementType)
        {
            // Already selected: toggle style menu open/closed
            _styleMenuOpenFor = _styleMenuOpenFor == placementType ? null : placementType;
        }
        else
        {
            // Not selected: select it and close any open menu
            _styleMenuOpenFor = null;
            _ = SelectPlacement(placementType);
        }
    }

    private Task SelectPlacementStyleAndCloseMenu(PlacementType placementType, string style)
    {
        _styleMenuOpenFor = null;
        return SelectPlacementStyle(placementType, style);
    }

    private void CloseStyleMenu()
    {
        _styleMenuOpenFor = null;
    }

    // Registry asset type behind each built-in placement (null = not a registry asset).
    private string? GetAssetTypeId(PlacementType placementType) => placementType switch
    {
        PlacementType.Tree => "tree",
        PlacementType.House => "house",
        PlacementType.Character => "character",
        PlacementType.Land => "land",
        PlacementType.Asset => string.IsNullOrEmpty(_selectedAssetTypeId) ? null : _selectedAssetTypeId,
        _ => null
    };

    // Library click on a generic asset type (one whose registry type has no built-in feature).
    private async Task SelectGenericAssetAsync(string assetTypeId, string style)
    {
        _selectedAssetTypeId = assetTypeId;
        await SelectLibraryItemAsync(PlacementType.Asset, style);
    }

    // New placements record which registry version draws them (frozen once approved) and a seed.
    private int GetLatestAssetVersion(string typeId, string? style) => AssetCatalog.GetLatestVersion(typeId, style);

    private static int NewSeed() => Random.Shared.Next(1, int.MaxValue);

    // Style label / preview for the object open in the point-feature editor (which may be a generic
    // asset of a different type than the one selected in the library).
    private string GetEditingStyleLabel(string style)
    {
        if (_editingPointFeature?.Asset is { } asset)
        {
            return AssetCatalog.GetStyleDisplayName(asset.AssetType, style) ?? style;
        }

        return GetEditingPointFeaturePlacementType() is { } placement ? GetStyleLabel(placement, style) : style;
    }

    private string GetEditingStyleImageUrl(string style)
    {
        if (_editingPointFeature?.Asset is { } asset)
        {
            return AssetCatalog.GetPreviewUrl(asset.AssetType, style) ?? string.Empty;
        }

        return GetEditingPointFeaturePlacementType() is { } placement ? GetStyleImageUrl(placement, style) : string.Empty;
    }

    // Style ids come from the asset registry; the static lists above are the fallback when it can't load.
    private IReadOnlyList<string> GetStylesForPlacement(PlacementType placementType)
    {
        var typeId = GetAssetTypeId(placementType);
        if (typeId is not null)
        {
            var fromRegistry = AssetCatalog.GetStyleIds(typeId);
            if (fromRegistry.Count > 0)
            {
                return fromRegistry;
            }
        }

        return FeatureStyleDefinitions.First(d => d.PlacementType == placementType).Styles;
    }

    // What the user sees for a style id ("oak" -> "Oak").
    private string GetStyleLabel(PlacementType placementType, string? style)
    {
        var typeId = GetAssetTypeId(placementType);
        return (typeId is null ? null : AssetCatalog.GetStyleDisplayName(typeId, style))
            ?? style
            ?? string.Empty;
    }

    private async Task SelectTool(MapToolType tool)
    {
        if (tool == MapToolType.Undo)
        {
            await PerformUndoAsync();
            return;
        }
        if (tool == MapToolType.Redo)
        {
            await PerformRedoAsync();
            return;
        }

        if (_activePolygonPoints.Count > 0)
        {
            _activePolygonPoints.Clear();
            _ = InvokeAsync(DrawAsync);
        }
        _activeTool = tool;
        if (_isBrushing)
        {
            var keepUndo = _brushStrokeCount > 0;
            _isBrushing = false;
            _brushStrokeCount = 0;
            if (_undoBatchKind == UndoBatchKind.Brush)
            {
                EndUndoBatch(keepUndo);
            }
        }
        if (_isErasing)
        {
            var keepUndo = _eraseCount > 0;
            _isErasing = false;
            _eraseCount = 0;
            if (_undoBatchKind == UndoBatchKind.Eraser)
            {
                EndUndoBatch(keepUndo);
            }
        }
        if (_activeTool != MapToolType.Brush)
        {
            _hasBrushCursor = false;
        }
        if (tool != MapToolType.Edit && (_editingPolygon is not null || _editingPointFeature is not null))
        {
            ClearEditSelection(false);
            _ = InvokeAsync(DrawAsync);
        }
        _statusMessage = ActiveToolDefinition.IsImplemented
            ? $"{ActiveToolDefinition.Label} tool selected."
            : $"{ActiveToolDefinition.Label} tool is not available yet.";

        if (tool == MapToolType.Edit)
        {
            _statusMessage = "Edit tool selected. Click a feature to edit; right-click to confirm.";
        }

        if (tool == MapToolType.Duplicate)
        {
            _statusMessage = "Duplicate tool selected. Click a feature to clone.";
        }

        if (tool == MapToolType.Elevation)
        {
            _statusMessage = "Elevation tool selected. Click around an area to outline it; right-click to finish.";
        }
    }

    private void SelectEraserTarget(EraserTarget target)
    {
        _eraserTarget = target;
        _statusMessage = $"Eraser set to {GetEraserTargetLabel(target)}.";
    }

    // ── Layer Management ──────────────────────────────────────────────────────────

    // Guarantees at least one layer always exists and an active layer is selected.
    // Called before any polygon/eraser operation that requires a layer context.
    private void EnsureAreaLayers()
    {
        if (_areaLayers.Count == 0)
        {
            var featureType = GetAreaPlacementFeatureType();
            var layer = new AreaLayerDto
            {
                LayerKey = $"{featureType.ToLowerInvariant()}-0",
                LayerIndex = 0,
                FeatureType = featureType
            };
            _areaLayers.Add(layer);
            _activeAreaLayer = layer;
        }
        else if (_activeAreaLayer is null)
        {
            _activeAreaLayer = _areaLayers.OrderBy(layer => layer.LayerIndex).First();
        }
    }

    private void LoadAreaLayers(MapDto? map)
    {
        var desiredLayerIndex = _activeAreaLayer?.LayerIndex;
        _areaLayers.Clear();
        if (map?.AreaLayers is not null && map.AreaLayers.Count > 0)
        {
            _areaLayers.AddRange(map.AreaLayers);
        }

        NormalizeAreaLayers();
        if (_areaLayers.Count > 0)
        {
            _activeAreaLayer = desiredLayerIndex is null
                ? null
                : _areaLayers.FirstOrDefault(layer => layer.LayerIndex == desiredLayerIndex.Value);
        }
        else
        {
            _activeAreaLayer = null;
        }
        EnsureAreaLayers();
    }

    private void LoadAreaPolygons(MapDto? map)
    {
        if (map?.AreaPolygons is null || map.AreaPolygons.Count == 0)
        {
            return;
        }

        foreach (var polygon in map.AreaPolygons)
        {
            if (polygon is null || polygon.Points.Count == 0)
            {
                continue;
            }

            if (IsLandFeatureType(polygon.FeatureType))
            {
                _liveLandPolygons.Add(polygon);
            }
            else if (IsWaterFeatureType(polygon.FeatureType))
            {
                _liveWaterPolygons.Add(polygon);
            }
            else if (ElevationRules.IsElevation(polygon))
            {
                polygon.Elevation = ElevationRules.Normalize(polygon.Elevation, polygon.Points.Count);
                _liveElevationPolygons.Add(polygon);
            }
        }
    }

    private void ResetAreaLayers()
    {
        _areaLayers.Clear();
        _activeAreaLayer = null;
        EnsureAreaLayers();
    }

    private void NormalizeAreaLayers()
    {
        if (_areaLayers.Count == 0)
        {
            return;
        }

        _areaLayers.Sort((left, right) =>
        {
            var indexCompare = left.LayerIndex.CompareTo(right.LayerIndex);
            return indexCompare != 0 ? indexCompare : string.CompareOrdinal(left.LayerKey, right.LayerKey);
        });
    }

    private void AddAreaLayer()
    {
        PushUndoState();
        var nextIndex = GetNextLayerIndex();
        var featureType = GetAreaPlacementFeatureType();
        var layer = new AreaLayerDto
        {
            LayerKey = $"{featureType.ToLowerInvariant()}-{nextIndex}",
            LayerIndex = nextIndex,
            FeatureType = featureType
        };
        _areaLayers.Add(layer);
        NormalizeAreaLayers();
        _activeAreaLayer = layer;
        _statusMessage = $"{GetLayerLabel(layer)} created.";
    }

    private void SelectAreaLayer(AreaLayerDto layer)
    {
        _activeAreaLayer = layer;
        _statusMessage = $"{GetLayerLabel(layer)} selected.";
    }

    private void StartRenameLayer(AreaLayerDto layer)
    {
        _renamingLayer = layer;
        _renamingLayerName = string.IsNullOrWhiteSpace(layer.Name) ? GetLayerLabel(layer) : layer.Name;
    }

    private void CommitRenameLayer()
    {
        if (_renamingLayer is null) return;
        _renamingLayer.Name = string.IsNullOrWhiteSpace(_renamingLayerName) ? null : _renamingLayerName.Trim();
        _renamingLayer = null;
        _renamingLayerName = string.Empty;
    }

    private void CancelRenameLayer()
    {
        _renamingLayer = null;
        _renamingLayerName = string.Empty;
    }

    private void HandleLayerRenameKeyDown(KeyboardEventArgs args)
    {
        if (args.Key == "Enter")
            CommitRenameLayer();
        else if (args.Key == "Escape")
            CancelRenameLayer();
    }

    private async Task PromptDeleteLayerAsync(AreaLayerDto layer)
    {
        var label = GetLayerLabel(layer);
        var confirmed = await ShowConfirmDialogAsync(
            "Delete Layer",
            $"Delete {label}? Everything on this layer will be removed.");
        if (!confirmed)
            return;

        PushUndoState();
        DeleteAreaLayer(layer);
        _statusMessage = $"{label} deleted.";
        await DrawAsync();
    }

    private void DeleteAreaLayer(AreaLayerDto layer)
    {
        var layerIndex = layer.LayerIndex;
        if (_activeAreaLayer?.LayerIndex == layerIndex)
        {
            _activePolygonPoints.Clear();
        }

        if (_editingPolygon is not null && _editingPolygon.LayerIndex == layerIndex)
        {
            ClearEditSelection(true);
        }

        if (_editingPointFeature is not null)
        {
            var epfLayer = _editingPointFeature.Tree?.LayerIndex
                ?? _editingPointFeature.House?.LayerIndex
                ?? _editingPointFeature.Asset?.LayerIndex
                ?? _editingPointFeature.Character?.LayerIndex;
            if (epfLayer == layerIndex)
            {
                ClearEditSelection(true);
            }
        }

        foreach (var tree in _liveTrees.Where(t => t.LayerIndex == layerIndex && t.Id > 0).ToList())
        {
            RemoveTitlesForTargetFeature(tree.Id);
        }
        _liveTrees.RemoveAll(t => t.LayerIndex == layerIndex);

        foreach (var house in _liveHouses.Where(h => h.LayerIndex == layerIndex && h.Id > 0).ToList())
        {
            RemoveTitlesForTargetFeature(house.Id);
        }
        _liveHouses.RemoveAll(h => h.LayerIndex == layerIndex);

        foreach (var asset in _liveAssets.Where(a => a.LayerIndex == layerIndex && a.Id > 0).ToList())
        {
            RemoveTitlesForTargetFeature(asset.Id);
        }
        _liveAssets.RemoveAll(a => a.LayerIndex == layerIndex);

        foreach (var character in _liveCharacters.Where(c => c.LayerIndex == layerIndex).ToList())
        {
            RemoveStagedRelationshipChangesForTarget(character.Id);
        }
        _liveCharacters.RemoveAll(c => c.LayerIndex == layerIndex);

        foreach (var polygon in _liveWaterPolygons.Where(p => p.LayerIndex == layerIndex && p.Id > 0).ToList())
        {
            RemoveStagedRelationshipChangesForTarget(polygon.Id);
        }

        foreach (var polygon in _liveLandPolygons.Where(p => p.LayerIndex == layerIndex && p.Id > 0).ToList())
        {
            RemoveStagedRelationshipChangesForTarget(polygon.Id);
        }

        _liveWaterPolygons.RemoveAll(polygon => polygon.LayerIndex == layerIndex);
        _liveLandPolygons.RemoveAll(polygon => polygon.LayerIndex == layerIndex);
        // Regions nested in a removed region stay, standing on the ground below it.
        _liveElevationPolygons.RemoveAll(polygon => polygon.LayerIndex == layerIndex);
        _areaLayers.RemoveAll(existing => existing.LayerIndex == layerIndex);

        if (_activeAreaLayer == layer)
        {
            _activeAreaLayer = null;
        }

        NormalizeAreaLayers();
        EnsureAreaLayers();
    }

    private int GetNextLayerIndex()
    {
        return _areaLayers.Count == 0 ? 0 : _areaLayers.Max(layer => layer.LayerIndex) + 1;
    }

    private string GetLayerLabel(AreaLayerDto layer, int fallbackIndex = 0)
    {
        if (!string.IsNullOrWhiteSpace(layer.Name))
            return layer.Name;
        var index = layer.LayerIndex >= 0 ? layer.LayerIndex : fallbackIndex;
        return $"Layer {index + 1}";
    }

    private string GetEraserTargetLabel(EraserTarget target)
    {
        return EraserTargetDefinitions.First(definition => definition.Target == target).Label;
    }


    private string GetMapUrl()
    {
        var sessionToken = UserState.CurrentUser?.SessionToken;
        if (!string.IsNullOrWhiteSpace(sessionToken))
        {
            return $"api/map/{MapId}?sessionToken={Uri.EscapeDataString(sessionToken)}";
        }

        var userId = UserState.CurrentUser?.UserId;
        return userId is null ? $"api/map/{MapId}" : $"api/map/{MapId}?userId={userId.Value}";
    }

    private string RelationshipTreeViewBox => FormattableString.Invariant(
        $"{_relationshipTreeViewX} {_relationshipTreeViewY} {RelationshipTreeCanvasWidth / _relationshipTreeZoom} {RelationshipTreeCanvasHeight / _relationshipTreeZoom}");
    private string RelationshipTreeCanvasShellClass => _isRelationshipTreePanning
        ? "relationship-tree-canvas-shell relationship-tree-canvas-shell-panning"
        : "relationship-tree-canvas-shell";

    // ── Character Tree — Interaction (pan, zoom, node drag) ───────────────────────

    private void BeginRelationshipTreePan(MouseEventArgs args)
    {
        if (_isRelationshipTreeLoading || _relationshipTreeNodes.Count == 0 || args.Button != 0)
        {
            return;
        }

        _isRelationshipTreePanning = true;
        _relationshipTreeSuppressNodeClick = false;
        _relationshipTreePanStartClientX = (float)args.ClientX;
        _relationshipTreePanStartClientY = (float)args.ClientY;
        _relationshipTreePanOriginX = _relationshipTreeViewX;
        _relationshipTreePanOriginY = _relationshipTreeViewY;
    }

    private async Task BeginNodeDrag(RelationshipTreeNode node, MouseEventArgs args)
    {
        if (args.Button != 0)
        {
            return;
        }

        _draggingNode = node;
        _nodeDragStartClientX = (float)args.ClientX;
        _nodeDragStartClientY = (float)args.ClientY;
        _nodeDragStartNodeX = node.X;
        _nodeDragStartNodeY = node.Y;
        _nodeDragMoved = false;
        _isRelationshipTreePanning = false;
        _relationshipTreeSuppressNodeClick = false;

        var svgScale = await JS.InvokeAsync<SvgScreenScale?>("inkAndRealmDemo.getSvgScreenScale", "relationship-tree-svg");
        _nodeDragClientToSvgScaleX = svgScale?.ScaleX ?? 1f / _relationshipTreeZoom;
        _nodeDragClientToSvgScaleY = svgScale?.ScaleY ?? 1f / _relationshipTreeZoom;
    }

    private async Task UpdateRelationshipTreeMouse(MouseEventArgs args)
    {
        if (_draggingNode is not null)
        {
            if (args.Buttons == 0)
            {
                await EndRelationshipTreeMouse(args);
                return;
            }

            var dx = (float)args.ClientX - _nodeDragStartClientX;
            var dy = (float)args.ClientY - _nodeDragStartClientY;
            if (!_nodeDragMoved && (MathF.Abs(dx) > 3f || MathF.Abs(dy) > 3f))
            {
                _nodeDragMoved = true;
                _relationshipTreeSuppressNodeClick = true;
            }

            if (_nodeDragMoved)
            {
                _draggingNode.X = ClampRelationshipTreeX(_nodeDragStartNodeX + dx * _nodeDragClientToSvgScaleX);
                _draggingNode.Y = ClampRelationshipTreeY(_nodeDragStartNodeY + dy * _nodeDragClientToSvgScaleY);
            }

            return;
        }

        if (!_isRelationshipTreePanning)
        {
            return;
        }

        if (args.Buttons == 0)
        {
            await EndRelationshipTreeMouse(args);
            return;
        }

        var panDx = (float)args.ClientX - _relationshipTreePanStartClientX;
        var panDy = (float)args.ClientY - _relationshipTreePanStartClientY;
        if (MathF.Abs(panDx) > 2f || MathF.Abs(panDy) > 2f)
        {
            _relationshipTreeSuppressNodeClick = true;
        }

        _relationshipTreeViewX = _relationshipTreePanOriginX - (panDx / _relationshipTreeZoom);
        _relationshipTreeViewY = _relationshipTreePanOriginY - (panDy / _relationshipTreeZoom);
        ClampRelationshipTreeViewport();
    }

    private async Task EndRelationshipTreeMouse(MouseEventArgs _)
    {
        if (_draggingNode is not null)
        {
            var moved = _nodeDragMoved;
            _draggingNode = null;
            _nodeDragMoved = false;
            if (moved)
            {
                await SaveTreeNodePositionsAsync(clearAll: false);
            }

            return;
        }

        _isRelationshipTreePanning = false;
    }

    private void HandleRelationshipTreeWheel(WheelEventArgs args)
    {
        if (_isRelationshipTreeLoading || _relationshipTreeNodes.Count == 0)
        {
            return;
        }

        if (args.DeltaY < 0)
        {
            ZoomRelationshipTree(RelationshipTreeZoomStep);
            return;
        }

        if (args.DeltaY > 0)
        {
            ZoomRelationshipTree(1f / RelationshipTreeZoomStep);
        }
    }

    private void ZoomInRelationshipTree()
    {
        ZoomRelationshipTree(RelationshipTreeZoomStep);
    }

    private void ZoomOutRelationshipTree()
    {
        ZoomRelationshipTree(1f / RelationshipTreeZoomStep);
    }

    private void ResetRelationshipTreeZoom()
    {
        ResetRelationshipTreeViewport();
    }

    private void ZoomRelationshipTree(float factor)
    {
        if (factor <= 0f)
        {
            return;
        }

        var oldZoom = _relationshipTreeZoom;
        var nextZoom = Math.Clamp(oldZoom * factor, RelationshipTreeMinZoom, RelationshipTreeMaxZoom);
        if (MathF.Abs(nextZoom - oldZoom) < 0.001f)
        {
            return;
        }

        var oldViewWidth = RelationshipTreeCanvasWidth / oldZoom;
        var oldViewHeight = RelationshipTreeCanvasHeight / oldZoom;
        var centerX = _relationshipTreeViewX + (oldViewWidth * 0.5f);
        var centerY = _relationshipTreeViewY + (oldViewHeight * 0.5f);

        _relationshipTreeZoom = nextZoom;

        var nextViewWidth = RelationshipTreeCanvasWidth / _relationshipTreeZoom;
        var nextViewHeight = RelationshipTreeCanvasHeight / _relationshipTreeZoom;
        _relationshipTreeViewX = centerX - (nextViewWidth * 0.5f);
        _relationshipTreeViewY = centerY - (nextViewHeight * 0.5f);

        ClampRelationshipTreeViewport();
    }

    private void ResetRelationshipTreeViewport()
    {
        _relationshipTreeZoom = 1f;
        _relationshipTreeViewX = 0f;
        _relationshipTreeViewY = 0f;
        _isRelationshipTreePanning = false;
        _relationshipTreeSuppressNodeClick = false;
    }

    private void ClampRelationshipTreeViewport()
    {
        var viewWidth = RelationshipTreeCanvasWidth / _relationshipTreeZoom;
        var viewHeight = RelationshipTreeCanvasHeight / _relationshipTreeZoom;
        var maxViewX = MathF.Max(0f, RelationshipTreeCanvasWidth - viewWidth);
        var maxViewY = MathF.Max(0f, RelationshipTreeCanvasHeight - viewHeight);

        _relationshipTreeViewX = Math.Clamp(_relationshipTreeViewX, 0f, maxViewX);
        _relationshipTreeViewY = Math.Clamp(_relationshipTreeViewY, 0f, maxViewY);
    }

    // ── Character Tree — Data (open, close, layout, save positions) ───────────────

    private async Task OpenRelationshipTreeAsync()
    {
        if (_isRelationshipTreeOpen)
        {
            return;
        }

        if (!IsLoggedIn)
        {
            _statusMessage = "Log in to view the Character Tree.";
            return;
        }

        if (!_hasMap || MapId <= 0)
        {
            _statusMessage = "Load a map before opening the Character Tree.";
            return;
        }

        _isRelationshipTreeOpen = true;
        _isRelationshipTreeLoading = true;
        _relationshipTreeStatusMessage = string.Empty;
        _relationshipTreeNodes.Clear();
        _relationshipTreeMergedEdges.Clear();
        _relationshipTreeNodeLookup.Clear();
        ResetRelationshipTreeViewport();

        try
        {
            using var response = await Http.GetAsync(GetMapUrl());
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                await UserState.SetUserAsync(null);
                _relationshipTreeStatusMessage = "Your session is no longer valid. Please log in again.";
                return;
            }

            if (!response.IsSuccessStatusCode)
            {
                _relationshipTreeStatusMessage = "Failed to load saved relationship data.";
                return;
            }

            var map = await response.Content.ReadFromJsonAsync<MapDto>();
            if (map is null || map.Id <= 0)
            {
                _relationshipTreeStatusMessage = "Map data was not found.";
                return;
            }

            var newlyPositioned = BuildRelationshipTree(map);
            if (HasUnsavedChanges)
            {
                _relationshipTreeStatusMessage = "Showing saved state only. Unsaved changes are not included.";
            }

            if (newlyPositioned.Count > 0)
            {
                _ = SaveTreeNodePositionsAsync(clearAll: false, onlyNodes: newlyPositioned);
            }
        }
        catch
        {
            _relationshipTreeStatusMessage = "Failed to load saved relationship data.";
        }
        finally
        {
            _isRelationshipTreeLoading = false;
        }
    }

    private void CloseRelationshipTree()
    {
        _isRelationshipTreeOpen = false;
        _isRelationshipTreeLoading = false;
        _isRecalculatePromptOpen = false;
        _relationshipTreeStatusMessage = string.Empty;
        _relationshipTreeNodes.Clear();
        _relationshipTreeMergedEdges.Clear();
        _relationshipTreeNodeLookup.Clear();
        ResetRelationshipTreeViewport();
        TryReturnToIdle();
    }

    private async Task SaveTreeNodePositionsAsync(
        bool clearAll = false,
        IReadOnlyList<RelationshipTreeNode>? onlyNodes = null)
    {
        if (_isSavingTreePositions || !_hasMap)
        {
            return;
        }

        var nodesToSave = onlyNodes is not null
            ? onlyNodes
            : (IReadOnlyList<RelationshipTreeNode>)_relationshipTreeNodes;

        if (nodesToSave.Count == 0 && !clearAll)
        {
            return;
        }

        _isSavingTreePositions = true;
        try
        {
            var userId = UserState.CurrentUser?.UserId;
            var sessionToken = UserState.CurrentUser?.SessionToken;
            var request = new SaveTreeNodePositionsRequest
            {
                UserId = userId,
                SessionToken = sessionToken,
                MapId = MapId,
                ClearAll = clearAll,
                Positions = nodesToSave
                    .Select(node => new TreeNodePositionDto
                    {
                        FeatureId = node.FeatureId,
                        FeatureType = node.FeatureType,
                        X = node.X,
                        Y = node.Y
                    })
                    .ToList()
            };

            await Http.PostAsJsonAsync("api/map/tree-positions", request);
        }
        catch
        {
            // Silent fail — positions are still correct in-memory for this session.
        }
        finally
        {
            _isSavingTreePositions = false;
        }
    }

    private void PromptRecalculatePositions()
    {
        _isRecalculatePromptOpen = true;
    }

    private void CancelRecalculatePositions()
    {
        _isRecalculatePromptOpen = false;
    }

    private async Task ConfirmRecalculatePositions()
    {
        _isRecalculatePromptOpen = false;
        if (_relationshipTreeNodes.Count == 0)
        {
            return;
        }

        // Re-run with empty stored positions so all nodes are free.
        var storedPositions = new Dictionary<(int, string), MapPointDto>();
        LayoutRelationshipTreeNodes(_relationshipTreeNodes, _relationshipTreeMergedEdges
            .SelectMany(e =>
            {
                var list = new List<RelationshipTreeDirectedEdge>();
                if (e.AToB is not null) list.Add(e.AToB);
                if (e.BToA is not null) list.Add(e.BToA);
                return list;
            })
            .ToList(), storedPositions, _mapWidth, _mapHeight);

        await SaveTreeNodePositionsAsync(clearAll: true);
    }

    private List<RelationshipTreeNode> BuildRelationshipTree(MapDto map)
    {
        _relationshipTreeNodes.Clear();
        _relationshipTreeMergedEdges.Clear();
        _relationshipTreeNodeLookup.Clear();

        var characters = (map.Characters ?? new List<CharacterFeatureDto>())
            .Where(character => character is not null && character.Id > 0)
            .GroupBy(character => character.Id)
            .Select(group => group.First())
            .OrderBy(character => character.Id)
            .ToList();

        var characterById = characters.ToDictionary(character => character.Id);
        var treeIds = (map.Trees ?? new List<TreeFeatureDto>())
            .Where(tree => tree is not null && tree.Id > 0)
            .Select(tree => tree.Id)
            .ToHashSet();
        var houseIds = (map.Houses ?? new List<HouseFeatureDto>())
            .Where(house => house is not null && house.Id > 0)
            .Select(house => house.Id)
            .ToHashSet();
        var assetLabels = (map.Assets ?? new List<AssetFeatureDto>())
            .Where(asset => asset is not null && asset.Id > 0)
            .ToDictionary(asset => asset.Id, asset => AssetCatalog.GetStyleDisplayName(asset.AssetType, asset.Style) ?? asset.AssetType);
        var landIds = (map.AreaPolygons ?? new List<AreaPolygonDto>())
            .Where(polygon => polygon is not null && polygon.Id > 0 && IsLandFeatureType(polygon.FeatureType))
            .Select(polygon => polygon.Id)
            .ToHashSet();
        var waterIds = (map.AreaPolygons ?? new List<AreaPolygonDto>())
            .Where(polygon => polygon is not null && polygon.Id > 0 && IsWaterFeatureType(polygon.FeatureType))
            .Select(polygon => polygon.Id)
            .ToHashSet();

        var nodeById = new Dictionary<int, RelationshipTreeNode>();
        foreach (var character in characters)
        {
            nodeById[character.Id] = new RelationshipTreeNode
            {
                FeatureId = character.Id,
                FeatureType = "Character",
                Label = BuildRelationshipTreeCharacterLabel(character),
                IsCharacter = true,
                Character = CloneDto(character),
                MapX = character.X,
                MapY = character.Y
            };
        }

        var directedEdges = new List<RelationshipTreeDirectedEdge>();
        foreach (var character in characters)
        {
            if (character.Relationships is null || character.Relationships.Count == 0)
            {
                continue;
            }

            foreach (var relationship in character.Relationships)
            {
                if (relationship is null || relationship.TargetFeatureId <= 0)
                {
                    continue;
                }

                if (!TryResolveRelationshipTreeTargetNode(
                        relationship,
                        characterById,
                        treeIds,
                        houseIds,
                        assetLabels,
                        landIds,
                        waterIds,
                        out var targetNode))
                {
                    continue;
                }

                if (character.Id == targetNode.FeatureId)
                {
                    continue;
                }

                if (!nodeById.ContainsKey(targetNode.FeatureId))
                {
                    nodeById[targetNode.FeatureId] = targetNode;
                }

                directedEdges.Add(new RelationshipTreeDirectedEdge
                {
                    SourceId = character.Id,
                    TargetId = targetNode.FeatureId,
                    RelationshipTypes = relationship.RelationshipTypes is null
                        ? new List<string>()
                        : relationship.RelationshipTypes
                            .Where(value => !string.IsNullOrWhiteSpace(value))
                            .ToList(),
                    Description = relationship.Description ?? string.Empty
                });
            }
        }

        var mergedByPair = new Dictionary<(int NodeAId, int NodeBId), RelationshipTreeMergedEdge>();
        foreach (var edge in directedEdges)
        {
            if (edge.SourceId <= 0 || edge.TargetId <= 0 || edge.SourceId == edge.TargetId)
            {
                continue;
            }

            var nodeAId = Math.Min(edge.SourceId, edge.TargetId);
            var nodeBId = Math.Max(edge.SourceId, edge.TargetId);
            var pairKey = (nodeAId, nodeBId);
            if (!mergedByPair.TryGetValue(pairKey, out var mergedEdge))
            {
                mergedEdge = new RelationshipTreeMergedEdge
                {
                    NodeAId = nodeAId,
                    NodeBId = nodeBId
                };
                mergedByPair[pairKey] = mergedEdge;
            }

            if (edge.SourceId == nodeAId && edge.TargetId == nodeBId)
            {
                mergedEdge.AToB = MergeRelationshipTreeDirectedEdge(mergedEdge.AToB, edge);
            }
            else
            {
                mergedEdge.BToA = MergeRelationshipTreeDirectedEdge(mergedEdge.BToA, edge);
            }
        }

        _relationshipTreeNodes.AddRange(nodeById.Values
            .OrderBy(node => node.IsCharacter ? 0 : 1)
            .ThenBy(node => node.FeatureType, StringComparer.Ordinal)
            .ThenBy(node => node.FeatureId));

        _relationshipTreeMergedEdges.AddRange(mergedByPair.Values
            .Where(edge => edge.AToB is not null || edge.BToA is not null)
            .OrderBy(edge => edge.NodeAId)
            .ThenBy(edge => edge.NodeBId));

        var storedPositions = (map.TreeNodePositions ?? new List<TreeNodePositionDto>())
            .ToDictionary(
                p => (p.FeatureId, p.FeatureType),
                p => new MapPointDto { X = p.X, Y = p.Y });

        var mapWidth = map.Width > 0 ? map.Width : 2000f;
        var mapHeight = map.Height > 0 ? map.Height : 1200f;
        var newlyPositioned = LayoutRelationshipTreeNodes(
            _relationshipTreeNodes, directedEdges, storedPositions, mapWidth, mapHeight);

        foreach (var node in _relationshipTreeNodes)
        {
            _relationshipTreeNodeLookup[node.FeatureId] = node;
        }

        return newlyPositioned;
    }

    private static RelationshipTreeDirectedEdge MergeRelationshipTreeDirectedEdge(
        RelationshipTreeDirectedEdge? existing,
        RelationshipTreeDirectedEdge incoming)
    {
        if (existing is null)
        {
            return new RelationshipTreeDirectedEdge
            {
                SourceId = incoming.SourceId,
                TargetId = incoming.TargetId,
                RelationshipTypes = new List<string>(incoming.RelationshipTypes),
                Description = incoming.Description
            };
        }

        var mergedTypes = new List<string>(existing.RelationshipTypes);
        foreach (var type in incoming.RelationshipTypes)
        {
            if (mergedTypes.Any(existingType => string.Equals(existingType, type, StringComparison.Ordinal)))
            {
                continue;
            }

            mergedTypes.Add(type);
        }

        return new RelationshipTreeDirectedEdge
        {
            SourceId = existing.SourceId,
            TargetId = existing.TargetId,
            RelationshipTypes = mergedTypes,
            Description = string.IsNullOrWhiteSpace(incoming.Description)
                ? existing.Description
                : incoming.Description
        };
    }

    private string GetCharacterMapLabel(CharacterFeatureDto character)
    {
        var index = _liveCharacters.FindIndex(c => c.Id == character.Id);
        return index >= 0 ? $"Character #{index + 1}" : "Character";
    }

    private string BuildRelationshipTreeCharacterLabel(CharacterFeatureDto character)
    {
        if (character is null)
        {
            return "Character";
        }

        return string.IsNullOrWhiteSpace(character.Name)
            ? GetCharacterMapLabel(character)
            : character.Name;
    }

    private bool TryResolveRelationshipTreeTargetNode(
        CharacterRelationshipDto relationship,
        IReadOnlyDictionary<int, CharacterFeatureDto> characterById,
        IReadOnlySet<int> treeIds,
        IReadOnlySet<int> houseIds,
        IReadOnlyDictionary<int, string> assetLabels,
        IReadOnlySet<int> landIds,
        IReadOnlySet<int> waterIds,
        out RelationshipTreeNode node)
    {
        node = new RelationshipTreeNode();

        if (relationship is null || relationship.TargetFeatureId <= 0)
        {
            return false;
        }

        var targetId = relationship.TargetFeatureId;
        if (characterById.TryGetValue(targetId, out var character))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "Character",
                Label = BuildRelationshipTreeCharacterLabel(character),
                IsCharacter = true,
                Character = CloneDto(character)
            };
            return true;
        }

        if (treeIds.Contains(targetId))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "Tree",
                Label = $"Tree #{targetId}",
                IsCharacter = false
            };
            return true;
        }

        if (houseIds.Contains(targetId))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "House",
                Label = $"House #{targetId}",
                IsCharacter = false
            };
            return true;
        }

        if (assetLabels.TryGetValue(targetId, out var assetLabel))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "Asset",
                Label = $"{assetLabel} #{targetId}",
                IsCharacter = false
            };
            return true;
        }

        if (landIds.Contains(targetId))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "Land",
                Label = $"Land #{targetId}",
                IsCharacter = false
            };
            return true;
        }

        if (waterIds.Contains(targetId))
        {
            node = new RelationshipTreeNode
            {
                FeatureId = targetId,
                FeatureType = "Water",
                Label = $"Water #{targetId}",
                IsCharacter = false
            };
            return true;
        }

        var targetFeatureType = relationship.TargetFeatureType?.Trim() ?? string.Empty;
        if (string.Equals(targetFeatureType, "Title", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var displayType = string.IsNullOrWhiteSpace(targetFeatureType)
            ? "Feature"
            : targetFeatureType;
        node = new RelationshipTreeNode
        {
            FeatureId = targetId,
            FeatureType = displayType,
            Label = $"{displayType} #{targetId}",
            IsCharacter = false
        };
        return true;
    }

    // Force-directed layout: character nodes run a Verlet-like simulation with repulsion,
    // relationship springs, geographic proximity springs, and a centering pull.
    // Pinned nodes (those with stored positions) don't move but still exert forces on free nodes.
    // Non-character feature nodes are then placed near their related characters.
    private static List<RelationshipTreeNode> LayoutRelationshipTreeNodes(
        IReadOnlyList<RelationshipTreeNode> nodes,
        IReadOnlyList<RelationshipTreeDirectedEdge> edges,
        IReadOnlyDictionary<(int FeatureId, string FeatureType), MapPointDto> storedPositions,
        float mapWidth,
        float mapHeight)
    {
        if (nodes is null || nodes.Count == 0)
        {
            return new List<RelationshipTreeNode>();
        }

        var centerX = RelationshipTreeCanvasWidth * 0.5f;
        var centerY = RelationshipTreeCanvasHeight * 0.5f;
        const float margin = 84f;

        var characterNodes = nodes
            .Where(node => node.IsCharacter)
            .OrderBy(node => node.FeatureId)
            .ToList();
        var featureNodes = nodes
            .Where(node => !node.IsCharacter)
            .OrderBy(node => node.FeatureType, StringComparer.Ordinal)
            .ThenBy(node => node.FeatureId)
            .ToList();

        var newlyPositioned = new List<RelationshipTreeNode>();

        // ── Seed character positions ──────────────────────────────────────────
        // Pinned = has a stored position; unpinned = compute via simulation.
        var pinned = new bool[characterNodes.Count];
        var x = new float[characterNodes.Count];
        var y = new float[characterNodes.Count];

        for (var index = 0; index < characterNodes.Count; index += 1)
        {
            var node = characterNodes[index];
            var key = (node.FeatureId, node.FeatureType);
            if (storedPositions.TryGetValue(key, out var stored))
            {
                x[index] = stored.X;
                y[index] = stored.Y;
                pinned[index] = true;
            }
            else
            {
                // Seed from normalised map coordinates so geography informs initial placement.
                var seedX = margin + ((node.MapX / mapWidth) * (RelationshipTreeCanvasWidth - 2f * margin));
                var seedY = margin + ((node.MapY / mapHeight) * (RelationshipTreeCanvasHeight - 2f * margin));
                var jitterX = (RelationshipTreeNoise01((node.FeatureId * 41.3f) + 3f) - 0.5f) * 20f;
                var jitterY = (RelationshipTreeNoise01((node.FeatureId * 79.7f) + 11f) - 0.5f) * 20f;
                x[index] = ClampRelationshipTreeX(seedX + jitterX);
                y[index] = ClampRelationshipTreeY(seedY + jitterY);
                pinned[index] = false;
                newlyPositioned.Add(node);
            }
        }

        if (characterNodes.Count == 1 && !pinned[0])
        {
            characterNodes[0].X = centerX;
            characterNodes[0].Y = centerY;
        }
        else if (characterNodes.Count > 1)
        {
            // ── Build relationship springs ─────────────────────────────────────
            var indexById = characterNodes
                .Select((node, i) => (node.FeatureId, Index: i))
                .ToDictionary(entry => entry.FeatureId, entry => entry.Index);
            var characterIds = indexById.Keys.ToHashSet();
            var neighborsById = new Dictionary<int, HashSet<int>>();
            foreach (var node in characterNodes)
            {
                neighborsById[node.FeatureId] = new HashSet<int>();
            }

            var pairWeights = new Dictionary<(int NodeA, int NodeB), float>();
            if (edges is not null)
            {
                foreach (var edge in edges)
                {
                    if (!characterIds.Contains(edge.SourceId)
                        || !characterIds.Contains(edge.TargetId)
                        || edge.SourceId == edge.TargetId)
                    {
                        continue;
                    }

                    var nodeA = Math.Min(edge.SourceId, edge.TargetId);
                    var nodeB = Math.Max(edge.SourceId, edge.TargetId);
                    var key = (nodeA, nodeB);
                    pairWeights[key] = pairWeights.TryGetValue(key, out var existing) ? existing + 1f : 1f;
                    neighborsById[edge.SourceId].Add(edge.TargetId);
                    neighborsById[edge.TargetId].Add(edge.SourceId);
                }
            }

            var relationshipSprings = new List<(int IndexA, int IndexB, float Weight, float SharedRatio)>();
            foreach (var pair in pairWeights)
            {
                if (!indexById.TryGetValue(pair.Key.NodeA, out var indexA)
                    || !indexById.TryGetValue(pair.Key.NodeB, out var indexB))
                {
                    continue;
                }

                var na = neighborsById[pair.Key.NodeA];
                var nb = neighborsById[pair.Key.NodeB];
                var sharedCount = na.Count < nb.Count
                    ? na.Count(c => nb.Contains(c))
                    : nb.Count(c => na.Contains(c));
                var possibleShared = Math.Max(1, Math.Min(na.Count, nb.Count));
                relationshipSprings.Add((indexA, indexB, pair.Value, sharedCount / (float)possibleShared));
            }

            // ── Build geographic proximity springs (no relationship required) ─
            // Two characters that are close on the map get a gentle long-range spring.
            var maxMapDist = MathF.Sqrt((mapWidth * mapWidth) + (mapHeight * mapHeight));
            var proximitySprings = new List<(int IndexA, int IndexB, float Strength, float RestLength)>();
            const float proximityThreshold = 0.28f; // fraction of max map distance
            const float proximityBaseLength = 260f;  // desired tree distance when very close on map
            const float proximityMaxLength = 400f;   // desired tree distance when at threshold
            for (var i = 0; i < characterNodes.Count; i += 1)
            {
                var nodeA = characterNodes[i];
                for (var j = i + 1; j < characterNodes.Count; j += 1)
                {
                    var nodeB = characterNodes[j];
                    var dmx = nodeA.MapX - nodeB.MapX;
                    var dmy = nodeA.MapY - nodeB.MapY;
                    var mapDist = MathF.Sqrt((dmx * dmx) + (dmy * dmy));
                    var normalised = maxMapDist > 0f ? mapDist / maxMapDist : 0f;
                    if (normalised > proximityThreshold)
                    {
                        continue;
                    }

                    // Skip if already connected by a relationship spring (that spring handles closeness).
                    var pairKeyA = Math.Min(nodeA.FeatureId, nodeB.FeatureId);
                    var pairKeyB = Math.Max(nodeA.FeatureId, nodeB.FeatureId);
                    if (pairWeights.ContainsKey((pairKeyA, pairKeyB)))
                    {
                        continue;
                    }

                    var factor = normalised / proximityThreshold; // 0 = very close, 1 = at threshold
                    var strength = 0.008f * (1f - factor) * (1f - factor);
                    var restLength = proximityBaseLength + (factor * (proximityMaxLength - proximityBaseLength));
                    proximitySprings.Add((i, j, strength, restLength));
                }
            }

            // ── Simulate ──────────────────────────────────────────────────────
            var velocityX = new float[characterNodes.Count];
            var velocityY = new float[characterNodes.Count];
            var forceX = new float[characterNodes.Count];
            var forceY = new float[characterNodes.Count];

            var iterations = Math.Clamp(150 + (characterNodes.Count * 5), 180, 380);
            var repulsionStrength = 19000f + (characterNodes.Count * 160f);
            var baseEdgeLength = Math.Clamp(220f - (characterNodes.Count * 2.4f), 88f, 180f);
            const float springStrength = 0.055f;
            const float centeringStrength = 0.010f;
            const float damping = 0.84f;
            const float maxStep = 17f;

            for (var iteration = 0; iteration < iterations; iteration += 1)
            {
                Array.Fill(forceX, 0f);
                Array.Fill(forceY, 0f);

                // Repulsion (all pairs; pinned nodes still push free nodes).
                for (var i = 0; i < characterNodes.Count; i += 1)
                {
                    for (var j = i + 1; j < characterNodes.Count; j += 1)
                    {
                        var dx = x[j] - x[i];
                        var dy = y[j] - y[i];
                        var distSq = (dx * dx) + (dy * dy);
                        if (distSq < 0.1f)
                        {
                            dx = (RelationshipTreeNoise01((iteration * 193f) + i + (j * 17f)) - 0.5f) * 0.3f;
                            dy = (RelationshipTreeNoise01((iteration * 311f) + j + (i * 13f)) - 0.5f) * 0.3f;
                            distSq = (dx * dx) + (dy * dy);
                        }

                        distSq = MathF.Max(distSq, 0.1f);
                        var dist = MathF.Sqrt(distSq);
                        var ux = dx / dist;
                        var uy = dy / dist;
                        var force = repulsionStrength / distSq;
                        if (!pinned[i]) { forceX[i] -= ux * force; forceY[i] -= uy * force; }
                        if (!pinned[j]) { forceX[j] += ux * force; forceY[j] += uy * force; }
                    }
                }

                // Relationship springs.
                foreach (var spring in relationshipSprings)
                {
                    if (pinned[spring.IndexA] && pinned[spring.IndexB])
                    {
                        continue;
                    }

                    var dx = x[spring.IndexB] - x[spring.IndexA];
                    var dy = y[spring.IndexB] - y[spring.IndexA];
                    var distSq = (dx * dx) + (dy * dy);
                    if (distSq < 0.1f) { continue; }

                    var dist = MathF.Sqrt(distSq);
                    var desiredLength = baseEdgeLength * (1f - (spring.SharedRatio * 0.28f));
                    var connectionStrength = springStrength
                        * (1f + ((spring.Weight - 1f) * 0.35f) + (spring.SharedRatio * 1.35f));
                    var delta = dist - desiredLength;
                    var force = connectionStrength * delta;
                    var ux = dx / dist;
                    var uy = dy / dist;
                    if (!pinned[spring.IndexA]) { forceX[spring.IndexA] += ux * force; forceY[spring.IndexA] += uy * force; }
                    if (!pinned[spring.IndexB]) { forceX[spring.IndexB] -= ux * force; forceY[spring.IndexB] -= uy * force; }
                }

                // Geographic proximity springs.
                foreach (var spring in proximitySprings)
                {
                    if (pinned[spring.IndexA] && pinned[spring.IndexB])
                    {
                        continue;
                    }

                    var dx = x[spring.IndexB] - x[spring.IndexA];
                    var dy = y[spring.IndexB] - y[spring.IndexA];
                    var distSq = (dx * dx) + (dy * dy);
                    if (distSq < 0.1f) { continue; }

                    var dist = MathF.Sqrt(distSq);
                    var delta = dist - spring.RestLength;
                    if (delta <= 0f) { continue; } // only attract, never repel via proximity
                    var force = spring.Strength * delta;
                    var ux = dx / dist;
                    var uy = dy / dist;
                    if (!pinned[spring.IndexA]) { forceX[spring.IndexA] += ux * force; forceY[spring.IndexA] += uy * force; }
                    if (!pinned[spring.IndexB]) { forceX[spring.IndexB] -= ux * force; forceY[spring.IndexB] -= uy * force; }
                }

                // Centering (free nodes only).
                for (var index = 0; index < characterNodes.Count; index += 1)
                {
                    if (pinned[index]) { continue; }
                    forceX[index] += (centerX - x[index]) * centeringStrength;
                    forceY[index] += (centerY - y[index]) * centeringStrength;
                    velocityX[index] = (velocityX[index] + forceX[index]) * damping;
                    velocityY[index] = (velocityY[index] + forceY[index]) * damping;
                    x[index] = ClampRelationshipTreeX(x[index] + Math.Clamp(velocityX[index], -maxStep, maxStep));
                    y[index] = ClampRelationshipTreeY(y[index] + Math.Clamp(velocityY[index], -maxStep, maxStep));
                }
            }

            // Overlap separation pass (free nodes only).
            for (var pass = 0; pass < 4; pass += 1)
            {
                for (var i = 0; i < characterNodes.Count; i += 1)
                {
                    for (var j = i + 1; j < characterNodes.Count; j += 1)
                    {
                        if (pinned[i] && pinned[j]) { continue; }

                        var dx = x[j] - x[i];
                        var dy = y[j] - y[i];
                        var distSq = (dx * dx) + (dy * dy);
                        if (distSq < 0.1f) { continue; }

                        var dist = MathF.Sqrt(distSq);
                        const float minDist = 44f;
                        if (dist >= minDist) { continue; }

                        var push = (minDist - dist) * 0.5f;
                        var ux = dx / dist;
                        var uy = dy / dist;
                        if (!pinned[i]) { x[i] = ClampRelationshipTreeX(x[i] - ux * push); y[i] = ClampRelationshipTreeY(y[i] - uy * push); }
                        if (!pinned[j]) { x[j] = ClampRelationshipTreeX(x[j] + ux * push); y[j] = ClampRelationshipTreeY(y[j] + uy * push); }
                    }
                }
            }

            for (var index = 0; index < characterNodes.Count; index += 1)
            {
                var node = characterNodes[index];
                if (pinned[index])
                {
                    node.X = x[index];
                    node.Y = y[index];
                }
                else
                {
                    var jx = (RelationshipTreeNoise01((node.FeatureId * 31.7f) + 7f) - 0.5f) * 4f;
                    var jy = (RelationshipTreeNoise01((node.FeatureId * 63.1f) + 11f) - 0.5f) * 4f;
                    node.X = ClampRelationshipTreeX(x[index] + jx);
                    node.Y = ClampRelationshipTreeY(y[index] + jy);
                }
            }
        }

        // ── Layout non-character feature nodes ────────────────────────────────
        var characterPositions = new Dictionary<int, MapPointDto>();
        foreach (var cn in characterNodes)
        {
            characterPositions[cn.FeatureId] = new MapPointDto { X = cn.X, Y = cn.Y };
        }

        var featureIds = featureNodes.Select(n => n.FeatureId).ToHashSet();
        var charactersByFeature = new Dictionary<int, HashSet<int>>();
        if (edges is not null)
        {
            foreach (var edge in edges)
            {
                if (featureIds.Contains(edge.SourceId) && characterPositions.ContainsKey(edge.TargetId))
                {
                    if (!charactersByFeature.TryGetValue(edge.SourceId, out var rel)) { rel = new HashSet<int>(); charactersByFeature[edge.SourceId] = rel; }
                    rel.Add(edge.TargetId);
                }

                if (featureIds.Contains(edge.TargetId) && characterPositions.ContainsKey(edge.SourceId))
                {
                    if (!charactersByFeature.TryGetValue(edge.TargetId, out var rel)) { rel = new HashSet<int>(); charactersByFeature[edge.TargetId] = rel; }
                    rel.Add(edge.SourceId);
                }
            }
        }

        var outerRadius = MathF.Min(RelationshipTreeCanvasWidth, RelationshipTreeCanvasHeight) * 0.42f;
        var occupied = characterPositions.Values.Select(p => (p.X, p.Y, Radius: 18f)).ToList();

        foreach (var node in featureNodes)
        {
            var key = (node.FeatureId, node.FeatureType);
            if (storedPositions.TryGetValue(key, out var stored))
            {
                node.X = stored.X;
                node.Y = stored.Y;
                occupied.Add((node.X, node.Y, 13f));
                continue;
            }

            newlyPositioned.Add(node);
            float anchorX, anchorY, placementRadius;
            if (charactersByFeature.TryGetValue(node.FeatureId, out var relChars) && relChars.Count > 0)
            {
                var relPositions = relChars
                    .Where(id => characterPositions.ContainsKey(id))
                    .Select(id => characterPositions[id])
                    .ToList();
                if (relPositions.Count == 0) { anchorX = centerX; anchorY = centerY; placementRadius = 70f; }
                else
                {
                    anchorX = relPositions.Average(p => p.X);
                    anchorY = relPositions.Average(p => p.Y);
                    placementRadius = 40f + ((1f - MathF.Min(1f, relPositions.Count / 6f)) * 60f);
                }
            }
            else
            {
                var angle = RelationshipTreeNoise01((node.FeatureId * 0.93f) + 17f) * (2f * MathF.PI);
                var rf = 0.82f + (0.15f * RelationshipTreeNoise01((node.FeatureId * 1.31f) + 3f));
                anchorX = centerX + (outerRadius * rf * MathF.Cos(angle));
                anchorY = centerY + (outerRadius * rf * MathF.Sin(angle));
                placementRadius = 30f + (35f * RelationshipTreeNoise01((node.FeatureId * 2.71f) + 5f));
            }

            var placement = FindRelationshipTreeOpenSpot(anchorX, anchorY, placementRadius, node.FeatureId, 13f, occupied);
            node.X = placement.X;
            node.Y = placement.Y;
            occupied.Add((node.X, node.Y, 13f));
        }

        return newlyPositioned;
    }

    private static MapPointDto FindRelationshipTreeOpenSpot(
        float anchorX,
        float anchorY,
        float baseRadius,
        int seed,
        float radius,
        IReadOnlyList<(float X, float Y, float Radius)> occupiedNodes)
    {
        var startAngle = RelationshipTreeNoise01((seed * 0.87f) + 19.1f) * (2f * MathF.PI);
        for (var ring = 0; ring <= 8; ring += 1)
        {
            var ringRadius = ring == 0 ? 0f : baseRadius + ((ring - 1) * 22f);
            var samples = ring == 0 ? 1 : 12;
            for (var sample = 0; sample < samples; sample += 1)
            {
                var angle = startAngle + ((2f * MathF.PI * sample) / samples) + (ring * 0.41f);
                var x = ClampRelationshipTreeX(anchorX + (ringRadius * MathF.Cos(angle)));
                var y = ClampRelationshipTreeY(anchorY + (ringRadius * MathF.Sin(angle)));
                if (!IsRelationshipTreePositionOpen(x, y, radius, occupiedNodes))
                {
                    continue;
                }

                return new MapPointDto { X = x, Y = y };
            }
        }

        return new MapPointDto
        {
            X = ClampRelationshipTreeX(anchorX),
            Y = ClampRelationshipTreeY(anchorY)
        };
    }

    private static bool IsRelationshipTreePositionOpen(
        float x,
        float y,
        float radius,
        IReadOnlyList<(float X, float Y, float Radius)> occupiedNodes)
    {
        const float minGap = 12f;
        foreach (var occupied in occupiedNodes)
        {
            var dx = x - occupied.X;
            var dy = y - occupied.Y;
            var requiredDistance = radius + occupied.Radius + minGap;
            if ((dx * dx) + (dy * dy) < (requiredDistance * requiredDistance))
            {
                return false;
            }
        }

        return true;
    }

    private static float ClampRelationshipTreeX(float x)
    {
        return Math.Clamp(x, 84f, RelationshipTreeCanvasWidth - 84f);
    }

    private static float ClampRelationshipTreeY(float y)
    {
        return Math.Clamp(y, 72f, RelationshipTreeCanvasHeight - 72f);
    }

    // Same technique as HashNoise01 but with different magic constants for independence.
    private static float RelationshipTreeNoise01(float value)
    {
        var raw = MathF.Sin(value * 12.9898f) * 43758.5453f;
        return raw - MathF.Floor(raw);
    }

    // ── Character Tree — SVG Helpers (labels, markers, node styling) ──────────────

    private static MapPointDto GetRelationshipTreeLabelPosition(
        RelationshipTreeNode from,
        RelationshipTreeNode to,
        float distanceFactor,
        float perpendicularOffset)
    {
        var x = from.X + ((to.X - from.X) * distanceFactor);
        var y = from.Y + ((to.Y - from.Y) * distanceFactor);
        var dx = to.X - from.X;
        var dy = to.Y - from.Y;
        var length = MathF.Sqrt((dx * dx) + (dy * dy));
        if (length <= 0.001f)
        {
            return new MapPointDto { X = x, Y = y };
        }

        var normalX = -dy / length;
        var normalY = dx / length;
        return new MapPointDto
        {
            X = x + (normalX * perpendicularOffset),
            Y = y + (normalY * perpendicularOffset)
        };
    }

    private static string? GetRelationshipTreeMarkerStart(RelationshipTreeMergedEdge edge)
    {
        return edge.BToA is null ? null : "url(#relationship-tree-arrowhead)";
    }

    private static string? GetRelationshipTreeMarkerEnd(RelationshipTreeMergedEdge edge)
    {
        return edge.AToB is null ? null : "url(#relationship-tree-arrowhead)";
    }

    private static string GetRelationshipTreeEdgeLabel(RelationshipTreeDirectedEdge edge)
    {
        var types = edge.RelationshipTypes is null || edge.RelationshipTypes.Count == 0
            ? string.Empty
            : string.Join(", ", edge.RelationshipTypes.Where(value => !string.IsNullOrWhiteSpace(value)));
        return string.IsNullOrWhiteSpace(types) ? "Relationship" : types;
    }

    private string GetRelationshipTreeEdgeTooltip(RelationshipTreeMergedEdge edge)
    {
        var lines = new List<string>();
        if (!_relationshipTreeNodeLookup.TryGetValue(edge.NodeAId, out var nodeA)
            || !_relationshipTreeNodeLookup.TryGetValue(edge.NodeBId, out var nodeB))
        {
            return "Relationship";
        }

        if (edge.AToB is not null)
        {
            var detail = GetRelationshipTreeEdgeLabel(edge.AToB);
            var description = string.IsNullOrWhiteSpace(edge.AToB.Description)
                ? string.Empty
                : $" ({edge.AToB.Description.Trim()})";
            lines.Add($"{nodeA.Label} -> {nodeB.Label}: {detail}{description}");
        }

        if (edge.BToA is not null)
        {
            var detail = GetRelationshipTreeEdgeLabel(edge.BToA);
            var description = string.IsNullOrWhiteSpace(edge.BToA.Description)
                ? string.Empty
                : $" ({edge.BToA.Description.Trim()})";
            lines.Add($"{nodeB.Label} -> {nodeA.Label}: {detail}{description}");
        }

        return lines.Count == 0 ? "Relationship" : string.Join(Environment.NewLine, lines);
    }

    private static string GetRelationshipTreeNodeClass(RelationshipTreeNode node)
    {
        return node.IsCharacter
            ? "relationship-tree-node relationship-tree-node-character"
            : "relationship-tree-node relationship-tree-node-feature";
    }

    private static float GetRelationshipTreeNodeRadius(RelationshipTreeNode node)
    {
        return node.IsCharacter ? 18f : 13f;
    }

    private static string GetRelationshipTreeNodeShortLabel(RelationshipTreeNode node)
    {
        if (node is null || string.IsNullOrWhiteSpace(node.Label))
        {
            return "Feature";
        }

        var label = node.Label.Trim();
        const int maxLength = 24;
        if (label.Length <= maxLength)
        {
            return label;
        }

        return $"{label[..(maxLength - 3)]}...";
    }

    private static string GetRelationshipTreeNodeTooltip(RelationshipTreeNode node)
    {
        return $"{node.Label} [{node.FeatureType}]";
    }

    private async void SelectRelationshipTreeNode(RelationshipTreeNode node)
    {
        if (_relationshipTreeSuppressNodeClick)
        {
            _relationshipTreeSuppressNodeClick = false;
            return;
        }

        if (node is null || !node.IsCharacter || node.Character is null)
        {
            return;
        }

        var liveCharacter = _liveCharacters.FirstOrDefault(c => c.Id == node.Character.Id);
        if (liveCharacter is null)
        {
            return;
        }

        CloseRelationshipTree();
        ClearEditSelection(true);
        _areYouComingToTheTree = true;

        _editingPointFeature = new EditingPointFeature
        {
            Tree = null,
            House = null,
            Character = liveCharacter,
            IsStaged = liveCharacter.Id == 0
        };
        _editingPointOriginalPosition = GetPointFeaturePosition(_editingPointFeature);

        OpenCharacterEditor(liveCharacter, readOnly: false, resetRelationshipForm: true);
        _characterEditorActiveTab = CharacterEditorTab.Character;
        BeginUndoBatch(UndoBatchKind.Edit);

        _statusMessage = "Editing character from Character Tree. Press Done to return.";
        await OpenPointFeatureEditorAsync();
    }

    // ── User State, Navigation & Dispose ─────────────────────────────────────────

    private void OnUserChanged()
    {
        _ = InvokeAsync(async () =>
        {
            await LoadMapAsync();
            await DrawAsync();
            StateHasChanged();
        });
    }

    private async Task GoHome()
    {
        if (HasUnsavedChanges)
            await SaveEditsAsync();
        Navigation.NavigateTo("/");
    }

    private async ValueTask OnLocationChanging(LocationChangingContext context)
    {
        if (HasUnsavedChanges)
            await SaveEditsAsync();
    }

    public void Dispose()
    {
        UserState.Changed -= OnUserChanged;
        _locationChangingRegistration?.Dispose();
        _locationChangingRegistration = null;
        _autoSaveTimer?.Dispose();
        _autoSaveTimer = null;
        if (_undoShortcutRef is not null)
        {
            _ = JS.InvokeVoidAsync("inkAndRealmDemo.unregisterUndoShortcut", CanvasId);
            _ = JS.InvokeVoidAsync("inkAndRealmDemo.unobserveCanvasResize", CanvasId);
            _undoShortcutRef.Dispose();
            _undoShortcutRef = null;
        }
    }

    // ── Auto-Save, Snapshot & Diff ────────────────────────────────────────────────

    private void ClearStaged()
    {
        _stagedRelationships.Clear();
        _updatedRelationships.Clear();
        _deletedRelationships.Clear();
        _activePolygonPoints.Clear();
        ClearEditSelection(false);
        _hasLastPlacement = false;
        _isBrushing = false;
        _brushStrokeCount = 0;
        _isErasing = false;
        _eraseCount = 0;
        _hasBrushCursor = false;
        _relationshipStatusMessage = string.Empty;
        _isSelectingRelationshipTarget = false;
        _relationshipSourceCharacter = null;
        _selectedRelationshipTarget = null;
        CancelRelationshipEdit();
    }

    private void ClearUndoHistory()
    {
        _undoStack.Clear();
        _redoStack.Clear();
        _undoBatchKind = UndoBatchKind.None;
        _undoBatchPushed = false;
    }

    private LiveMapSnapshot CaptureLiveSnapshot() => new LiveMapSnapshot
    {
        Trees = CloneList(_liveTrees),
        Houses = CloneList(_liveHouses),
        Assets = CloneList(_liveAssets),
        Characters = CloneList(_liveCharacters),
        Titles = CloneList(_liveTitles),
        WaterPolygons = CloneList(_liveWaterPolygons),
        LandPolygons = CloneList(_liveLandPolygons),
        ElevationPolygons = CloneList(_liveElevationPolygons),
        ElevationDisplay = ElevationRules.Clone(_elevationDisplay),
        BackgroundColor = _backgroundColor,
        ShowGrid = _showGrid,
        MapStyle = _mapStyle,
        MapWidth = _mapWidth,
        MapHeight = _mapHeight
    };

    private MapEditsRequest ComputeDiff(LiveMapSnapshot saved)
    {
        // Trees
        var savedTreeMap = saved.Trees.Where(t => t.Id > 0).ToDictionary(t => t.Id);
        var liveTreeIds = _liveTrees.Where(t => t.Id > 0).Select(t => t.Id).ToHashSet();
        var addedTrees = _liveTrees.Where(t => t.Id == 0).ToList();
        var updatedTrees = _liveTrees
            .Where(t => t.Id > 0 && savedTreeMap.TryGetValue(t.Id, out var s) && !AreEqualByJson(t, s))
            .ToList();
        var deletedTreeIds = saved.Trees
            .Where(t => t.Id > 0 && !liveTreeIds.Contains(t.Id))
            .Select(t => t.Id).ToList();

        // Houses
        var savedHouseMap = saved.Houses.Where(h => h.Id > 0).ToDictionary(h => h.Id);
        var liveHouseIds = _liveHouses.Where(h => h.Id > 0).Select(h => h.Id).ToHashSet();
        var addedHouses = _liveHouses.Where(h => h.Id == 0).ToList();
        var updatedHouses = _liveHouses
            .Where(h => h.Id > 0 && savedHouseMap.TryGetValue(h.Id, out var s) && !AreEqualByJson(h, s))
            .ToList();
        var deletedHouseIds = saved.Houses
            .Where(h => h.Id > 0 && !liveHouseIds.Contains(h.Id))
            .Select(h => h.Id).ToList();

        // Generic assets
        var savedAssetMap = saved.Assets.Where(a => a.Id > 0).ToDictionary(a => a.Id);
        var liveAssetIds = _liveAssets.Where(a => a.Id > 0).Select(a => a.Id).ToHashSet();
        var addedAssets = _liveAssets.Where(a => a.Id == 0).ToList();
        var updatedAssets = _liveAssets
            .Where(a => a.Id > 0 && savedAssetMap.TryGetValue(a.Id, out var s) && !AreEqualByJson(a, s))
            .ToList();
        var deletedAssetIds = saved.Assets
            .Where(a => a.Id > 0 && !liveAssetIds.Contains(a.Id))
            .Select(a => a.Id).ToList();

        // Titles
        var savedTitleMap = saved.Titles.Where(t => t.Id > 0).ToDictionary(t => t.Id);
        var liveTitleIds = _liveTitles.Where(t => t.Id > 0).Select(t => t.Id).ToHashSet();
        var addedTitles = _liveTitles.Where(t => t.Id == 0).ToList();
        var updatedTitles = _liveTitles
            .Where(t => t.Id > 0 && savedTitleMap.TryGetValue(t.Id, out var s) && !AreEqualByJson(t, s))
            .ToList();
        var deletedTitleIds = saved.Titles
            .Where(t => t.Id > 0 && !liveTitleIds.Contains(t.Id))
            .Select(t => t.Id).ToList();

        // Water polygons
        var savedWaterMap = saved.WaterPolygons.Where(p => p.Id > 0).ToDictionary(p => p.Id);
        var liveWaterIds = _liveWaterPolygons.Where(p => p.Id > 0).Select(p => p.Id).ToHashSet();
        var addedWater = _liveWaterPolygons.Where(p => p.Id == 0).ToList();
        var updatedWater = _liveWaterPolygons
            .Where(p => p.Id > 0 && savedWaterMap.TryGetValue(p.Id, out var s) && !AreEqualByJson(p, s))
            .ToList();
        var deletedWaterIds = saved.WaterPolygons
            .Where(p => p.Id > 0 && !liveWaterIds.Contains(p.Id))
            .Select(p => p.Id).ToList();

        // Land polygons
        var savedLandMap = saved.LandPolygons.Where(p => p.Id > 0).ToDictionary(p => p.Id);
        var liveLandIds = _liveLandPolygons.Where(p => p.Id > 0).Select(p => p.Id).ToHashSet();
        var addedLand = _liveLandPolygons.Where(p => p.Id == 0).ToList();
        var updatedLand = _liveLandPolygons
            .Where(p => p.Id > 0 && savedLandMap.TryGetValue(p.Id, out var s) && !AreEqualByJson(p, s))
            .ToList();
        var deletedLandIds = saved.LandPolygons
            .Where(p => p.Id > 0 && !liveLandIds.Contains(p.Id))
            .Select(p => p.Id).ToList();

        // Elevation regions
        var savedElevationMap = saved.ElevationPolygons.Where(p => p.Id > 0).ToDictionary(p => p.Id);
        var liveElevationIds = _liveElevationPolygons.Where(p => p.Id > 0).Select(p => p.Id).ToHashSet();
        var addedElevation = _liveElevationPolygons.Where(p => p.Id == 0).ToList();
        var updatedElevation = _liveElevationPolygons
            .Where(p => p.Id > 0 && savedElevationMap.TryGetValue(p.Id, out var s) && !AreEqualByJson(p, s))
            .ToList();
        var deletedElevationIds = saved.ElevationPolygons
            .Where(p => p.Id > 0 && !liveElevationIds.Contains(p.Id))
            .Select(p => p.Id).ToList();

        // Characters + relationships
        var savedCharMap = saved.Characters.Where(c => c.Id > 0).ToDictionary(c => c.Id);
        var liveCharIds = _liveCharacters.Where(c => c.Id > 0).Select(c => c.Id).ToHashSet();
        var addedCharacters = _liveCharacters.Where(c => c.Id == 0).ToList();
        var updatedCharacters = new List<CharacterFeatureDto>();
        var addedRelationships = new List<AddCharacterRelationshipDto>();
        var updatedRelationships = new List<UpdateCharacterRelationshipDto>();
        var deletedRelationshipIds = new List<int>();

        foreach (var liveChar in _liveCharacters.Where(c => c.Id > 0))
        {
            if (!savedCharMap.TryGetValue(liveChar.Id, out var savedChar))
                continue;

            // Compare character fields only (relationships handled separately below)
            var liveJson = JsonSerializer.Serialize(new
            {
                liveChar.Id, liveChar.X, liveChar.Y, liveChar.CharacterType, liveChar.AssetVersion,
                liveChar.Name, liveChar.Background, liveChar.Occupation,
                liveChar.Personality, liveChar.LayerIndex
            });
            var savedJson = JsonSerializer.Serialize(new
            {
                savedChar.Id, savedChar.X, savedChar.Y, savedChar.CharacterType, savedChar.AssetVersion,
                savedChar.Name, savedChar.Background, savedChar.Occupation,
                savedChar.Personality, savedChar.LayerIndex
            });
            if (liveJson != savedJson)
                updatedCharacters.Add(liveChar);

            // Relationship diff
            var savedRelMap = savedChar.Relationships.Where(r => r.Id > 0).ToDictionary(r => r.Id);
            var liveRelIds = liveChar.Relationships.Where(r => r.Id > 0).Select(r => r.Id).ToHashSet();

            foreach (var liveRel in liveChar.Relationships.Where(r => r.Id == 0))
            {
                addedRelationships.Add(new AddCharacterRelationshipDto
                {
                    SourceCharacterId = liveChar.Id,
                    TargetFeatureId = liveRel.TargetFeatureId,
                    RelationshipTypes = new List<string>(liveRel.RelationshipTypes),
                    Description = liveRel.Description
                });
            }

            foreach (var liveRel in liveChar.Relationships.Where(r => r.Id > 0))
            {
                if (savedRelMap.TryGetValue(liveRel.Id, out var savedRel) && !AreEqualByJson(liveRel, savedRel))
                {
                    updatedRelationships.Add(new UpdateCharacterRelationshipDto
                    {
                        Id = liveRel.Id,
                        SourceCharacterId = liveChar.Id,
                        TargetFeatureId = liveRel.TargetFeatureId,
                        RelationshipTypes = new List<string>(liveRel.RelationshipTypes),
                        Description = liveRel.Description
                    });
                }
            }

            foreach (var savedRel in savedChar.Relationships.Where(r => r.Id > 0))
            {
                if (!liveRelIds.Contains(savedRel.Id))
                    deletedRelationshipIds.Add(savedRel.Id);
            }
        }

        var deletedCharacterIds = saved.Characters
            .Where(c => c.Id > 0 && !liveCharIds.Contains(c.Id))
            .Select(c => c.Id).ToList();

        return new MapEditsRequest
        {
            UserId = UserState.CurrentUser?.UserId,
            SessionToken = UserState.CurrentUser?.SessionToken,
            MapId = MapId,
            BackgroundColor = _backgroundColor != saved.BackgroundColor ? _backgroundColor : null,
            ShowGrid = _showGrid != saved.ShowGrid ? _showGrid : null,
            MapStyle = _mapStyle != saved.MapStyle ? _mapStyle : null,
            Width = _mapWidth != saved.MapWidth ? _mapWidth : null,
            Height = _mapHeight != saved.MapHeight ? _mapHeight : null,
            AreaLayers = _areaLayers.OrderBy(l => l.LayerIndex).Select(l => new AreaLayerDto
            {
                LayerKey = l.LayerKey,
                LayerIndex = l.LayerIndex,
                FeatureType = l.FeatureType
            }).ToList(),
            AddedTrees = addedTrees,
            UpdatedTrees = updatedTrees,
            DeletedTreeIds = deletedTreeIds,
            AddedHouses = addedHouses,
            UpdatedHouses = updatedHouses,
            DeletedHouseIds = deletedHouseIds,
            AddedAssets = addedAssets,
            UpdatedAssets = updatedAssets,
            DeletedAssetIds = deletedAssetIds,
            AddedCharacters = addedCharacters,
            UpdatedCharacters = updatedCharacters,
            DeletedCharacterIds = deletedCharacterIds,
            AddedTitles = addedTitles,
            UpdatedTitles = updatedTitles,
            DeletedTitleIds = deletedTitleIds,
            AddedRelationships = addedRelationships,
            UpdatedRelationships = updatedRelationships,
            DeletedRelationshipIds = deletedRelationshipIds,
            AddedWaterPolygons = addedWater,
            UpdatedWaterPolygons = updatedWater,
            DeletedWaterPolygonIds = deletedWaterIds,
            AddedLandPolygons = addedLand,
            UpdatedLandPolygons = updatedLand,
            DeletedLandPolygonIds = deletedLandIds,
            AddedElevationPolygons = addedElevation,
            UpdatedElevationPolygons = updatedElevation,
            DeletedElevationPolygonIds = deletedElevationIds,
            ElevationDisplay = AreEqualByJson(_elevationDisplay, saved.ElevationDisplay) ? null : ElevationRules.Clone(_elevationDisplay)
        };
    }

    private static bool DiffHasChanges(MapEditsRequest diff) =>
        diff.AddedTrees.Count > 0 || diff.UpdatedTrees.Count > 0 || diff.DeletedTreeIds.Count > 0
        || diff.AddedHouses.Count > 0 || diff.UpdatedHouses.Count > 0 || diff.DeletedHouseIds.Count > 0
        || diff.AddedAssets.Count > 0 || diff.UpdatedAssets.Count > 0 || diff.DeletedAssetIds.Count > 0
        || diff.AddedCharacters.Count > 0 || diff.UpdatedCharacters.Count > 0 || diff.DeletedCharacterIds.Count > 0
        || diff.AddedTitles.Count > 0 || diff.UpdatedTitles.Count > 0 || diff.DeletedTitleIds.Count > 0
        || diff.AddedRelationships.Count > 0 || diff.UpdatedRelationships.Count > 0 || diff.DeletedRelationshipIds.Count > 0
        || diff.AddedWaterPolygons.Count > 0 || diff.UpdatedWaterPolygons.Count > 0 || diff.DeletedWaterPolygonIds.Count > 0
        || diff.AddedLandPolygons.Count > 0 || diff.UpdatedLandPolygons.Count > 0 || diff.DeletedLandPolygonIds.Count > 0
        || diff.AddedElevationPolygons.Count > 0 || diff.UpdatedElevationPolygons.Count > 0 || diff.DeletedElevationPolygonIds.Count > 0
        || diff.ElevationDisplay is not null
        || diff.BackgroundColor is not null || diff.ShowGrid.HasValue || diff.MapStyle is not null
        || diff.Width.HasValue || diff.Height.HasValue;

    // Full serialization catches nested changes (e.g. relationship list mutations) without
    // per-field comparison code. Acceptable cost since saves are infrequent.
    private static bool AreEqualByJson<T>(T a, T b) =>
        JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);

    private bool IsBlockingActionActive =>
        _isBrushing || _isErasing || _isDraggingEditPolygon || _isDraggingEditPoint ||
        _isDraggingEditPointFeature || _isDraggingTitleFeature || _isCharacterEditorOpen ||
        _isRelationshipTreeOpen || _isSaving || _isPointFeatureEditorOpen || _isRepositioning;

    // Called after any operation that may have unblocked auto-save. Flushes any pending save.
    private void TryReturnToIdle()
    {
        if (IsBlockingActionActive) return;
        if (_autoSavePending)
        {
            _autoSavePending = false;
            _ = AutoSaveFiredAsync();
        }
    }

    private async Task AutoSaveFiredAsync()
    {
        if (!HasUnsavedChanges || !IsLoggedIn || !_hasMap)
        {
            // Reconcile the cheap dirty flag with the real diff (e.g. a change that was undone).
            if (_dirtyHint && _lastSavedSnapshot is not null && !HasUnsavedChanges)
            {
                _dirtyHint = false;
                StateHasChanged();
            }
            return;
        }
        await SaveEditsAsync();
        StateHasChanged();
    }

    // ── Undo / Redo ───────────────────────────────────────────────────────────────

    // The first PushUndoState inside a batch records a snapshot; subsequent pushes
    // are no-ops. EndUndoBatch(false) pops the snapshot if the op produced no changes.
    private void BeginUndoBatch(UndoBatchKind kind)
    {
        _undoBatchKind = kind;
        _undoBatchPushed = false;
    }

    private void EndUndoBatch(bool keepChanges)
    {
        if (_undoBatchKind == UndoBatchKind.None)
        {
            return;
        }

        if (!keepChanges && _undoBatchPushed && _undoStack.Count > 0)
        {
            _undoStack.RemoveAt(_undoStack.Count - 1);
        }

        _undoBatchKind = UndoBatchKind.None;
        _undoBatchPushed = false;
    }

    // before: a state captured earlier with CaptureUndoState (for changes that are checked after
    // they are made, such as elevation edits); null captures the current state.
    private void PushUndoState(UndoState? before = null)
    {
        // Every undoable change is also an unsaved change (drives the header's save indicator).
        _dirtyHint = true;

        if (_isUndoing)
        {
            return;
        }

        if (_undoBatchKind != UndoBatchKind.None && _undoBatchPushed)
        {
            return;
        }

        // Any new user action invalidates the redo history.
        if (!_isRedoing && _redoStack.Count > 0)
        {
            _redoStack.Clear();
        }

        _undoStack.Add(before ?? CaptureUndoState());

        if (_undoBatchKind != UndoBatchKind.None)
        {
            _undoBatchPushed = true;
        }
    }

    private UndoState CaptureUndoState()
    {
        return new UndoState
        {
            Trees = CloneList(_liveTrees),
            Houses = CloneList(_liveHouses),
            Assets = CloneList(_liveAssets),
            Titles = CloneList(_liveTitles),
            WaterPolygons = CloneList(_liveWaterPolygons),
            LandPolygons = CloneList(_liveLandPolygons),
            ElevationPolygons = CloneList(_liveElevationPolygons),
            AreaLayers = CloneList(_areaLayers),
            ActiveAreaLayerKey = _activeAreaLayer?.LayerKey,
            ActiveAreaLayerIndex = _activeAreaLayer?.LayerIndex,
            LastX = _lastX,
            LastY = _lastY,
            HasLastPlacement = _hasLastPlacement
        };
    }

    private void ApplyUndoState(UndoState state)
    {
        ReplaceListContents(_liveTrees, state.Trees);
        ReplaceListContents(_liveHouses, state.Houses);
        ReplaceListContents(_liveAssets, state.Assets);
        ReplaceListContents(_liveTitles, state.Titles);
        ReplaceListContents(_liveWaterPolygons, state.WaterPolygons);
        ReplaceListContents(_liveLandPolygons, state.LandPolygons);
        ReplaceListContents(_liveElevationPolygons, state.ElevationPolygons);
        ReplaceListContents(_areaLayers, state.AreaLayers);

        _activeAreaLayer = null;
        if (!string.IsNullOrWhiteSpace(state.ActiveAreaLayerKey))
        {
            _activeAreaLayer = _areaLayers.FirstOrDefault(layer => layer.LayerKey == state.ActiveAreaLayerKey);
        }

        if (_activeAreaLayer is null && state.ActiveAreaLayerIndex is not null)
        {
            _activeAreaLayer = _areaLayers.FirstOrDefault(layer => layer.LayerIndex == state.ActiveAreaLayerIndex.Value);
        }

        if (_activeAreaLayer is null && _areaLayers.Count > 0)
        {
            _activeAreaLayer = _areaLayers.OrderBy(layer => layer.LayerIndex).First();
        }

        _lastX = state.LastX;
        _lastY = state.LastY;
        _hasLastPlacement = state.HasLastPlacement;

        _activePolygonPoints.Clear();
        _isBrushing = false;
        _brushStrokeCount = 0;
        _isErasing = false;
        _eraseCount = 0;
        _hasBrushCursor = false;
    }

    // ── Utility: Clone & Collection Helpers ───────────────────────────────────────

    private static List<T> CloneList<T>(IEnumerable<T> source)
    {
        return CloneDto(source.ToList());
    }

    private static Dictionary<int, T> CloneDictionary<T>(Dictionary<int, T> source)
    {
        return source.ToDictionary(entry => entry.Key, entry => CloneDto(entry.Value));
    }

    private static void ReplaceListContents<T>(List<T> target, List<T> source)
    {
        target.Clear();
        target.AddRange(source);
    }

    private static void ReplaceDictionaryContents<T>(Dictionary<int, T> target, Dictionary<int, T> source)
    {
        target.Clear();
        foreach (var entry in source)
        {
            target[entry.Key] = entry.Value;
        }
    }

    private static void ReplaceSetContents<T>(HashSet<T> target, HashSet<T> source)
    {
        target.Clear();
        foreach (var value in source)
        {
            target.Add(value);
        }
    }

    // ── Canvas & Coordinate Helpers ───────────────────────────────────────────────

    private async Task UpdateCanvasClientSizeAsync()
    {
        var size = await JS.InvokeAsync<CanvasClientSize?>("inkAndRealmDemo.syncCanvasSize", CanvasId);
        if (size is null || size.Width <= 0 || size.Height <= 0)
        {
            _canvasClientWidth = DefaultCanvasWidth;
            _canvasClientHeight = DefaultCanvasHeight;
            return;
        }

        _canvasClientWidth = size.Width;
        _canvasClientHeight = size.Height;
    }

    private string GetStyleForPlacement(PlacementType placementType)
    {
        if (_selectedStyleByPlacement.TryGetValue(placementType, out var style)
            && !string.IsNullOrWhiteSpace(style))
        {
            return style;
        }

        var fallbackStyle = FeatureStyleDefinitions
            .FirstOrDefault(definition => definition.PlacementType == placementType)?
            .Styles
            .FirstOrDefault();

        return fallbackStyle ?? string.Empty;
    }

    private string GetStyleImageUrl(PlacementType placementType, string style)
    {
        var typeId = GetAssetTypeId(placementType);
        var registryUrl = typeId is null ? null : AssetCatalog.GetPreviewUrl(typeId, style);
        if (!string.IsNullOrWhiteSpace(registryUrl))
        {
            return registryUrl;
        }

        if (StylePreviewImagesByPlacement.TryGetValue(placementType, out var stylePreviewMap)
            && stylePreviewMap.TryGetValue(style, out var imageUrl)
            && !string.IsNullOrWhiteSpace(imageUrl))
        {
            return imageUrl;
        }

        var placementImage = PlacementDefinitions
            .FirstOrDefault(definition => definition.PlacementType == placementType)?
            .ImageUrl;

        return placementImage ?? "/assets/vendor/minifolks-villagers/outline/MiniVillagerMan.png";
    }

    private float GetPointSizeForPlacement(PlacementType placementType)
    {
        if (!IsPointPlacement(placementType))
        {
            return 1f;
        }

        return _pointSizeByPlacement.TryGetValue(placementType, out var size)
            ? size
            : 1f;
    }

    private void SetPointSizeForPlacement(PlacementType placementType, float value)
    {
        if (!IsPointPlacement(placementType))
        {
            return;
        }

        _pointSizeByPlacement[placementType] = NormalizePointSize(value);
    }

    private static bool IsPointPlacement(PlacementType placementType)
    {
        return placementType == PlacementType.Tree
            || placementType == PlacementType.House
            || placementType == PlacementType.Character
            || placementType == PlacementType.Asset;
    }

    private static bool IsTitlePlacement(PlacementType placementType)
    {
        return placementType == PlacementType.Title;
    }

    private static bool CanDragTitle(TitleFeatureDto title)
    {
        return !title.TargetFeatureId.HasValue
            && (title.Points is null || title.Points.Count < 3);
    }

    private bool IsEditingTitlePolygon()
    {
        return _editingTitleFeature is not null
            && _editingPolygon is not null
            && string.Equals(_editingPolygon.FeatureType, "Title", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsLandFeatureType(string? featureType)
    {
        return string.Equals(featureType, "Land", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsWaterFeatureType(string? featureType)
    {
        return string.Equals(featureType, "Water", StringComparison.OrdinalIgnoreCase);
    }

    private string GetAreaPlacementFeatureType()
    {
        return _placementType == PlacementType.Land ? "Land" : "Water";
    }

    private static float NormalizePointSize(float size)
    {
        return float.IsFinite(size) && size > 0f ? size : 1f;
    }

    private static string NormalizeTitleName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return "Untitled";
        }

        var trimmed = name.Trim();
        return trimmed.Length <= TitleNameMaxLength ? trimmed : trimmed[..TitleNameMaxLength];
    }

    private static float NormalizeTitleSize(float size)
    {
        if (!float.IsFinite(size))
        {
            return 1f;
        }

        if (size < TitleSizeMin)
        {
            return TitleSizeMin;
        }

        if (size > TitleSizeMax)
        {
            return TitleSizeMax;
        }

        return size;
    }

    private float GetCanvasScaleX()
    {
        return _canvasClientWidth > 0 ? (CanvasWidth / _canvasClientWidth) : 1f;
    }

    private float GetCanvasScaleY()
    {
        return _canvasClientHeight > 0 ? (CanvasHeight / _canvasClientHeight) : 1f;
    }

    // ── Edit / Selection State ────────────────────────────────────────────────────

    // keepChanges=false physically reverts polygon vertices / feature position to their
    // pre-edit originals. keepChanges=true leaves mutations in place (right-click confirm).
    private void ClearEditSelection(bool keepChanges)
    {
        // Elevation region edits are checked against the rules (and objects left on a cliff
        // removed) as each one is made, so they are always kept; undo takes them back.
        if (_editingPolygon is not null && ElevationRules.IsElevation(_editingPolygon))
        {
            keepChanges = true;
        }
        _elevationDragStartPoints = null;
        _elevationDragStartAngles = null;
        _elevationDragDescendants = null;

        if (!keepChanges && _editingPolygon is not null && _editingOriginalPoints is not null)
        {
            var restoredPoints = _editingOriginalPoints
                .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                .ToList();
            if (IsEditingTitlePolygon() && _editingTitleFeature is not null)
            {
                _editingTitleFeature.Title.Points = restoredPoints;
                _editingPolygon.Points = _editingTitleFeature.Title.Points;
            }
            else
            {
                _editingPolygon.Points = restoredPoints;
            }
        }

        if (!keepChanges && _editingPointFeature is not null && _editingPointOriginalPosition is not null)
        {
            if (_editingPointFeature.Character is null)
            {
                UpdatePointFeaturePosition(_editingPointFeature, _editingPointOriginalPosition.X, _editingPointOriginalPosition.Y);
            }
        }

        if (!keepChanges && _editingTitleFeature is not null && _editingTitleOriginalPosition is not null)
        {
            _editingTitleFeature.Title.X = _editingTitleOriginalPosition.X;
            _editingTitleFeature.Title.Y = _editingTitleOriginalPosition.Y;
        }

        if (!_isUndoing && _undoBatchKind == UndoBatchKind.Edit)
        {
            EndUndoBatch(keepChanges && _undoBatchPushed);
        }

        _editingPolygon = null;
        _editingOriginalPoints = null;
        _editingPointIndex = -1;
        _editingEdgeIndex = -1;
        _isDraggingEditPoint = false;
        _isDraggingEditPolygon = false;
        _editingPolygonDragOrigin = null;
        _editingPolygonDragOriginPoints = null;
        _editingPointFeature = null;
        _editingPointOriginalPosition = null;
        _isDraggingEditPointFeature = false;
        _isPointFeatureEditorOpen = false;
        _isRepositioning = false;
        _repositionOriginalPosition = null;
        _areYouComingToTheTree = false;
        CloseCharacterEditor();
        _editingTitleFeature = null;
        _editingTitleOriginalPosition = null;
        _isDraggingTitleFeature = false;
    }

    private void OpenCharacterEditor(CharacterFeatureDto character, bool readOnly, bool resetRelationshipForm)
    {
        CancelRelationshipEdit();
        _editingCharacter = character;
        _isCharacterEditorOpen = true;
        _isCharacterEditorReadOnly = readOnly;
        if (resetRelationshipForm)
        {
            ResetRelationshipForm();
        }
    }

    private void CloseCharacterEditor()
    {
        CancelRelationshipEdit();
        _editingCharacter = null;
        _isCharacterEditorOpen = false;
        _isCharacterEditorReadOnly = false;
        if (!_isSelectingRelationshipTarget)
        {
            ResetRelationshipForm();
        }
        TryReturnToIdle();
    }

    // ── Point feature editor ─────────────────────────────────────────────────

    // Fraction of the canvas width covered by the overlay panel (matches the CSS 40%).
    private const float PointEditorPanelFraction = 0.4f;

    private void CenterViewOnPoint(float mapX, float mapY)
    {
        _viewX = mapX - CanvasWidth / (2f * _zoom);
        _viewY = mapY - CanvasHeight / (2f * _zoom);
        ClampView();
    }

    // When the panel is visible it covers the right 40% of the canvas.
    // Centre the feature in the remaining left 60% so it isn't hidden behind the panel.
    private const float EditFocusZoom = MapScale.FocusZoomPixelsPerMeter;
    private void CenterViewOnPointInEditor(float mapX, float mapY)
    {
        // Snap to a comfortable editing zoom level.
        _zoom = Math.Clamp(EditFocusZoom, MinZoom, MaxZoom);

        // The panel overlays the right 40 % of the canvas.
        // Visible strip: left 60 % ΓåÆ virtual pixels 0ΓÇô600.
        // We aim to place the feature at the centre of that strip (px 300),
        // with a 40 px margin from the panel edge (max allowed: px 560).
        const float visibleFraction = 1f - PointEditorPanelFraction; // 0.6
        const float edgeMarginVx    = 40f;
        var panelLeftVx    = CanvasWidth * visibleFraction;        // 600
        var targetVx       = panelLeftVx / 2f;                     // 300
        var maxAllowedVx   = panelLeftVx - edgeMarginVx;           // 560

        // First attempt: centre at edit zoom.
        _viewX = mapX - targetVx / _zoom;
        _viewY = mapY - CanvasHeight / (2f * _zoom);
        ClampView();

        // Check whether clamping pushed the feature behind the panel.
        // Virtual-pixel position of the feature: (mapX ΓêÆ _viewX) ├ù zoom.
        var featureVx = (mapX - _viewX) * _zoom;
        if (featureVx <= maxAllowedVx)
        {
            return; // Feature is comfortably in the visible strip — done.
        }

        // Feature is behind the panel (right-edge case).
        // Minimum zoom that keeps it in the visible strip when the view is at max pan:
        //   (mapX ΓêÆ maxViewX) ├ù zoom Γëñ maxAllowedVx
        //   (mapX ΓêÆ MapWidth + CanvasWidth/zoom) ├ù zoom Γëñ maxAllowedVx
        //   ΓåÆ zoom ΓëÑ (CanvasWidth ΓêÆ maxAllowedVx) / (MapWidth ΓêÆ mapX)
        var distFromEdge = MapWidth - mapX;
        if (distFromEdge <= 0.1f)
        {
            return; // Feature is at the very map boundary — nothing more we can do.
        }

        var neededZoom = (CanvasWidth - maxAllowedVx) / distFromEdge; // e.g. 440 / dist

        // Zoom IN only (never zoom out) and never exceed MaxZoom.
        _zoom = Math.Clamp(neededZoom, _zoom, MaxZoom);

        // Re-centre with the new zoom and clamp.
        _viewX = mapX - targetVx / _zoom;
        _viewY = mapY - CanvasHeight / (2f * _zoom);
        ClampView();
    }

    private async Task OpenPointFeatureEditorAsync()
    {
        if (_editingPointFeature is null)
        {
            return;
        }

        PushUndoState();
        _isPointFeatureEditorOpen = true;
        var pos = GetPointFeaturePosition(_editingPointFeature);
        if (pos is not null)
        {
            CenterViewOnPointInEditor(pos.X, pos.Y);
        }

        _statusMessage = "Editing feature. Use the panel on the right.";
        await DrawAsync();
    }

    private async Task DoneEditingPointFeatureAsync()
    {
        if (_editingPointFeature is not null)
        {
            TrackEditedPointFeature(_editingPointFeature);
        }

        var returnToTree = _areYouComingToTheTree;
        _areYouComingToTheTree = false;
        _isPointFeatureEditorOpen = false;
        ClearEditSelection(true);

        if (returnToTree)
        {
            _statusMessage = "Character updated.";
            await DrawAsync();
            await OpenRelationshipTreeAsync();
            return;
        }

        _statusMessage = "Feature updated.";
        // Opening the inspector snapshots undo state (which marks the map dirty); if nothing
        // actually changed, don't claim there are unsaved changes.
        if (_dirtyHint && !HasUnsavedChanges)
        {
            _dirtyHint = false;
        }
        TryReturnToIdle();
        await DrawAsync();
    }

    private async Task BeginRepositionAsync()
    {
        if (_editingPointFeature is null)
        {
            return;
        }

        _repositionOriginalPosition = GetPointFeaturePosition(_editingPointFeature);
        _isRepositioning = true;
        _isPointFeatureEditorOpen = false;
        _isCharacterEditorOpen = false;
        _statusMessage = "Click on the map to place the feature.";
        await DrawAsync();
    }

    private async Task CancelRepositionAsync()
    {
        if (_editingPointFeature is not null && _repositionOriginalPosition is not null)
        {
            UpdatePointFeaturePosition(_editingPointFeature, _repositionOriginalPosition.X, _repositionOriginalPosition.Y);
        }

        _isRepositioning = false;
        _repositionOriginalPosition = null;
        _isPointFeatureEditorOpen = true;
        if (_editingPointFeature?.Character is not null)
        {
            _isCharacterEditorOpen = true;
        }
        var pos = _editingPointFeature is not null ? GetPointFeaturePosition(_editingPointFeature) : null;
        if (pos is not null)
        {
            CenterViewOnPointInEditor(pos.X, pos.Y);
        }

        _statusMessage = "Reposition cancelled.";
        await DrawAsync();
    }

    private void MoveEditingPointFeatureToLayer(AreaLayerDto layer)
    {
        if (_editingPointFeature is null) return;
        if (_editingPointFeature.Tree is not null)
            _editingPointFeature.Tree.LayerIndex = layer.LayerIndex;
        else if (_editingPointFeature.House is not null)
            _editingPointFeature.House.LayerIndex = layer.LayerIndex;
        else if (_editingPointFeature.Asset is not null)
            _editingPointFeature.Asset.LayerIndex = layer.LayerIndex;
        else if (_editingPointFeature.Character is not null)
            _editingPointFeature.Character.LayerIndex = layer.LayerIndex;
        _statusMessage = $"Moved to {GetLayerLabel(layer)} (unsaved).";
    }

    private float EditingPointFeatureSize
    {
        get
        {
            if (_editingPointFeature?.Tree is not null) return _editingPointFeature.Tree.Size;
            if (_editingPointFeature?.House is not null) return _editingPointFeature.House.Size;
            if (_editingPointFeature?.Asset is not null) return _editingPointFeature.Asset.Size;
            return 1f;
        }
        set
        {
            var normalized = Math.Clamp(value, PointSizeMin, PointSizeMax);
            if (_editingPointFeature?.Tree is not null)
            {
                _editingPointFeature.Tree.Size = normalized;
                _ = InvokeAsync(DrawAsync);
            }
            else if (_editingPointFeature?.House is not null)
            {
                _editingPointFeature.House.Size = normalized;
                _ = InvokeAsync(DrawAsync);
            }
            else if (_editingPointFeature?.Asset is not null)
            {
                _editingPointFeature.Asset.Size = normalized;
                _ = InvokeAsync(DrawAsync);
            }
        }
    }

    private string EditingPointFeatureStyle
    {
        get
        {
            if (_editingPointFeature?.Tree is not null) return _editingPointFeature.Tree.TreeType ?? string.Empty;
            if (_editingPointFeature?.House is not null) return _editingPointFeature.House.HouseType ?? string.Empty;
            if (_editingPointFeature?.Asset is not null) return _editingPointFeature.Asset.Style ?? string.Empty;
            return string.Empty;
        }
    }

    private void SetEditingPointFeatureStyle(string style)
    {
        // A new style starts at that style's current version.
        if (_editingPointFeature?.Tree is not null)
        {
            _editingPointFeature.Tree.TreeType = style;
            _editingPointFeature.Tree.AssetVersion = GetLatestAssetVersion("tree", style);
            TrackEditedPointFeature(_editingPointFeature);
            _ = InvokeAsync(DrawAsync);
        }
        else if (_editingPointFeature?.House is not null)
        {
            _editingPointFeature.House.HouseType = style;
            _editingPointFeature.House.AssetVersion = GetLatestAssetVersion("house", style);
            TrackEditedPointFeature(_editingPointFeature);
            _ = InvokeAsync(DrawAsync);
        }
        else if (_editingPointFeature?.Asset is not null)
        {
            _editingPointFeature.Asset.Style = style;
            _editingPointFeature.Asset.AssetVersion = GetLatestAssetVersion(_editingPointFeature.Asset.AssetType, style);
            TrackEditedPointFeature(_editingPointFeature);
            _ = InvokeAsync(DrawAsync);
        }
    }

    private IReadOnlyList<string> EditingPointFeatureStyles
    {
        get
        {
            if (_editingPointFeature?.Tree is not null) return GetStylesForPlacement(PlacementType.Tree);
            if (_editingPointFeature?.House is not null) return GetStylesForPlacement(PlacementType.House);
            if (_editingPointFeature?.Asset is not null) return AssetCatalog.GetStyleIds(_editingPointFeature.Asset.AssetType);
            return Array.Empty<string>();
        }
    }

    private string GetEditingPointFeatureLabel()
    {
        if (_editingPointFeature?.Tree is not null) return "Tree";
        if (_editingPointFeature?.House is not null) return "House";
        if (_editingPointFeature?.Asset is not null) return AssetCatalog.GetType(_editingPointFeature.Asset.AssetType)?.DisplayName ?? "Asset";
        if (_editingPointFeature?.Character is not null) return "Character";
        return "Feature";
    }

    private PlacementType? GetEditingPointFeaturePlacementType()
    {
        if (_editingPointFeature?.Tree is not null) return PlacementType.Tree;
        if (_editingPointFeature?.House is not null) return PlacementType.House;
        if (_editingPointFeature?.Asset is not null) return PlacementType.Asset;
        return null;
    }

    // ── Relationship Management ───────────────────────────────────────────────────

    private void ResetRelationshipForm()
    {
        _relationshipTypesInput = string.Empty;
        _relationshipDescription = string.Empty;
        _relationshipCreateReciprocal = false;
        _relationshipReciprocalTypesInput = string.Empty;
        _relationshipReciprocalDescription = string.Empty;
        _relationshipStatusMessage = string.Empty;
        _relationshipSourceCharacter = null;
        _selectedRelationshipTarget = null;
        _isAddRelationshipOpen = false;
    }

    private void ToggleAddRelationshipForm()
    {
        _isAddRelationshipOpen = !_isAddRelationshipOpen;
        if (!_isAddRelationshipOpen)
        {
            ClearSelectedRelationshipTarget();
        }
    }

    private void BeginAddNewRelationship()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly || _editingCharacter.Id <= 0)
        {
            return;
        }

        BeginRelationshipTargetSelection();
    }

    private void ConfirmRelationshipDetail()
    {
        if (_relationshipSourceCharacter is null || _selectedRelationshipTarget is null)
        {
            return;
        }

        var request = BuildRelationshipRequest(_selectedRelationshipTarget.TargetId, _selectedRelationshipTarget.IsCharacter);
        if (request is null)
        {
            _relationshipStatusMessage = "Enter at least one relationship type.";
            return;
        }

        StageRelationship(request);
        _isRelationshipDetailModalOpen = false;
        _selectedRelationshipTarget = null;
        _relationshipTypesInput = string.Empty;
        _relationshipDescription = string.Empty;
        _relationshipCreateReciprocal = false;
        _relationshipReciprocalTypesInput = string.Empty;
        _relationshipReciprocalDescription = string.Empty;
        _relationshipStatusMessage = string.Empty;
        _statusMessage = "Relationship staged (unsaved).";

        RestoreRelationshipReturnState();
        OpenCharacterEditor(_relationshipSourceCharacter, _relationshipReturnReadOnly, resetRelationshipForm: false);
        _characterEditorActiveTab = CharacterEditorTab.Relationships;
    }

    private void CancelRelationshipDetail()
    {
        _isRelationshipDetailModalOpen = false;
        ClearSelectedRelationshipTarget();
        _statusMessage = "Relationship canceled.";

        RestoreRelationshipReturnState();
        if (_relationshipSourceCharacter is not null)
        {
            OpenCharacterEditor(_relationshipSourceCharacter, _relationshipReturnReadOnly, resetRelationshipForm: false);
            _characterEditorActiveTab = CharacterEditorTab.Relationships;
        }
    }

    private void TrackEditedCharacter(CharacterFeatureDto character, bool redraw)
    {
        // in-place mutation on _liveCharacters item; diff detects at save time
        _dirtyHint = true;
        if (redraw)
        {
            _ = InvokeAsync(DrawAsync);
        }
    }

    private bool IsCharacterEditorReadOnly => _isCharacterEditorReadOnly;

    private void OnCharacterDetailsChanged()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly)
        {
            return;
        }

        TrackEditedCharacter(_editingCharacter, redraw: false);
    }

    private void OnCharacterTypeChanged()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly)
        {
            return;
        }

        TrackEditedCharacter(_editingCharacter, redraw: true);
    }

    private void OnCharacterPositionChanged()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly)
        {
            return;
        }

        _editingCharacter.X = Math.Clamp(_editingCharacter.X, 0f, MapWidth);
        _editingCharacter.Y = Math.Clamp(_editingCharacter.Y, 0f, MapHeight);
        TrackEditedCharacter(_editingCharacter, redraw: true);
    }

    private string EditingCharacterType
    {
        get => _editingCharacter?.CharacterType ?? GetStylesForPlacement(PlacementType.Character).First();
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.CharacterType = value ?? GetStylesForPlacement(PlacementType.Character).First();
            OnCharacterTypeChanged();
        }
    }

    private float EditingCharacterX
    {
        get => _editingCharacter?.X ?? 0f;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.X = value;
            OnCharacterPositionChanged();
        }
    }

    private float EditingCharacterY
    {
        get => _editingCharacter?.Y ?? 0f;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.Y = value;
            OnCharacterPositionChanged();
        }
    }

    private string EditingCharacterName
    {
        get => _editingCharacter?.Name ?? string.Empty;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.Name = value ?? string.Empty;
            OnCharacterDetailsChanged();
        }
    }

    private string EditingCharacterBackground
    {
        get => _editingCharacter?.Background ?? string.Empty;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.Background = value ?? string.Empty;
            OnCharacterDetailsChanged();
        }
    }

    private string EditingCharacterOccupation
    {
        get => _editingCharacter?.Occupation ?? string.Empty;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.Occupation = value ?? string.Empty;
            OnCharacterDetailsChanged();
        }
    }

    private string EditingCharacterPersonality
    {
        get => _editingCharacter?.Personality ?? string.Empty;
        set
        {
            if (_editingCharacter is null || _isCharacterEditorReadOnly)
            {
                return;
            }

            _editingCharacter.Personality = value ?? string.Empty;
            OnCharacterDetailsChanged();
        }
    }

    private void BeginRelationshipTargetSelection()
    {
        if (_isSelectingRelationshipTarget)
        {
            return;
        }

        if (_editingCharacter is null || _isCharacterEditorReadOnly)
        {
            return;
        }

        CancelRelationshipEdit();

        if (_editingCharacter.Id <= 0)
        {
            _relationshipStatusMessage = "Save this character before adding relationships.";
            return;
        }

        _relationshipSourceCharacter = _editingCharacter;
        _relationshipReturnTool = _activeTool;
        _relationshipReturnPlacement = _placementType;
        _relationshipReturnReadOnly = _isCharacterEditorReadOnly;
        _relationshipReturnPointEditorOpen = _isPointFeatureEditorOpen;
        _isSelectingRelationshipTarget = true;
        _isCharacterEditorOpen = false;
        _isPointFeatureEditorOpen = false;
        _relationshipStatusMessage = "Click a target on the map.";
        _statusMessage = "Select a relationship target on the map. Click Cancel to stop.";
    }

    private void CancelRelationshipTargetSelection()
    {
        if (!_isSelectingRelationshipTarget)
        {
            return;
        }

        _isSelectingRelationshipTarget = false;
        _statusMessage = "Relationship target selection canceled.";
        _relationshipStatusMessage = string.Empty;
        RestoreRelationshipReturnState();

        if (_relationshipSourceCharacter is not null)
        {
            OpenCharacterEditor(_relationshipSourceCharacter, _relationshipReturnReadOnly, resetRelationshipForm: false);
            _characterEditorActiveTab = CharacterEditorTab.Relationships;
        }
    }

    private void HandleRelationshipTargetSelection(float mapX, float mapY)
    {
        if (!_isSelectingRelationshipTarget || _relationshipSourceCharacter is null)
        {
            _isSelectingRelationshipTarget = false;
            return;
        }

        var selection = TryGetRelationshipTargetAtPoint(mapX, mapY, out var error);
        if (selection is null)
        {
            if (!string.IsNullOrWhiteSpace(error))
            {
                _statusMessage = error;
                _relationshipStatusMessage = error;
            }
            return;
        }

        _isSelectingRelationshipTarget = false;
        _selectedRelationshipTarget = selection;
        _relationshipTypesInput = string.Empty;
        _relationshipDescription = string.Empty;
        _relationshipCreateReciprocal = false;
        _relationshipReciprocalTypesInput = string.Empty;
        _relationshipReciprocalDescription = string.Empty;
        _relationshipStatusMessage = string.Empty;
        _isRelationshipDetailModalOpen = true;
        _statusMessage = "Fill in relationship details.";
    }

    private void ClearSelectedRelationshipTarget()
    {
        _selectedRelationshipTarget = null;
        _relationshipTypesInput = string.Empty;
        _relationshipDescription = string.Empty;
        _relationshipReciprocalTypesInput = string.Empty;
        _relationshipReciprocalDescription = string.Empty;
        _relationshipCreateReciprocal = false;
        _relationshipStatusMessage = "Relationship target cleared.";
    }

    private void AddSelectedRelationship()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly)
        {
            return;
        }

        if (_editingCharacter.Id <= 0)
        {
            _relationshipStatusMessage = "Save this character before adding relationships.";
            return;
        }

        if (_selectedRelationshipTarget is null)
        {
            _relationshipStatusMessage = "Select a relationship target first.";
            return;
        }

        _relationshipSourceCharacter = _editingCharacter;
        var request = BuildRelationshipRequest(_selectedRelationshipTarget.TargetId, _selectedRelationshipTarget.IsCharacter);
        if (request is null)
        {
            _relationshipStatusMessage = "Enter at least one relationship type.";
            return;
        }

        StageRelationship(request);
        _selectedRelationshipTarget = null;
        _relationshipTypesInput = string.Empty;
        _relationshipDescription = string.Empty;
        _relationshipReciprocalTypesInput = string.Empty;
        _relationshipReciprocalDescription = string.Empty;
        _relationshipCreateReciprocal = false;
        _isAddRelationshipOpen = false;
        _relationshipStatusMessage = "Relationship staged.";
        _statusMessage = "Relationship staged (unsaved).";
    }

    private void RestoreRelationshipReturnState()
    {
        _activeTool = _relationshipReturnTool;
        _placementType = _relationshipReturnPlacement;
        _isPointFeatureEditorOpen = _relationshipReturnPointEditorOpen;
    }

    private AddCharacterRelationshipDto? BuildRelationshipRequest(int targetId, bool isCharacterTarget)
    {
        if (_relationshipSourceCharacter is null)
        {
            return null;
        }

        var types = NormalizeRelationshipTypes(ParseRelationshipTypes(_relationshipTypesInput));
        if (types.Count == 0)
        {
            return null;
        }

        var description = NormalizeRelationshipDescription(_relationshipDescription);

        var request = new AddCharacterRelationshipDto
        {
            SourceCharacterId = _relationshipSourceCharacter.Id,
            TargetFeatureId = targetId,
            RelationshipTypes = types,
            Description = description,
            CreateReciprocal = _relationshipCreateReciprocal && isCharacterTarget
        };

        if (request.CreateReciprocal)
        {
            var reciprocalTypes = NormalizeRelationshipTypes(ParseRelationshipTypes(_relationshipReciprocalTypesInput));
            request.ReciprocalRelationshipTypes = reciprocalTypes.Count > 0 ? reciprocalTypes : null;
            request.ReciprocalDescription = string.IsNullOrWhiteSpace(_relationshipReciprocalDescription)
                ? null
                : _relationshipReciprocalDescription.Trim();
        }

        return request;
    }

    private RelationshipTargetSelection? TryGetRelationshipTargetAtPoint(float mapX, float mapY, out string? error)
    {
        error = null;
        var hitRadius = GetEditHitRadius();
        var pointFeature = FindPointFeatureAtPoint(mapX, mapY, hitRadius, EraserTarget.All, false, true);

        if (pointFeature is not null)
        {
            if (pointFeature.IsStaged)
            {
                error = "Target must be saved before adding relationships.";
                return null;
            }

            if (pointFeature.Character is not null)
            {
                if (pointFeature.Character.Id <= 0)
                {
                    error = "Target must be saved before adding relationships.";
                    return null;
                }

                if (_relationshipSourceCharacter is not null && pointFeature.Character.Id == _relationshipSourceCharacter.Id)
                {
                    error = "Pick a different character as the target.";
                    return null;
                }

                return new RelationshipTargetSelection(pointFeature.Character.Id, true);
            }

            if (pointFeature.Tree is not null)
            {
                if (pointFeature.Tree.Id <= 0)
                {
                    error = "Target must be saved before adding relationships.";
                    return null;
                }

                return new RelationshipTargetSelection(pointFeature.Tree.Id, false);
            }

            if (pointFeature.House is not null)
            {
                if (pointFeature.House.Id <= 0)
                {
                    error = "Target must be saved before adding relationships.";
                    return null;
                }

                return new RelationshipTargetSelection(pointFeature.House.Id, false);
            }

            if (pointFeature.Asset is not null)
            {
                if (pointFeature.Asset.Id <= 0)
                {
                    error = "Target must be saved before adding relationships.";
                    return null;
                }

                return new RelationshipTargetSelection(pointFeature.Asset.Id, false);
            }
        }

        var polygon = FindSavedPolygonAtPoint(mapX, mapY);
        if (polygon is not null)
        {
            return new RelationshipTargetSelection(polygon.Id, false);
        }

        var titleFeature = FindTitleFeatureAtPoint(mapX, mapY, hitRadius);
        if (titleFeature is not null)
        {
            error = "Titles cannot be relationship targets.";
            return null;
        }

        error = "Click a saved feature to select it.";
        return null;
    }

    private AreaPolygonDto? FindSavedPolygonAtPoint(float mapX, float mapY)
    {
        (mapX, mapY, _) = ToGround(mapX, mapY);
        AreaPolygonDto? selected = null;
        var selectedLayer = int.MinValue;
        var selectedOrder = -1;
        var candidates = _liveWaterPolygons.Concat(_liveLandPolygons).ToList();

        for (var i = 0; i < candidates.Count; i += 1)
        {
            var polygon = candidates[i];
            if (polygon.Id <= 0 || polygon.Points.Count < 3)
            {
                continue;
            }

            if (!IsPointInPolygon(mapX, mapY, polygon))
            {
                continue;
            }

            var layerIndex = polygon.LayerIndex;
            if (layerIndex > selectedLayer || (layerIndex == selectedLayer && i > selectedOrder))
            {
                selected = polygon;
                selectedLayer = layerIndex;
                selectedOrder = i;
            }
        }

        return selected;
    }

    private void StageRelationship(AddCharacterRelationshipDto request)
    {
        _dirtyHint = true;
        var existing = _stagedRelationships.FirstOrDefault(relationship =>
            relationship.SourceCharacterId == request.SourceCharacterId
            && relationship.TargetFeatureId == request.TargetFeatureId);

        if (existing is null)
        {
            _stagedRelationships.Add(request);
        }
        else
        {
            existing.RelationshipTypes = NormalizeRelationshipTypes(existing.RelationshipTypes.Concat(request.RelationshipTypes));
            if (!string.IsNullOrWhiteSpace(request.Description))
            {
                existing.Description = request.Description;
            }

            if (request.CreateReciprocal)
            {
                existing.CreateReciprocal = true;
                if (request.ReciprocalRelationshipTypes is not null && request.ReciprocalRelationshipTypes.Count > 0)
                {
                    var current = existing.ReciprocalRelationshipTypes ?? new List<string>();
                    existing.ReciprocalRelationshipTypes = NormalizeRelationshipTypes(current.Concat(request.ReciprocalRelationshipTypes));
                }
                if (!string.IsNullOrWhiteSpace(request.ReciprocalDescription))
                {
                    existing.ReciprocalDescription = request.ReciprocalDescription;
                }
            }
        }

        // Also add to the live character's Relationships so ComputeDiff can detect it
        var liveSource = _liveCharacters.FirstOrDefault(c => c.Id == request.SourceCharacterId);
        if (liveSource is not null)
        {
            var alreadyPresent = liveSource.Relationships.Any(r =>
                r.Id == 0 && r.TargetFeatureId == request.TargetFeatureId);
            if (!alreadyPresent)
            {
                liveSource.Relationships.Add(new CharacterRelationshipDto
                {
                    Id = 0,
                    TargetFeatureId = request.TargetFeatureId,
                    RelationshipTypes = new List<string>(request.RelationshipTypes),
                    Description = request.Description
                });
            }
        }
    }

    private async Task DeleteExistingRelationship(CharacterRelationshipDto relationship)
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly || relationship is null || relationship.Id <= 0)
        {
            return;
        }

        var targetLabel = GetRelationshipTargetLabel(relationship.TargetFeatureId, relationship.TargetFeatureType);
        var confirmed = await ShowConfirmDialogAsync(
            "Remove Relationship",
            $"Remove the relationship with {targetLabel}?");
        if (!confirmed)
        {
            return;
        }

        StageRelationshipDeletion(relationship.Id, _editingCharacter.Id, relationship.TargetFeatureId);
        _editingCharacter.Relationships.RemoveAll(item => item.Id == relationship.Id);
        _relationshipStatusMessage = "Relationship deletion staged.";
        _statusMessage = "Relationship deletion staged (unsaved).";
    }

    private void RemovePendingRelationship(AddCharacterRelationshipDto relationship)
    {
        if (_isCharacterEditorReadOnly || relationship is null)
        {
            return;
        }

        var removedCount = _stagedRelationships.RemoveAll(item =>
            item.SourceCharacterId == relationship.SourceCharacterId
            && item.TargetFeatureId == relationship.TargetFeatureId);
        if (removedCount == 0)
        {
            return;
        }

        // Also remove the Id=0 entry from the live character's Relationships
        var liveSource = _liveCharacters.FirstOrDefault(c => c.Id == relationship.SourceCharacterId);
        liveSource?.Relationships.RemoveAll(r => r.Id == 0 && r.TargetFeatureId == relationship.TargetFeatureId);

        _relationshipStatusMessage = "Pending relationship removed.";
        _statusMessage = "Pending relationship removed.";
    }

    private async Task DeletePendingRelationshipUpdate(UpdateCharacterRelationshipDto relationship)
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly || relationship is null || relationship.Id <= 0)
        {
            return;
        }

        var existing = _editingCharacter.Relationships
            .FirstOrDefault(item => item.Id == relationship.Id);
        if (existing is not null)
        {
            await DeleteExistingRelationship(existing);
            return;
        }

        StageRelationshipDeletion(relationship.Id, relationship.SourceCharacterId, relationship.TargetFeatureId);
        _relationshipStatusMessage = "Relationship deletion staged.";
        _statusMessage = "Relationship deletion staged (unsaved).";
    }

    private void StageRelationshipDeletion(int relationshipId, int sourceCharacterId, int targetFeatureId)
    {
        _dirtyHint = true;
        if (relationshipId <= 0 || sourceCharacterId <= 0 || targetFeatureId <= 0)
        {
            return;
        }

        _stagedRelationships.RemoveAll(item =>
            item.SourceCharacterId == sourceCharacterId
            && item.TargetFeatureId == targetFeatureId);
        _updatedRelationships.Remove(relationshipId);
        _deletedRelationships[relationshipId] = (sourceCharacterId, targetFeatureId);

        if (_editingRelationshipId == relationshipId)
        {
            CancelRelationshipEdit();
        }
    }

    private void BeginRelationshipEdit(CharacterRelationshipDto relationship)
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly || relationship is null || relationship.Id <= 0)
        {
            return;
        }

        _editingRelationshipId = relationship.Id;
        _editingRelationshipTargetFeatureId = relationship.TargetFeatureId;
        _editingRelationshipTargetFeatureType = relationship.TargetFeatureType;

        if (_updatedRelationships.TryGetValue(relationship.Id, out var pendingUpdate))
        {
            _relationshipEditTypesInput = string.Join(", ", pendingUpdate.RelationshipTypes);
            _relationshipEditDescription = pendingUpdate.Description ?? string.Empty;
        }
        else
        {
            _relationshipEditTypesInput = string.Join(", ", relationship.RelationshipTypes ?? new List<string>());
            _relationshipEditDescription = relationship.Description ?? string.Empty;
        }

        _relationshipStatusMessage = "Editing relationship details.";
    }

    private void ApplyRelationshipEdit()
    {
        if (_editingCharacter is null || _isCharacterEditorReadOnly || _editingRelationshipId is null)
        {
            return;
        }

        var relationship = _editingCharacter.Relationships
            .FirstOrDefault(item => item.Id == _editingRelationshipId.Value);
        if (relationship is null)
        {
            CancelRelationshipEdit();
            _relationshipStatusMessage = "Relationship not found.";
            return;
        }

        var types = NormalizeRelationshipTypes(ParseRelationshipTypes(_relationshipEditTypesInput));
        if (types.Count == 0)
        {
            _relationshipStatusMessage = "Enter at least one relationship type.";
            return;
        }

        var description = NormalizeRelationshipDescription(_relationshipEditDescription);
        relationship.RelationshipTypes = types;
        relationship.Description = description;

        _stagedRelationships.RemoveAll(item =>
            item.SourceCharacterId == _editingCharacter.Id
            && item.TargetFeatureId == relationship.TargetFeatureId);

        _dirtyHint = true;
        _updatedRelationships[relationship.Id] = new UpdateCharacterRelationshipDto
        {
            Id = relationship.Id,
            SourceCharacterId = _editingCharacter.Id,
            TargetFeatureId = relationship.TargetFeatureId,
            RelationshipTypes = new List<string>(types),
            Description = description
        };
        _deletedRelationships.Remove(relationship.Id);

        CancelRelationshipEdit();
        _relationshipStatusMessage = "Relationship update staged.";
        _statusMessage = "Relationship update staged (unsaved).";
    }

    private void CancelRelationshipEdit()
    {
        _editingRelationshipId = null;
        _editingRelationshipTargetFeatureId = 0;
        _editingRelationshipTargetFeatureType = string.Empty;
        _relationshipEditTypesInput = string.Empty;
        _relationshipEditDescription = string.Empty;
    }

    private IReadOnlyList<AddCharacterRelationshipDto> GetPendingRelationshipsForCharacter(int characterId)
    {
        return _stagedRelationships
            .Where(relationship => relationship.SourceCharacterId == characterId)
            .ToList();
    }

    private IReadOnlyList<UpdateCharacterRelationshipDto> GetPendingRelationshipUpdatesForCharacter(int characterId)
    {
        return _updatedRelationships.Values
            .Where(relationship =>
                relationship.SourceCharacterId == characterId
                && !_deletedRelationships.ContainsKey(relationship.Id))
            .OrderBy(relationship => relationship.Id)
            .ToList();
    }

    private bool IsRelationshipUpdateStaged(int relationshipId)
    {
        return relationshipId > 0 && _updatedRelationships.ContainsKey(relationshipId);
    }

    private void RemoveStagedRelationshipChangesForTarget(int targetFeatureId)
    {
        if (targetFeatureId <= 0)
        {
            return;
        }

        _stagedRelationships.RemoveAll(relationship =>
            relationship.SourceCharacterId == targetFeatureId
            || relationship.TargetFeatureId == targetFeatureId);

        var pendingUpdateIds = _updatedRelationships.Values
            .Where(relationship =>
                relationship.SourceCharacterId == targetFeatureId
                || relationship.TargetFeatureId == targetFeatureId)
            .Select(relationship => relationship.Id)
            .ToList();

        foreach (var relationshipId in pendingUpdateIds)
        {
            _updatedRelationships.Remove(relationshipId);
        }

        var pendingDeleteIds = _deletedRelationships
            .Where(item =>
                item.Value.SourceCharacterId == targetFeatureId
                || item.Value.TargetFeatureId == targetFeatureId)
            .Select(item => item.Key)
            .ToList();

        foreach (var relationshipId in pendingDeleteIds)
        {
            _deletedRelationships.Remove(relationshipId);
        }

        if (_editingRelationshipId is not null
            && (pendingUpdateIds.Contains(_editingRelationshipId.Value) || pendingDeleteIds.Contains(_editingRelationshipId.Value)))
        {
            CancelRelationshipEdit();
        }
    }

    private string GetRelationshipTargetLabel(int targetId, string targetType)
    {
        if (targetId <= 0)
        {
            return "Unknown target";
        }

        var existingLabel = TryGetTargetLabelById(targetId);
        if (!string.IsNullOrWhiteSpace(existingLabel))
        {
            return existingLabel;
        }

        if (string.IsNullOrWhiteSpace(targetType) || string.Equals(targetType, "Pending", StringComparison.OrdinalIgnoreCase))
        {
            return $"Feature #{targetId}";
        }

        return $"{targetType} #{targetId}";
    }

    private string? TryGetTargetLabelById(int targetId)
    {
        var character = _liveCharacters.FirstOrDefault(item => item.Id == targetId);
        if (character is not null)
        {
            var charLabel = GetCharacterMapLabel(character);
            return string.IsNullOrWhiteSpace(character.Name)
                ? charLabel
                : $"{character.Name} ({charLabel})";
        }

        if (_liveTrees.Any(item => item.Id == targetId))
        {
            return $"Tree #{targetId}";
        }

        if (_liveHouses.Any(item => item.Id == targetId))
        {
            return $"House #{targetId}";
        }

        var targetAsset = _liveAssets.FirstOrDefault(item => item.Id == targetId);
        if (targetAsset is not null)
        {
            var assetName = AssetCatalog.GetStyleDisplayName(targetAsset.AssetType, targetAsset.Style) ?? targetAsset.AssetType;
            return $"{assetName} #{targetId}";
        }

        if (_liveLandPolygons.Any(item => item.Id == targetId))
        {
            return $"Land #{targetId}";
        }

        if (_liveWaterPolygons.Any(item => item.Id == targetId))
        {
            return $"Water #{targetId}";
        }

        return null;
    }

    private static List<string> ParseRelationshipTypes(string? input)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            return new List<string>();
        }

        return input
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToList();
    }

    private static List<string> NormalizeRelationshipTypes(IEnumerable<string>? values)
    {
        if (values is null)
        {
            return new List<string>();
        }

        return values
            .Select(value => value?.Trim())
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(value => value!)
            .ToList();
    }

    private static string NormalizeRelationshipDescription(string? description)
    {
        return string.IsNullOrWhiteSpace(description) ? string.Empty : description.Trim();
    }

    private static string FormatRelationshipTypes(IEnumerable<string>? values)
    {
        if (values is null)
        {
            return string.Empty;
        }

        var list = values.Where(value => !string.IsNullOrWhiteSpace(value)).ToList();
        return list.Count == 0 ? string.Empty : string.Join(", ", list);
    }

    private static void TrackEditedPolygon(AreaPolygonDto polygon) { /* in-place mutation; diff detects at save time */ }

    private static void TrackEditedPointFeature(EditingPointFeature feature) { /* in-place mutation; diff detects at save time */ }

    private static void TrackEditedTitleFeature(EditingTitleFeature feature) { /* in-place mutation; diff detects at save time */ }

    private static AreaPolygonDto ClonePolygon(AreaPolygonDto polygon)
    {
        return CloneDto(polygon);
    }

    private AreaPolygonDto? FindPolygonAtPoint(float mapX, float mapY)
    {
        return FindPolygonAtPoint(mapX, mapY, true, null);
    }

    private AreaPolygonDto? FindPolygonAtPoint(float mapX, float mapY, bool restrictToActiveLayer)
    {
        return FindPolygonAtPoint(mapX, mapY, restrictToActiveLayer, null);
    }

    // Prefers the topmost (highest LayerIndex) polygon when multiple overlap; within the
    // same layer, the later entry in the list wins (last-placed = top).
    // mapX/mapY is the flat point under the cursor; polygons lie on the ground, so the ground
    // point drawn there is what is tested.
    private AreaPolygonDto? FindPolygonAtPoint(float mapX, float mapY, bool restrictToActiveLayer, string? featureTypeFilter)
    {
        (mapX, mapY, _) = ToGround(mapX, mapY);
        var activeLayerIndex = restrictToActiveLayer ? _activeAreaLayer?.LayerIndex : null;
        var candidates = GetPolygonCandidates(featureTypeFilter);
        AreaPolygonDto? selected = null;
        var selectedLayer = int.MinValue;
        var selectedOrder = -1;

        for (var i = 0; i < candidates.Count; i += 1)
        {
            var polygon = candidates[i];
            if (polygon.Points.Count < 3)
            {
                continue;
            }

            if (activeLayerIndex is not null && polygon.LayerIndex != activeLayerIndex.Value)
            {
                continue;
            }

            if (!IsPointInPolygon(mapX, mapY, polygon))
            {
                continue;
            }

            var layerIndex = polygon.LayerIndex;
            if (layerIndex > selectedLayer || (layerIndex == selectedLayer && i > selectedOrder))
            {
                selected = polygon;
                selectedLayer = layerIndex;
                selectedOrder = i;
            }
        }

        return selected;
    }

    private List<AreaPolygonDto> GetPolygonCandidates(string? featureTypeFilter)
    {
        IEnumerable<AreaPolygonDto> candidates = _liveWaterPolygons.Concat(_liveLandPolygons);

        if (!string.IsNullOrWhiteSpace(featureTypeFilter))
        {
            candidates = candidates.Where(polygon => string.Equals(
                polygon.FeatureType,
                featureTypeFilter,
                StringComparison.OrdinalIgnoreCase));
        }

        return candidates.ToList();
    }

    private async Task DuplicateFeatureAsync(MouseEventArgs args)
    {
        if (!TryGetMapPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        var hitRadius = GetEditHitRadius();
        if (_placementType == PlacementType.Title)
        {
            var titleFeature = FindTitleFeatureAtPoint(mapX, mapY, hitRadius);
            if (titleFeature is not null)
            {
                var placed = DuplicateTitleFeature(titleFeature);
                _statusMessage = placed
                    ? "Title duplicated (unsaved)."
                    : "Duplicate failed (feature out of bounds).";
                if (placed)
                {
                    await DrawAsync();
                }
                return;
            }
        }

        var pointFeature = FindPointFeatureAtPoint(mapX, mapY, hitRadius);
        if (pointFeature is not null)
        {
            var placed = DuplicatePointFeature(pointFeature);
            _statusMessage = placed
                ? "Feature duplicated (unsaved)."
                : "Duplicate failed (no room beside it: off the map or too steep).";
            if (placed)
            {
                await DrawAsync();
            }
            return;
        }

        if (_placementType != PlacementType.Title)
        {
            var titleFeature = FindTitleFeatureAtPoint(mapX, mapY, hitRadius);
            if (titleFeature is not null)
            {
                var placed = DuplicateTitleFeature(titleFeature);
                _statusMessage = placed
                    ? "Title duplicated (unsaved)."
                    : "Duplicate failed (feature out of bounds).";
                if (placed)
                {
                    await DrawAsync();
                }
                return;
            }
        }

        var polygon = FindPolygonAtPoint(mapX, mapY, false);
        if (polygon is not null)
        {
            DuplicatePolygon(polygon);
            _statusMessage = "Polygon duplicated (unsaved).";
            await DrawAsync();
            return;
        }

        _statusMessage = "No feature found to duplicate.";
    }

    private bool DuplicatePointFeature(EditingPointFeature feature)
    {
        var source = GetPointFeaturePosition(feature);
        if (source is null)
        {
            return false;
        }

        var (newX, newY) = GetAdjacentPoint(source.X, source.Y);
        if (IsCliffAt(newX, newY))
        {
            return false;
        }

        PushUndoState();

        if (feature.Tree is not null)
        {
            var clone = CloneDto(feature.Tree);
            clone.Id = 0;
            clone.X = newX;
            clone.Y = newY;
            _liveTrees.Add(clone);
            return true;
        }

        if (feature.House is not null)
        {
            var clone = CloneDto(feature.House);
            clone.Id = 0;
            clone.X = newX;
            clone.Y = newY;
            _liveHouses.Add(clone);
            return true;
        }

        if (feature.Asset is not null)
        {
            var clone = CloneDto(feature.Asset);
            clone.Id = 0;
            clone.X = newX;
            clone.Y = newY;
            _liveAssets.Add(clone);
            return true;
        }

        if (feature.Character is not null)
        {
            var clone = CloneDto(feature.Character);
            clone.Id = 0;
            clone.X = newX;
            clone.Y = newY;
            _liveCharacters.Add(clone);
            return true;
        }

        return false;
    }

    private bool DuplicateTitleFeature(EditingTitleFeature feature)
    {
        PushUndoState();
        var clone = CloneDto(feature.Title);
        clone.Id = 0;

        if (clone.Points is not null && clone.Points.Count >= 3)
        {
            var (offsetX, offsetY) = GetAdjacentOffsetForPoints(clone.Points);
            foreach (var point in clone.Points)
            {
                point.X = Math.Clamp(point.X + offsetX, 0f, MapWidth);
                point.Y = Math.Clamp(point.Y + offsetY, 0f, MapHeight);
            }
            clone.X = Math.Clamp(clone.X + offsetX, 0f, MapWidth);
            clone.Y = Math.Clamp(clone.Y + offsetY, 0f, MapHeight);
        }
        else if (!clone.TargetFeatureId.HasValue)
        {
            var position = GetTitlePosition(feature.Title);
            var (newX, newY) = GetAdjacentPoint(position.X, position.Y);
            clone.X = newX;
            clone.Y = newY;
        }

        _liveTitles.Add(clone);
        return true;
    }

    private void DuplicatePolygon(AreaPolygonDto polygon)
    {
        PushUndoState();
        var clone = CloneDto(polygon);
        clone.Id = 0;
        var (offsetX, offsetY) = GetAdjacentOffsetForPolygon(clone);

        foreach (var point in clone.Points)
        {
            point.X = Math.Clamp(point.X + offsetX, 0f, MapWidth);
            point.Y = Math.Clamp(point.Y + offsetY, 0f, MapHeight);
        }

        if (IsLandFeatureType(clone.FeatureType))
        {
            _liveLandPolygons.Add(clone);
        }
        else
        {
            _liveWaterPolygons.Add(clone);
        }
    }

    private static T CloneDto<T>(T source)
    {
        var json = JsonSerializer.Serialize(source);
        var clone = JsonSerializer.Deserialize<T>(json);
        if (clone is null)
        {
            throw new InvalidOperationException("Failed to clone map feature.");
        }
        return clone;
    }

    private (float X, float Y) GetAdjacentPoint(float x, float y)
    {
        var offset = GetDuplicateOffset();
        var candidates = new (float Dx, float Dy)[]
        {
            (offset, 0f),
            (0f, offset),
            (-offset, 0f),
            (0f, -offset),
            (offset, offset),
            (-offset, offset),
            (offset, -offset),
            (-offset, -offset)
        };

        foreach (var (dx, dy) in candidates)
        {
            var nx = x + dx;
            var ny = y + dy;
            if (nx >= 0f && nx <= MapWidth && ny >= 0f && ny <= MapHeight)
            {
                return (nx, ny);
            }
        }

        return (Math.Clamp(x + offset, 0f, MapWidth), Math.Clamp(y + offset, 0f, MapHeight));
    }

    private (float Dx, float Dy) GetAdjacentOffsetForPolygon(AreaPolygonDto polygon)
    {
        if (polygon.Points.Count == 0)
        {
            return (0f, 0f);
        }

        var offset = GetDuplicateOffset();
        var minX = polygon.Points.Min(point => point.X);
        var maxX = polygon.Points.Max(point => point.X);
        var minY = polygon.Points.Min(point => point.Y);
        var maxY = polygon.Points.Max(point => point.Y);
        var minDx = -minX;
        var maxDx = MapWidth - maxX;
        var minDy = -minY;
        var maxDy = MapHeight - maxY;

        var candidates = new (float Dx, float Dy)[]
        {
            (offset, 0f),
            (0f, offset),
            (-offset, 0f),
            (0f, -offset),
            (offset, offset),
            (-offset, offset),
            (offset, -offset),
            (-offset, -offset)
        };

        foreach (var (dx, dy) in candidates)
        {
            if (dx >= minDx && dx <= maxDx && dy >= minDy && dy <= maxDy)
            {
                return (dx, dy);
            }
        }

        return (Math.Clamp(offset, minDx, maxDx), Math.Clamp(offset, minDy, maxDy));
    }

    private (float Dx, float Dy) GetAdjacentOffsetForPoints(IReadOnlyList<MapPointDto> points)
    {
        if (points is null || points.Count == 0)
        {
            return (0f, 0f);
        }

        var offset = GetDuplicateOffset();
        var minX = points.Min(point => point.X);
        var maxX = points.Max(point => point.X);
        var minY = points.Min(point => point.Y);
        var maxY = points.Max(point => point.Y);
        var minDx = -minX;
        var maxDx = MapWidth - maxX;
        var minDy = -minY;
        var maxDy = MapHeight - maxY;

        var candidates = new (float Dx, float Dy)[]
        {
            (offset, 0f),
            (0f, offset),
            (-offset, 0f),
            (0f, -offset),
            (offset, offset),
            (-offset, offset),
            (offset, -offset),
            (-offset, -offset)
        };

        foreach (var (dx, dy) in candidates)
        {
            if (dx >= minDx && dx <= maxDx && dy >= minDy && dy <= maxDy)
            {
                return (dx, dy);
            }
        }

        return (Math.Clamp(offset, minDx, maxDx), Math.Clamp(offset, minDy, maxDy));
    }

    private float GetDuplicateOffset()
    {
        // Screen-relative (about 30 px), so duplicates land beside the original at any zoom.
        return GetEditHitRadius() * 1.5f;
    }

    // featureTypeFilter ("Land" or "Water") restricts which pool is searched.
    // Null = search both. FindPolygonAtPoint respects _activeAreaLayer when restrictToActiveLayer=true.
    private bool TryErasePolygonAtPoint(float mapX, float mapY, string? featureTypeFilter = null)
    {
        var polygon = FindPolygonAtPoint(mapX, mapY, true, featureTypeFilter);
        if (polygon is null)
        {
            return false;
        }

        // Deselect before removing so ClearEditSelection doesn't try to reference a dead object.
        if (_editingPolygon == polygon)
        {
            ClearEditSelection(true);
        }

        if (IsLandFeatureType(polygon.FeatureType))
        {
            _liveLandPolygons.Remove(polygon);
        }
        else
        {
            _liveWaterPolygons.Remove(polygon);
        }

        RemoveStagedRelationshipChangesForTarget(polygon.Id);

        return true;
    }

    // restrictToActiveLayer=true here — eraser only hits features on the selected layer.
    // Trees and houses also cascade: any titles that point to them (TargetFeatureId) are removed
    // so orphaned labels don't persist after the host feature is gone.
    // Characters skip title cleanup because they don't support attached titles.
    private bool TryErasePointFeatureAtPoint(float mapX, float mapY, EraserTarget target, out string? status)
    {
        status = null;
        EnsureAreaLayers();
        var feature = FindPointFeatureAtPoint(mapX, mapY, GetEditHitRadius(), target, true);
        if (feature is null)
        {
            return false;
        }

        // Deselect before removing; same reason as TryErasePolygonAtPoint.
        if (_editingPointFeature is not null
            && ((_editingPointFeature.Tree is not null && _editingPointFeature.Tree == feature.Tree)
                || (_editingPointFeature.House is not null && _editingPointFeature.House == feature.House)
                || (_editingPointFeature.Asset is not null && _editingPointFeature.Asset == feature.Asset)
                || (_editingPointFeature.Character is not null && _editingPointFeature.Character == feature.Character)))
        {
            ClearEditSelection(true);
        }

        if (feature.Tree is not null)
        {
            _liveTrees.Remove(feature.Tree);
            // Id == 0 means the feature was never saved; no server-side titles to clean up.
            if (feature.Tree.Id > 0)
            {
                RemoveTitlesForTargetFeature(feature.Tree.Id);
            }
            RemoveStagedRelationshipChangesForTarget(feature.Tree.Id);
            status = "Tree erased (unsaved).";
            return true;
        }

        if (feature.House is not null)
        {
            _liveHouses.Remove(feature.House);
            if (feature.House.Id > 0)
            {
                RemoveTitlesForTargetFeature(feature.House.Id);
            }
            RemoveStagedRelationshipChangesForTarget(feature.House.Id);
            status = "House erased (unsaved).";
            return true;
        }

        if (feature.Asset is not null)
        {
            _liveAssets.Remove(feature.Asset);
            if (feature.Asset.Id > 0)
            {
                RemoveTitlesForTargetFeature(feature.Asset.Id);
            }
            RemoveStagedRelationshipChangesForTarget(feature.Asset.Id);
            status = $"{AssetCatalog.GetStyleDisplayName(feature.Asset.AssetType, feature.Asset.Style) ?? "Asset"} erased (unsaved).";
            return true;
        }

        if (feature.Character is not null)
        {
            _liveCharacters.Remove(feature.Character);
            RemoveStagedRelationshipChangesForTarget(feature.Character.Id);
            // Close the character editor panel if it was open for this character.
            if (_editingCharacter == feature.Character)
            {
                CloseCharacterEditor();
            }
            status = "Character erased (unsaved).";
            return true;
        }

        return false;
    }

    // Tests against the title's rendered position (anchor-following for attached titles,
    // or centroid for area titles) rather than stored X/Y — same as FindTitleFeatureAtPoint.
    private bool TryEraseTitleAtPoint(float mapX, float mapY, out string? status)
    {
        status = null;
        var title = FindTitleFeatureAtPoint(mapX, mapY, GetEditHitRadius());
        if (title is null)
        {
            return false;
        }

        if (_editingTitleFeature is not null && _editingTitleFeature.Title == title.Title)
        {
            ClearEditSelection(true);
        }

        _liveTitles.Remove(title.Title);
        status = "Title erased (unsaved).";
        return true;
    }

    // Called when a tree or house is erased. Titles with TargetFeatureId pointing to that
    // feature would float at (0,0) after the host is gone, so we remove them preemptively.
    // Guard on featureId > 0: unsaved features (Id == 0) can't have server-linked titles.
    private void RemoveTitlesForTargetFeature(int featureId)
    {
        if (featureId <= 0)
        {
            return;
        }

        var matches = _liveTitles
            .Where(title => title.TargetFeatureId == featureId)
            .ToList();
        foreach (var title in matches)
        {
            _liveTitles.Remove(title);
        }
    }

    // Dispatcher: routes an erase click to the right sub-eraser based on _eraserTarget.
    //
    // Specific targets (Tree/House/Character/Land/Water) short-circuit immediately and
    // don't fall through to the other types.
    //
    // EraserTarget.All uses priority order: title ΓåÆ point feature ΓåÆ polygon.
    // This avoids accidentally erasing a polygon when the user clicks on a feature sitting on top.
    private bool TryEraseAtPoint(float mapX, float mapY, out string? status, bool showEmptyStatus)
    {
        status = null;
        var erased = false;

        if (_eraserTarget == EraserTarget.Tree
            || _eraserTarget == EraserTarget.House
            || _eraserTarget == EraserTarget.Asset
            || _eraserTarget == EraserTarget.Character)
        {
            erased = TryErasePointFeatureAtPoint(mapX, mapY, _eraserTarget, out status);
            if (!erased && showEmptyStatus)
            {
                status = $"Nothing to erase for {GetEraserTargetLabel(_eraserTarget)}.";
            }

            return erased;
        }

        if (_eraserTarget == EraserTarget.Elevation)
        {
            EnsureAreaLayers();
            if (_activeAreaLayer is null)
            {
                status = "Select a layer before erasing.";
                return false;
            }

            erased = TryEraseElevationAtPoint(mapX, mapY, out var elevationStatus);
            if (showEmptyStatus || elevationStatus is not null)
            {
                status = elevationStatus ?? $"No elevation region on {GetLayerLabel(_activeAreaLayer)} here.";
            }

            return erased;
        }

        if (_eraserTarget == EraserTarget.Water)
        {
            EnsureAreaLayers();
            if (_activeAreaLayer is null)
            {
                status = "Select a layer before erasing.";
                return false;
            }

            erased = TryErasePolygonAtPoint(mapX, mapY, "Water");
            if (showEmptyStatus)
            {
                status = erased
                    ? $"Polygon erased from {GetLayerLabel(_activeAreaLayer)} (unsaved)."
                    : $"Nothing to erase on {GetLayerLabel(_activeAreaLayer)}.";
            }

            return erased;
        }

        if (_eraserTarget == EraserTarget.Land)
        {
            EnsureAreaLayers();
            if (_activeAreaLayer is null)
            {
                status = "Select a layer before erasing.";
                return false;
            }

            erased = TryErasePolygonAtPoint(mapX, mapY, "Land");
            if (showEmptyStatus)
            {
                status = erased
                    ? $"Polygon erased from {GetLayerLabel(_activeAreaLayer)} (unsaved)."
                    : $"Nothing to erase on {GetLayerLabel(_activeAreaLayer)}.";
            }

            return erased;
        }

        // EraserTarget.All: title first so a label sitting over a tree erases the label, not the tree.
        erased = TryEraseTitleAtPoint(mapX, mapY, out status);
        if (!erased)
        {
            erased = TryErasePointFeatureAtPoint(mapX, mapY, EraserTarget.All, out status);
        }

        if (!erased)
        {
            EnsureAreaLayers();
            if (_activeAreaLayer is null)
            {
                status = "Select a layer before erasing.";
                return false;
            }

            erased = TryErasePolygonAtPoint(mapX, mapY);
            if (showEmptyStatus)
            {
                status = erased
                    ? $"Polygon erased from {GetLayerLabel(_activeAreaLayer)} (unsaved)."
                    : $"Nothing to erase on {GetLayerLabel(_activeAreaLayer)}.";
            }
        }

        return erased;
    }

    // Convenience overload: searches all feature types, all layers, includes characters.
    private EditingPointFeature? FindPointFeatureAtPoint(float mapX, float mapY, float threshold)
    {
        return FindPointFeatureAtPoint(mapX, mapY, threshold, EraserTarget.All, false, true);
    }

    // Returns the nearest point feature within range of the click.
    //
    // Hit testing here is NOT a simple radius from the stored X/Y anchor. Sprites render
    // with their anchor at the foot of the sprite, so clicking on the visible body of a
    // large tree would miss if we tested against the anchor alone. Each feature type shifts
    // the test point up to the visual center and uses a hit radius that scales with Size,
    // so a 2x tree is proportionally easier to click than a 0.5x one.
    //
    // Characters don't scale, so they use the fixed threshold rather than a scaled radius.
    //
    // Among all candidates that pass their radius test, the one with the smallest squared
    // distance wins ("nearest" selection — avoids ambiguity when features overlap).
    private EditingPointFeature? FindPointFeatureAtPoint(
        float mapX,
        float mapY,
        float threshold,
        EraserTarget target,
        bool restrictToActiveLayer,
        bool includeCharacters = true)
    {
        // Polygon types are not point features — bail early so callers don't need to check.
        if (target == EraserTarget.Water)
        {
            return null;
        }

        if (target == EraserTarget.Land || target == EraserTarget.Elevation)
        {
            return null;
        }

        var thresholdSquared = threshold * threshold;
        EditingPointFeature? best = null;
        var bestDistance = float.MaxValue;
        var considerTrees = target == EraserTarget.All || target == EraserTarget.Tree;
        var considerHouses = target == EraserTarget.All || target == EraserTarget.House;
        var considerAssets = target == EraserTarget.All || target == EraserTarget.Asset;
        var considerCharacters = includeCharacters && (target == EraserTarget.All || target == EraserTarget.Character);
        // null = search all layers; set when the eraser is active (respects active layer selection).
        var activeLayerIndex = restrictToActiveLayer ? _activeAreaLayer?.LayerIndex : null;
        // mapX/mapY is the flat point under the cursor; objects on raised or lowered ground are
        // drawn raised by its height, so each is tested where it is drawn.
        var terrain = CurrentElevation;

        void ConsiderTree(TreeFeatureDto tree, bool isStaged)
        {
            if (activeLayerIndex is not null && tree.LayerIndex != activeLayerIndex.Value)
            {
                return;
            }

            // Anchored at the bottom (feet = stored Y): test around the middle of the object's
            // natural height (registry, meters) x Size. Never smaller than the screen threshold.
            var (treeCenterOffsetY, treeHitRadius) = GetHitShape("tree", tree.TreeType, tree.AssetVersion, tree.Size, threshold);
            var dx = tree.X - mapX;
            var dy = (DrawnY(terrain, tree.X, tree.Y) - treeCenterOffsetY) - mapY;
            var distance = (dx * dx) + (dy * dy);
            var scaledRadius = treeHitRadius;
            if (distance > scaledRadius * scaledRadius || distance >= bestDistance)
            {
                return;
            }

            bestDistance = distance;
            best = new EditingPointFeature
            {
                Tree = tree,
                House = null,
                Character = null,
                IsStaged = isStaged
            };
        }

        void ConsiderHouse(HouseFeatureDto house, bool isStaged)
        {
            if (activeLayerIndex is not null && house.LayerIndex != activeLayerIndex.Value)
            {
                return;
            }

            // Same convention as trees.
            var (houseCenterOffsetY, houseHitRadius) = GetHitShape("house", house.HouseType, house.AssetVersion, house.Size, threshold);
            var dx = house.X - mapX;
            var dy = (DrawnY(terrain, house.X, house.Y) - houseCenterOffsetY) - mapY;
            var distance = (dx * dx) + (dy * dy);
            var scaledRadius = houseHitRadius;
            if (distance > scaledRadius * scaledRadius || distance >= bestDistance)
            {
                return;
            }

            bestDistance = distance;
            best = new EditingPointFeature
            {
                Tree = null,
                House = house,
                Character = null,
                IsStaged = isStaged
            };
        }

        void ConsiderCharacter(CharacterFeatureDto character, bool isStaged)
        {
            if (activeLayerIndex is not null && character.LayerIndex != activeLayerIndex.Value)
            {
                return;
            }

            // Feet at Y; test against the middle of the figure's natural height. Characters have no
            // Size scaling, so we use the caller-supplied threshold rather than a scaled radius.
            var characterCenterOffsetY = GetHitShape("character", character.CharacterType, character.AssetVersion, 1f, threshold).CenterOffsetY;
            var dx = character.X - mapX;
            var dy = (DrawnY(terrain, character.X, character.Y) - characterCenterOffsetY) - mapY;
            var distance = (dx * dx) + (dy * dy);
            if (distance > thresholdSquared || distance >= bestDistance)
            {
                return;
            }

            bestDistance = distance;
            best = new EditingPointFeature
            {
                Tree = null,
                House = null,
                Character = character,
                IsStaged = isStaged
            };
        }

        if (considerTrees)
        {
            foreach (var tree in _liveTrees)
            {
                ConsiderTree(tree, tree.Id == 0);
            }
        }

        if (considerHouses)
        {
            foreach (var house in _liveHouses)
            {
                ConsiderHouse(house, house.Id == 0);
            }
        }

        void ConsiderAsset(AssetFeatureDto asset, bool isStaged)
        {
            if (activeLayerIndex is not null && asset.LayerIndex != activeLayerIndex.Value)
            {
                return;
            }

            var (assetCenterOffsetY, assetHitRadius) = GetHitShape(asset.AssetType, asset.Style, asset.AssetVersion, asset.Size, threshold);
            var dx = asset.X - mapX;
            var dy = (DrawnY(terrain, asset.X, asset.Y) - assetCenterOffsetY) - mapY;
            var distance = (dx * dx) + (dy * dy);
            if (distance > assetHitRadius * assetHitRadius || distance >= bestDistance)
            {
                return;
            }

            bestDistance = distance;
            best = new EditingPointFeature
            {
                Asset = asset,
                IsStaged = isStaged
            };
        }

        if (considerAssets)
        {
            foreach (var asset in _liveAssets)
            {
                ConsiderAsset(asset, asset.Id == 0);
            }
        }

        if (considerCharacters)
        {
            foreach (var character in _liveCharacters)
            {
                ConsiderCharacter(character, character.Id == 0);
            }
        }

        return best;
    }

    // Where to test clicks on a placed object, in meters: half its natural height above the anchor,
    // and a radius of half its largest dimension, both x size. minRadius keeps tiny objects clickable.
    private (float CenterOffsetY, float Radius) GetHitShape(string typeId, string? style, int version, float size, float minRadius)
    {
        var entry = AssetCatalog.Resolve(typeId, style, null, version);
        var height = entry?.Size?.Height ?? 10f;
        var largest = entry?.ObjectMeters ?? 10f;
        var scale = size > 0f ? size : 1f;
        return (height * 0.5f * scale, MathF.Max(largest * 0.5f * scale, minRadius));
    }

    // Uses GetTitlePosition for hit testing so the click target matches the rendered label —
    // attached titles follow their host feature's live position, not the stored X/Y.
    // Nearest-candidate selection, same pattern as FindPointFeatureAtPoint.
    private EditingTitleFeature? FindTitleFeatureAtPoint(float mapX, float mapY, float threshold)
    {
        var thresholdSquared = threshold * threshold;
        EditingTitleFeature? best = null;
        var bestDistance = float.MaxValue;

        void ConsiderTitle(TitleFeatureDto title, bool isStaged)
        {
            var position = GetTitlePosition(title);
            var dx = position.X - mapX;
            var dy = position.Y - mapY;
            var distance = (dx * dx) + (dy * dy);
            if (distance > thresholdSquared || distance >= bestDistance)
            {
                return;
            }

            bestDistance = distance;
            best = new EditingTitleFeature
            {
                Title = title,
                IsStaged = isStaged
            };
        }

        foreach (var title in _liveTitles)
        {
            ConsiderTitle(title, title.Id == 0);
        }

        return best;
    }

    private static AreaPolygonDto BuildTitlePolygon(TitleFeatureDto title)
    {
        return new AreaPolygonDto
        {
            FeatureType = "Title",
            LayerIndex = 0,
            Points = title.Points
        };
    }

    // Used when editing a free-placement title polygon (not an attached title).
    // Two-pass hit test: vertex pass first, then edge pass. A vertex hit takes priority
    // over an edge hit at the same distance because pointIndex != -1 means "drag vertex"
    // while edgeIndex != -1 means "insert vertex on edge".
    // Titles with TargetFeatureId are attached and have no editable polygon, so they're skipped.
    private EditingTitleFeature? FindTitlePolygonAtPoint(
        float mapX,
        float mapY,
        float threshold,
        out int pointIndex,
        out int edgeIndex)
    {
        pointIndex = -1;
        edgeIndex = -1;
        var thresholdSquared = threshold * threshold;
        EditingTitleFeature? best = null;
        var bestDistance = float.MaxValue;
        var bestPointIndex = -1;
        var bestEdgeIndex = -1;

        void ConsiderTitle(TitleFeatureDto title, bool isStaged)
        {
            // Attached titles follow their host; no polygon to click on.
            if (title.TargetFeatureId.HasValue)
            {
                return;
            }

            if (title.Points is null || title.Points.Count < 3)
            {
                return;
            }

            // Pass 1 — vertices. A vertex match beats any later edge match at equal distance.
            for (var i = 0; i < title.Points.Count; i += 1)
            {
                var point = title.Points[i];
                var dx = point.X - mapX;
                var dy = point.Y - mapY;
                var distance = (dx * dx) + (dy * dy);
                if (distance <= thresholdSquared && distance < bestDistance)
                {
                    bestDistance = distance;
                    bestPointIndex = i;
                    bestEdgeIndex = -1;
                    best = new EditingTitleFeature
                    {
                        Title = title,
                        IsStaged = isStaged
                    };
                }
            }

            // Pass 2 — edges. Projects the click onto each segment; nearest projected point wins.
            for (var i = 0; i < title.Points.Count; i += 1)
            {
                var j = (i + 1) % title.Points.Count;
                var closest = GetClosestPointOnSegment(title.Points[i], title.Points[j], mapX, mapY);
                var dx = closest.X - mapX;
                var dy = closest.Y - mapY;
                var distance = (dx * dx) + (dy * dy);
                if (distance <= thresholdSquared && distance < bestDistance)
                {
                    bestDistance = distance;
                    bestPointIndex = -1;
                    bestEdgeIndex = i;
                    best = new EditingTitleFeature
                    {
                        Title = title,
                        IsStaged = isStaged
                    };
                }
            }
        }

        foreach (var title in _liveTitles)
        {
            ConsiderTitle(title, title.Id == 0);
        }

        if (best is null)
        {
            return null;
        }

        pointIndex = bestPointIndex;
        edgeIndex = bestEdgeIndex;
        return best;
    }

    // Returns the raw anchor position (feet, bottom of sprite) — not the visual center used by
    // FindPointFeatureAtPoint. Callers use this for drag-placement and duplication origin, where
    // the anchor is the authoritative position, not the click offset.
    private static MapPointDto? GetPointFeaturePosition(EditingPointFeature feature)
    {
        if (feature.Tree is not null)
        {
            return new MapPointDto { X = feature.Tree.X, Y = feature.Tree.Y };
        }

        if (feature.House is not null)
        {
            return new MapPointDto { X = feature.House.X, Y = feature.House.Y };
        }

        if (feature.Asset is not null)
        {
            return new MapPointDto { X = feature.Asset.X, Y = feature.Asset.Y };
        }

        if (feature.Character is not null)
        {
            return new MapPointDto { X = feature.Character.X, Y = feature.Character.Y };
        }

        return null;
    }

    private static bool IsPointNearPolygonCenter(AreaPolygonDto polygon, float mapX, float mapY, float threshold)
    {
        if (polygon.Points.Count == 0)
        {
            return false;
        }

        var center = GetPolygonCentroid(polygon.Points);
        var dx = center.X - mapX;
        var dy = center.Y - mapY;
        return (dx * dx) + (dy * dy) <= (threshold * threshold);
    }

    // Captures origin + all point positions at drag start so we can apply a consistent
    // offset during the drag without accumulating floating-point drift.
    private void BeginPolygonDrag(float mapX, float mapY)
    {
        if (_editingPolygon is null)
        {
            return;
        }

        if (_undoBatchKind == UndoBatchKind.None)
        {
            BeginUndoBatch(UndoBatchKind.Edit);
        }

        _editingPointIndex = -1;
        _editingEdgeIndex = -1;
        _isDraggingEditPoint = false;
        _isDraggingEditPolygon = true;
        _editingPolygonDragOrigin = new MapPointDto { X = mapX, Y = mapY };
        _editingPolygonDragOriginPoints = _editingPolygon.Points
            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
            .ToList();
        _editingOriginalPoints ??= _editingPolygonDragOriginPoints
            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
            .ToList();
    }

    // Anchor-aware: when a title is attached to a feature via TargetFeatureId it follows
    // that feature's live position rather than its stored X/Y. Area titles use polygon centroid.
    private MapPointDto GetTitlePosition(TitleFeatureDto title)
    {
        if (title.TargetFeatureId.HasValue)
        {
            var targetId = title.TargetFeatureId.Value;
            var tree = _liveTrees.FirstOrDefault(candidate => candidate.Id == targetId);
            if (tree is not null)
            {
                return new MapPointDto { X = tree.X, Y = tree.Y };
            }

            var house = _liveHouses.FirstOrDefault(candidate => candidate.Id == targetId);
            if (house is not null)
            {
                return new MapPointDto { X = house.X, Y = house.Y };
            }

            var asset = _liveAssets.FirstOrDefault(candidate => candidate.Id == targetId);
            if (asset is not null)
            {
                return new MapPointDto { X = asset.X, Y = asset.Y };
            }
        }

        if (title.Points is not null && title.Points.Count >= 3)
        {
            return GetPolygonCentroid(title.Points);
        }

        return new MapPointDto { X = title.X, Y = title.Y };
    }

    private static void UpdatePointFeaturePosition(EditingPointFeature feature, float mapX, float mapY)
    {
        if (feature.Tree is not null)
        {
            feature.Tree.X = mapX;
            feature.Tree.Y = mapY;
            return;
        }

        if (feature.House is not null)
        {
            feature.House.X = mapX;
            feature.House.Y = mapY;
            return;
        }

        if (feature.Asset is not null)
        {
            feature.Asset.X = mapX;
            feature.Asset.Y = mapY;
            return;
        }

        if (feature.Character is not null)
        {
            feature.Character.X = mapX;
            feature.Character.Y = mapY;
        }
    }

    private int FindPointIndex(AreaPolygonDto polygon, float mapX, float mapY, float threshold)
    {
        if (polygon.Points.Count == 0)
        {
            return -1;
        }

        var thresholdSquared = threshold * threshold;
        var bestIndex = -1;
        var bestDistance = float.MaxValue;

        for (var i = 0; i < polygon.Points.Count; i += 1)
        {
            var point = polygon.Points[i];
            var dx = point.X - mapX;
            var dy = point.Y - mapY;
            var distance = (dx * dx) + (dy * dy);
            if (distance <= thresholdSquared && distance < bestDistance)
            {
                bestDistance = distance;
                bestIndex = i;
            }
        }

        return bestIndex;
    }

    private int FindEdgeIndex(AreaPolygonDto polygon, float mapX, float mapY, float threshold)
    {
        if (polygon.Points.Count < 2)
        {
            return -1;
        }

        var thresholdSquared = threshold * threshold;
        var bestIndex = -1;
        var bestDistance = float.MaxValue;

        for (var i = 0; i < polygon.Points.Count; i += 1)
        {
            var j = (i + 1) % polygon.Points.Count;
            var closest = GetClosestPointOnSegment(polygon.Points[i], polygon.Points[j], mapX, mapY);
            var dx = closest.X - mapX;
            var dy = closest.Y - mapY;
            var distance = (dx * dx) + (dy * dy);
            if (distance <= thresholdSquared && distance < bestDistance)
            {
                bestDistance = distance;
                bestIndex = i;
            }
        }

        return bestIndex;
    }

    private static MapPointDto GetClosestPointOnSegment(AreaPolygonDto polygon, int edgeIndex, float mapX, float mapY)
    {
        var start = polygon.Points[edgeIndex];
        var end = polygon.Points[(edgeIndex + 1) % polygon.Points.Count];
        return GetClosestPointOnSegment(start, end, mapX, mapY);
    }

    private static MapPointDto GetClosestPointOnSegment(MapPointDto start, MapPointDto end, float mapX, float mapY)
    {
        var dx = end.X - start.X;
        var dy = end.Y - start.Y;
        var lengthSquared = (dx * dx) + (dy * dy);
        if (lengthSquared <= float.Epsilon)
        {
            return new MapPointDto { X = start.X, Y = start.Y };
        }

        var t = ((mapX - start.X) * dx + (mapY - start.Y) * dy) / lengthSquared;
        t = Math.Clamp(t, 0f, 1f);
        return new MapPointDto { X = start.X + (t * dx), Y = start.Y + (t * dy) };
    }

    // Scales by CSS pixel ratio and zoom so the hit zone feels constant in screen pixels
    // regardless of canvas scaling or zoom level.
    private float GetEditHitRadius()
    {
        var scale = (GetCanvasScaleX() + GetCanvasScaleY()) / 2f;
        return (20f * scale) / _zoom;
    }

    private float GetBrushSpacing()
    {
        var normalized = (_brushTightness - 1f) / 9f;
        var factor = BrushMaxSpacing - ((BrushMaxSpacing - BrushMinSpacing) * normalized);
        return factor * GetPlacementFootprintMeters();
    }

    private float GetBrushRadius()
    {
        var normalized = (_brushSize - 1f) / 9f;
        return (BrushMinRadius + ((BrushMaxRadius - BrushMinRadius) * normalized)) / _zoom;
    }

    // Footprint width (meters) of what the brush/polygon fill is placing, including its size multiplier.
    private float GetPlacementFootprintMeters()
    {
        var typeId = GetAssetTypeId(_placementType);
        var entry = typeId is null ? null : AssetCatalog.Resolve(typeId, GetStyleForPlacement(_placementType));
        var width = entry?.Size?.Width ?? 10f;
        return MathF.Max(0.5f, width * GetPointSizeForPlacement(_placementType));
    }

    private float GetBrushStampSpacing()
    {
        var radius = GetBrushRadius();
        var spacing = GetBrushSpacing();
        return MathF.Max(spacing, radius * 0.55f);
    }

    private float GetPolygonSpacing()
    {
        var normalized = (_polygonDensity - 1f) / 9f;
        var factor = PolygonMaxSpacing - ((PolygonMaxSpacing - PolygonMinSpacing) * normalized);
        return factor * GetPlacementFootprintMeters();
    }

    // Returns false when nothing was placed. Ground steeper than the cliff angle is skipped
    // (pass terrain when placing many at once, to skip looking it up for each).
    private bool PlacePointFeature(float mapX, float mapY, ElevationModel? terrain = null)
    {
        if (!IsPointPlacement(_placementType))
        {
            return false;
        }

        if ((terrain ?? CurrentElevation).IsCliff(mapX, mapY))
        {
            return false;
        }

        EnsureAreaLayers();
        var layerIndex = _activeAreaLayer?.LayerIndex ?? 0;
        _lastX = mapX;
        _lastY = mapY;
        _hasLastPlacement = true;

        var selectedStyle = GetStyleForPlacement(_placementType);
        var selectedSize = GetPointSizeForPlacement(_placementType);
        if (_placementType == PlacementType.House)
        {
            _liveHouses.Add(new HouseFeatureDto
            {
                X = mapX,
                Y = mapY,
                HouseType = selectedStyle,
                LayerIndex = layerIndex,
                Size = selectedSize,
                AssetVersion = GetLatestAssetVersion("house", selectedStyle),
                Seed = NewSeed()
            });
        }
        else if (_placementType == PlacementType.Asset)
        {
            if (string.IsNullOrEmpty(_selectedAssetTypeId))
            {
                return false;
            }

            _liveAssets.Add(new AssetFeatureDto
            {
                X = mapX,
                Y = mapY,
                AssetType = _selectedAssetTypeId,
                Style = selectedStyle,
                Variant = "default",
                LayerIndex = layerIndex,
                Size = selectedSize,
                AssetVersion = GetLatestAssetVersion(_selectedAssetTypeId, selectedStyle),
                Seed = NewSeed()
            });
        }
        else if (_placementType == PlacementType.Character)
        {
            _liveCharacters.Add(new CharacterFeatureDto
            {
                X = mapX,
                Y = mapY,
                CharacterType = selectedStyle,
                AssetVersion = GetLatestAssetVersion("character", selectedStyle),
                LayerIndex = layerIndex,
                Name = string.Empty,
                Background = string.Empty,
                Occupation = string.Empty,
                Personality = string.Empty
            });
        }
        else
        {
            _liveTrees.Add(new TreeFeatureDto
            {
                X = mapX,
                Y = mapY,
                TreeType = selectedStyle,
                LayerIndex = layerIndex,
                Size = selectedSize,
                AssetVersion = GetLatestAssetVersion("tree", selectedStyle),
                Seed = NewSeed()
            });
        }

        return true;
    }

    // allowTargetSearch=true: tries to snap to a nearby tree/house and attach the title to it.
    // allowTargetSearch=false (polygon path): places a free-floating area title at the centroid.
    private async Task<bool> PlaceTitleAtPointAsync(
        float mapX,
        float mapY,
        bool allowTargetSearch = true,
        IReadOnlyList<MapPointDto>? polygonPoints = null)
    {
        int? targetId = null;

        if (allowTargetSearch)
        {
            var hitRadius = GetEditHitRadius();
            var target = FindPointFeatureAtPoint(mapX, mapY, hitRadius, EraserTarget.All, false, includeCharacters: false);
            if (target is null)
            {
                _statusMessage = "Click a tree or house to attach a title, or use Polygon for area titles.";
                return false;
            }

            var targetIdValue = target.Tree?.Id ?? target.House?.Id ?? target.Asset?.Id ?? 0;
            if (target.IsStaged || targetIdValue <= 0)
            {
                _statusMessage = "Save the feature before adding a title.";
                return false;
            }

            targetId = targetIdValue;
            var targetPosition = GetPointFeaturePosition(target);
            if (targetPosition is not null)
            {
                mapX = targetPosition.X;
                mapY = targetPosition.Y;
            }
        }

        var name = await PromptTitleNameAsync("New Title");
        if (name is null)
        {
            _statusMessage = "Title placement canceled.";
            return false;
        }

        var title = new TitleFeatureDto
        {
            X = mapX,
            Y = mapY,
            Name = name,
            TargetFeatureId = targetId,
            Size = _selectedTitleSize,
            Points = polygonPoints is null
                ? new List<MapPointDto>()
                : polygonPoints.Select(point => new MapPointDto { X = point.X, Y = point.Y }).ToList()
        };
        PushUndoState();
        _lastX = mapX;
        _lastY = mapY;
        _hasLastPlacement = true;
        _liveTitles.Add(title);
        _statusMessage = "Title placed (unsaved).";
        return true;
    }

    private async Task<string?> PromptTitleNameAsync(string initialName)
    {
        var result = await ShowPromptDialogAsync("Title Name", initialName);
        if (result is null)
            return null;

        return NormalizeTitleName(result);
    }

    private async Task<string?> PromptTitleRenameAsync(TitleFeatureDto title)
    {
        var result = await ShowPromptDialogAsync("Edit Title Name", title.Name);
        if (result is null)
            return null;

        return NormalizeTitleName(result);
    }

    // Signed area (shoelace formula), in square meters.
    private static float GetPolygonArea(IReadOnlyList<MapPointDto> points)
    {
        var sum = 0d;
        for (var i = 0; i < points.Count; i++)
        {
            var a = points[i];
            var b = points[(i + 1) % points.Count];
            sum += ((double)a.X * b.Y) - ((double)b.X * a.Y);
        }
        return (float)(sum / 2d);
    }

    // Grid-samples the bounding box at the current polygon density spacing, adds jitter,
    // then point-in-polygon tests each candidate before placing. Capped at PolygonMaxPoints.
    private int PlacePolygonPointFeatures(IReadOnlyList<MapPointDto> points)
    {
        if (points is null || points.Count < 3)
        {
            return 0;
        }

        var minX = points.Min(point => point.X);
        var maxX = points.Max(point => point.X);
        var minY = points.Min(point => point.Y);
        var maxY = points.Max(point => point.Y);
        if (maxX <= minX || maxY <= minY)
        {
            return 0;
        }

        var spacing = GetPolygonSpacing();
        if (spacing <= 0.5f)
        {
            spacing = 0.5f;
        }

        // A large area (in meters) would need more objects than the cap: widen the spacing so the capped
        // number covers the whole polygon evenly instead of filling its top rows, and so the candidate
        // grid over the bounding box stays a bounded size.
        var area = MathF.Abs(GetPolygonArea(points));
        if (area > 0f)
        {
            spacing = MathF.Max(spacing, MathF.Sqrt(area / PolygonMaxPoints));
        }
        spacing = MathF.Max(spacing, MathF.Sqrt((maxX - minX) * (maxY - minY) / (PolygonMaxPoints * 50f)));

        var polygon = new AreaPolygonDto
        {
            Points = points.Select(point => new MapPointDto { X = point.X, Y = point.Y }).ToList()
        };

        var jitter = spacing * 0.35f;
        var placed = 0;
        // Spots on a cliff are skipped silently.
        var terrain = CurrentElevation;

        if ((maxX - minX) < spacing && (maxY - minY) < spacing)
        {
            var centerX = (minX + maxX) / 2f;
            var centerY = (minY + maxY) / 2f;
            if (IsPointInPolygon(centerX, centerY, polygon))
            {
                return PlacePointFeature(centerX, centerY, terrain) ? 1 : 0;
            }
        }

        for (var y = minY; y <= maxY; y += spacing)
        {
            for (var x = minX; x <= maxX; x += spacing)
            {
                var candidateX = x + (float)((Random.Shared.NextDouble() * 2 - 1) * jitter);
                var candidateY = y + (float)((Random.Shared.NextDouble() * 2 - 1) * jitter);
                candidateX = Math.Clamp(candidateX, minX, maxX);
                candidateY = Math.Clamp(candidateY, minY, maxY);

                if (!IsPointInPolygon(candidateX, candidateY, polygon))
                {
                    continue;
                }

                if (!PlacePointFeature(candidateX, candidateY, terrain))
                {
                    continue;
                }

                placed += 1;

                if (placed >= PolygonMaxPoints)
                {
                    return placed;
                }
            }
        }

        return placed;
    }

    // Generates a roughly circular, organically shaped polygon centered on the current
    // viewport. Uses sine-wave radial perturbation + jitter, then smooths via SmoothClosedPolygon.
    private List<MapPointDto> BuildStarterLandMassPoints()
    {
        // Sized to what is on screen (the map is in meters and may be any size).
        var mapEdgePadding = 24f / _zoom;
        var maxAllowedRadius = MathF.Min((MapWidth * 0.5f) - mapEdgePadding, (MapHeight * 0.5f) - mapEdgePadding);
        if (maxAllowedRadius < 50f / _zoom)
        {
            return new List<MapPointDto>();
        }

        var visibleSpan = MathF.Min(CanvasWidth, CanvasHeight) / _zoom;
        var targetRadius = visibleSpan * (0.18f + (float)(Random.Shared.NextDouble() * 0.09f));
        targetRadius = MathF.Min(targetRadius, maxAllowedRadius);

        var viewCenter = GetViewportCenterMapPoint();
        var minCenterX = targetRadius + mapEdgePadding;
        var maxCenterX = MapWidth - targetRadius - mapEdgePadding;
        var minCenterY = targetRadius + mapEdgePadding;
        var maxCenterY = MapHeight - targetRadius - mapEdgePadding;

        var centerX = minCenterX <= maxCenterX ? Math.Clamp(viewCenter.X, minCenterX, maxCenterX) : (MapWidth * 0.5f);
        var centerY = minCenterY <= maxCenterY ? Math.Clamp(viewCenter.Y, minCenterY, maxCenterY) : (MapHeight * 0.5f);

        var vertexCount = Random.Shared.Next(22, 36);
        var angleStep = (2f * MathF.PI) / vertexCount;
        var phaseA = (float)(Random.Shared.NextDouble() * Math.PI * 2d);
        var phaseB = (float)(Random.Shared.NextDouble() * Math.PI * 2d);
        var waveA = 0.16f + (float)(Random.Shared.NextDouble() * 0.1d);
        var waveB = 0.06f + (float)(Random.Shared.NextDouble() * 0.07d);

        var points = new List<MapPointDto>(vertexCount);
        for (var i = 0; i < vertexCount; i += 1)
        {
            var baseAngle = i * angleStep;
            var angleJitter = ((float)Random.Shared.NextDouble() - 0.5f) * angleStep * 0.45f;
            var radialNoise = ((float)Random.Shared.NextDouble() - 0.5f) * 0.26f;
            var scale = 1f
                + (waveA * MathF.Sin((baseAngle * 2f) + phaseA))
                + (waveB * MathF.Sin((baseAngle * 5f) + phaseB))
                + radialNoise;
            scale = Math.Clamp(scale, 0.58f, 1.32f);

            var radius = targetRadius * scale;
            var angle = baseAngle + angleJitter;
            var x = Math.Clamp(centerX + (MathF.Cos(angle) * radius), mapEdgePadding, MapWidth - mapEdgePadding);
            var y = Math.Clamp(centerY + (MathF.Sin(angle) * radius), mapEdgePadding, MapHeight - mapEdgePadding);

            points.Add(new MapPointDto { X = x, Y = y });
        }

        return SmoothClosedPolygon(points);
    }

    // Single-pass Chaikin-style corner cutting: each edge ΓåÆ two points at 25% and 75%.
    private static List<MapPointDto> SmoothClosedPolygon(IReadOnlyList<MapPointDto> points)
    {
        if (points is null || points.Count < 3)
        {
            return points?.Select(point => new MapPointDto { X = point.X, Y = point.Y }).ToList() ?? new List<MapPointDto>();
        }

        var smoothed = new List<MapPointDto>(points.Count * 2);
        for (var i = 0; i < points.Count; i += 1)
        {
            var current = points[i];
            var next = points[(i + 1) % points.Count];
            smoothed.Add(new MapPointDto
            {
                X = (current.X * 0.75f) + (next.X * 0.25f),
                Y = (current.Y * 0.75f) + (next.Y * 0.25f)
            });
            smoothed.Add(new MapPointDto
            {
                X = (current.X * 0.25f) + (next.X * 0.75f),
                Y = (current.Y * 0.25f) + (next.Y * 0.75f)
            });
        }

        return smoothed;
    }

    // Subdivides each polygon edge into segments and perturbs mid-points perpendicularly
    // with deterministic pseudo-random noise (HashNoise01). Produces the rough coastline look.
    private static List<MapPointDto> BuildChaoticLandEdgePoints(IReadOnlyList<MapPointDto> points, float segmentLength, float amplitude)
    {
        if (points is null || points.Count < 3)
        {
            return points?.Select(point => new MapPointDto { X = point.X, Y = point.Y }).ToList() ?? new List<MapPointDto>();
        }

        var seed = points.Sum(point => (point.X * 0.13f) + (point.Y * 0.71f));
        var chaoticPoints = new List<MapPointDto>(points.Count * 2);

        for (var i = 0; i < points.Count; i += 1)
        {
            var current = points[i];
            var next = points[(i + 1) % points.Count];
            var dx = next.X - current.X;
            var dy = next.Y - current.Y;
            var length = MathF.Sqrt((dx * dx) + (dy * dy));
            if (!float.IsFinite(length) || length <= 0.001f)
            {
                chaoticPoints.Add(new MapPointDto { X = current.X, Y = current.Y });
                continue;
            }

            var steps = Math.Max(1, (int)MathF.Floor(length / segmentLength));
            var nx = -dy / length;
            var ny = dx / length;
            chaoticPoints.Add(new MapPointDto { X = current.X, Y = current.Y });

            for (var step = 1; step < steps; step += 1)
            {
                var t = step / (float)steps;
                var baseX = current.X + (dx * t);
                var baseY = current.Y + (dy * t);
                var noise = HashNoise01(seed + (i * 127.1f) + (step * 311.7f));
                var offset = ((noise * 2f) - 1f) * amplitude;
                chaoticPoints.Add(new MapPointDto
                {
                    X = baseX + (nx * offset),
                    Y = baseY + (ny * offset)
                });
            }
        }

        return chaoticPoints;
    }

    // Deterministic [0,1] pseudo-random via sin(x)*large-constant fractional part.
    private static float HashNoise01(float value)
    {
        var raw = MathF.Sin(value) * 10000f;
        return raw - MathF.Floor(raw);
    }

    private int PlaceBrushStamp(float centerX, float centerY)
    {
        var radius = GetBrushRadius();
        var spacing = GetBrushSpacing();
        // Spots on a cliff are skipped silently.
        var terrain = CurrentElevation;
        if (radius <= 0.1f || spacing <= 0.1f)
        {
            return PlacePointFeature(centerX, centerY, terrain) ? 1 : 0;
        }

        // Zoomed far out, the brush covers a huge area in meters: widen the spacing so the stamp's
        // capped number of objects spreads over the whole circle instead of bunching along its top edge.
        spacing = MathF.Max(spacing, radius * MathF.Sqrt(MathF.PI / BrushMaxPointsPerStamp));

        if (radius < spacing * 0.75f)
        {
            return PlacePointFeature(centerX, centerY, terrain) ? 1 : 0;
        }

        var radiusSquared = radius * radius;
        var jitter = spacing * 0.35f;
        var placed = 0;
        var centerPlaced = false;

        for (var y = -radius; y <= radius; y += spacing)
        {
            for (var x = -radius; x <= radius; x += spacing)
            {
                if ((x * x) + (y * y) > radiusSquared)
                {
                    continue;
                }

                var jx = (float)((Random.Shared.NextDouble() * 2 - 1) * jitter);
                var jy = (float)((Random.Shared.NextDouble() * 2 - 1) * jitter);
                var offsetX = x + jx;
                var offsetY = y + jy;
                if (!centerPlaced && (offsetX * offsetX) + (offsetY * offsetY) <= (spacing * spacing * 0.25f))
                {
                    offsetX = 0f;
                    offsetY = 0f;
                    centerPlaced = true;
                }

                var mapX = Math.Clamp(centerX + offsetX, 0f, MapWidth);
                var mapY = Math.Clamp(centerY + offsetY, 0f, MapHeight);
                if (PlacePointFeature(mapX, mapY, terrain))
                {
                    placed += 1;
                }

                if (placed >= BrushMaxPointsPerStamp)
                {
                    return placed;
                }
            }
        }

        if (!centerPlaced && PlacePointFeature(centerX, centerY, terrain))
        {
            placed += 1;
        }

        return placed;
    }

    // ── Brush Tool ────────────────────────────────────────────────────────────────

    private async Task StartBrushAsync(MouseEventArgs args)
    {
        if (!TryGetGroundPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        BeginUndoBatch(UndoBatchKind.Brush);
        PushUndoState();
        _isBrushing = true;
        _hasBrushCursor = true;
        _brushCursorX = mapX;
        _brushCursorY = mapY;
        _brushLastX = mapX;
        _brushLastY = mapY;
        _brushStrokeCount = 0;
        _brushStrokeCount += PlaceBrushStamp(mapX, mapY);
        _statusMessage = "Brushing features...";
        await DrawAsync();
    }

    private async Task ContinueBrushAsync(MouseEventArgs args)
    {
        if (!TryGetGroundPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        _hasBrushCursor = true;
        _brushCursorX = mapX;
        _brushCursorY = mapY;
        var spacing = GetBrushStampSpacing();
        var dx = mapX - _brushLastX;
        var dy = mapY - _brushLastY;
        var distance = MathF.Sqrt((dx * dx) + (dy * dy));
        if (distance < spacing)
        {
            await DrawAsync();
            return;
        }

        var steps = Math.Max(1, (int)MathF.Floor(distance / spacing));
        var stepX = (dx / distance) * spacing;
        var stepY = (dy / distance) * spacing;

        for (var i = 0; i < steps; i += 1)
        {
            _brushLastX += stepX;
            _brushLastY += stepY;
            _brushStrokeCount += PlaceBrushStamp(_brushLastX, _brushLastY);
        }

        await DrawAsync();
    }

    // ── Geometry Utilities ────────────────────────────────────────────────────────

    // Ray-casting: counts edge crossings along a horizontal ray from (x,y) to +∞.
    // Odd count = inside.
    private static bool IsPointInPolygon(float x, float y, AreaPolygonDto polygon)
    {
        var inside = false;
        var points = polygon.Points;
        for (var i = 0; i < points.Count; i += 1)
        {
            var j = (i == 0) ? points.Count - 1 : i - 1;
            var xi = points[i].X;
            var yi = points[i].Y;
            var xj = points[j].X;
            var yj = points[j].Y;
            var intersect = ((yi > y) != (yj > y))
                && (x < ((xj - xi) * (y - yi) / (yj - yi + float.Epsilon) + xi));
            if (intersect)
            {
                inside = !inside;
            }
        }

        return inside;
    }

    // Shoelace formula for the true weighted centroid; falls back to arithmetic mean
    // if area Γëê 0 (degenerate or self-intersecting polygon).
    private static MapPointDto GetPolygonCentroid(IReadOnlyList<MapPointDto> points)
    {
        if (points is null || points.Count == 0)
        {
            return new MapPointDto();
        }

        if (points.Count == 1)
        {
            return new MapPointDto { X = points[0].X, Y = points[0].Y };
        }

        float area = 0f;
        float cx = 0f;
        float cy = 0f;

        for (var i = 0; i < points.Count; i += 1)
        {
            var j = (i + 1) % points.Count;
            var p1 = points[i];
            var p2 = points[j];
            var cross = (p1.X * p2.Y) - (p2.X * p1.Y);
            area += cross;
            cx += (p1.X + p2.X) * cross;
            cy += (p1.Y + p2.Y) * cross;
        }

        area *= 0.5f;
        if (MathF.Abs(area) < 0.001f)
        {
            var avgX = points.Average(point => point.X);
            var avgY = points.Average(point => point.Y);
            return new MapPointDto { X = avgX, Y = avgY };
        }

        var factor = 1f / (6f * area);
        return new MapPointDto { X = cx * factor, Y = cy * factor };
    }

    // Assembles the full snapshot passed to the JS canvas renderer on every visual update.
    // For export, the caller zeroes the ViewState and strips edit/preview overlays.
    private MapRenderStateDto BuildRenderState()
    {
        var pointFeatures = new List<MapPointFeatureDto>();
        var titleFeatures = new List<MapTitleFeatureDto>();

        foreach (var tree in _liveTrees)
        {
            pointFeatures.Add(new MapPointFeatureDto
            {
                FeatureType = "Tree",
                X = tree.X,
                Y = tree.Y,
                StyleKey = tree.TreeType,
                AssetVersion = tree.AssetVersion,
                IsStaged = tree.Id == 0,
                Size = NormalizePointSize(tree.Size),
                Rotation = tree.Rotation,
                MirrorX = tree.MirrorX,
                Seed = tree.Seed
            });
        }

        foreach (var house in _liveHouses)
        {
            pointFeatures.Add(new MapPointFeatureDto
            {
                FeatureType = "House",
                X = house.X,
                Y = house.Y,
                StyleKey = house.HouseType,
                AssetVersion = house.AssetVersion,
                IsStaged = house.Id == 0,
                Size = NormalizePointSize(house.Size),
                Rotation = house.Rotation,
                MirrorX = house.MirrorX,
                Seed = house.Seed
            });
        }

        foreach (var asset in _liveAssets)
        {
            pointFeatures.Add(ToRenderFeature(asset, asset.Id == 0));
        }

        foreach (var character in _liveCharacters)
        {
            pointFeatures.Add(new MapPointFeatureDto
            {
                FeatureType = "Character",
                X = character.X,
                Y = character.Y,
                StyleKey = character.CharacterType,
                AssetVersion = character.AssetVersion,
                IsStaged = character.Id == 0,
                Size = 1f
            });
        }

        foreach (var title in _liveTitles)
        {
            var position = GetTitlePosition(title);
            titleFeatures.Add(new MapTitleFeatureDto
            {
                Id = title.Id,
                Name = title.Name,
                X = position.X,
                Y = position.Y,
                IsStaged = title.Id == 0,
                Size = NormalizeTitleSize(title.Size),
                Points = title.Points
                    .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                    .ToList()
            });
        }

        return new MapRenderStateDto
        {
            PointFeatures = pointFeatures,
            TitleFeatures = titleFeatures,
            AreaLayers = _areaLayers
                .OrderBy(layer => layer.LayerIndex)
                .ToList(),
            // Elevation regions travel with the other areas; the renderer builds the ground from them.
            AreaPolygons = _liveWaterPolygons
                .Concat(_liveLandPolygons)
                .Concat(_liveElevationPolygons)
                .OrderBy(polygon => polygon.LayerIndex)
                .ToList(),
            ActivePolygon = _activePolygonPoints.Count >= 1
                ? new AreaPolygonDto
                {
                    FeatureType = _activeTool == MapToolType.Elevation
                        ? ElevationRules.FeatureType
                        : IsTitlePlacement(_placementType)
                        ? "Title"
                        : IsPointPlacement(_placementType)
                            ? _placementType.ToString()
                            : GetAreaPlacementFeatureType(),
                    LayerIndex = _activeAreaLayer?.LayerIndex ?? 0,
                    UseCurves = _useWaterCurves,
                    Points = _activePolygonPoints
                        .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                        .ToList()
                }
                : null,
            EditPolygon = _editingPolygon is null
                ? null
                : new AreaPolygonDto
                {
                    Id = _editingPolygon.Id,
                    FeatureType = _editingPolygon.FeatureType,
                    LayerIndex = _editingPolygon.LayerIndex,
                    Points = _editingPolygon.Points
                        .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                        .ToList()
                },
            EditElevationBase = IsEditingElevation ? _editingElevationBase : null,
            ShowElevationOutlines = _activeTool is MapToolType.Edit or MapToolType.Elevation,
            SelectedElevationId = IsEditingElevation && _editingPolygon!.Id > 0 ? _editingPolygon.Id : null,
            EditPointFeature = _editingPointFeature is null || _isPointFeatureEditorOpen
                ? null
                : _editingPointFeature.Tree is not null
                    ? new MapPointFeatureDto
                    {
                        FeatureType = "Tree",
                        X = _editingPointFeature.Tree.X,
                        Y = _editingPointFeature.Tree.Y,
                        StyleKey = _editingPointFeature.Tree.TreeType,
                        IsStaged = _editingPointFeature.IsStaged,
                        Size = NormalizePointSize(_editingPointFeature.Tree.Size)
                    }
                    : _editingPointFeature.House is not null
                        ? new MapPointFeatureDto
                        {
                            FeatureType = "House",
                            X = _editingPointFeature.House.X,
                            Y = _editingPointFeature.House.Y,
                            StyleKey = _editingPointFeature.House.HouseType,
                            IsStaged = _editingPointFeature.IsStaged,
                            Size = NormalizePointSize(_editingPointFeature.House.Size)
                        }
                        : _editingPointFeature.Asset is not null
                            ? ToRenderFeature(_editingPointFeature.Asset, _editingPointFeature.IsStaged)
                        : _editingPointFeature.Character is not null
                            ? new MapPointFeatureDto
                            {
                                FeatureType = "Character",
                                X = _editingPointFeature.Character.X,
                                Y = _editingPointFeature.Character.Y,
                                StyleKey = _editingPointFeature.Character.CharacterType,
                                IsStaged = _editingPointFeature.IsStaged,
                                Size = 1f
                            }
                        : null,
            EditPolygonPointIndex = _editingPointIndex >= 0 ? _editingPointIndex : null,
            EditPolygonEdgeIndex = _editingEdgeIndex >= 0 ? _editingEdgeIndex : null,
            EditPolygonCenterActive = _isDraggingEditPolygon,
            BrushPreview = _activeTool == MapToolType.Brush && _hasBrushCursor
                ? new BrushPreviewDto
                {
                    X = _brushCursorX,
                    Y = _brushCursorY,
                    Radius = GetBrushRadius(),
                    IsActive = _isBrushing
                }
                : null,
            ViewState = new MapViewStateDto
            {
                ViewX = _viewX,
                ViewY = _viewY,
                Zoom = _zoom,
                MapWidth = MapWidth,
                MapHeight = MapHeight
            },
            ShowGrid = _showGrid,
            BackgroundColor = _backgroundColor,
            MapStyle = _mapStyle,
            ElevationDisplay = _elevationDisplay
        };
    }

    private static MapPointFeatureDto ToRenderFeature(AssetFeatureDto asset, bool isStaged) => new()
    {
        FeatureType = "Asset",
        AssetType = asset.AssetType,
        X = asset.X,
        Y = asset.Y,
        StyleKey = asset.Style,
        Variant = asset.Variant,
        AssetVersion = asset.AssetVersion,
        IsStaged = isStaged,
        Size = NormalizePointSize(asset.Size),
        Rotation = asset.Rotation,
        MirrorX = asset.MirrorX,
        Seed = asset.Seed
    };

    private enum PlacementType
    {
        Tree,
        House,
        Character,
        Title,
        Land,
        Water,
        // Any registry asset type without a built-in feature; the type is _selectedAssetTypeId.
        Asset
    }

    private enum EraserTarget
    {
        All,
        Tree,
        House,
        Character,
        Land,
        Water,
        Asset,
        Elevation
    }

    private enum MapToolType
    {
        Pointer,
        Point,
        Brush,
        Polygon,
        Elevation,
        Eraser,
        Edit,
        Duplicate,
        Undo,
        Redo
    }

    private enum UndoBatchKind
    {
        None,
        Brush,
        Eraser,
        Edit
    }

    // Baseline state captured after every save; ComputeDiff diffs the live lists against this.
    // Not the same as UndoState — LiveMapSnapshot includes characters and map settings.
    private sealed class LiveMapSnapshot
    {
        public List<TreeFeatureDto> Trees { get; init; } = new();
        public List<HouseFeatureDto> Houses { get; init; } = new();
        public List<AssetFeatureDto> Assets { get; init; } = new();
        public List<CharacterFeatureDto> Characters { get; init; } = new();
        public List<TitleFeatureDto> Titles { get; init; } = new();
        public List<AreaPolygonDto> WaterPolygons { get; init; } = new();
        public List<AreaPolygonDto> LandPolygons { get; init; } = new();
        public List<AreaPolygonDto> ElevationPolygons { get; init; } = new();
        public ElevationDisplayDto ElevationDisplay { get; init; } = new();
        public string BackgroundColor { get; init; } = "#b8d4e8";
        public bool ShowGrid { get; init; } = true;
        public string MapStyle { get; init; } = "FullColor";
        public float MapWidth { get; init; } = 2000f;
        public float MapHeight { get; init; } = 1200f;
    }

    // Characters are intentionally absent — their field edits commit in-place and are not
    // reversible mid-session via undo.
    private sealed class UndoState
    {
        public List<TreeFeatureDto> Trees { get; init; } = new();
        public List<HouseFeatureDto> Houses { get; init; } = new();
        public List<AssetFeatureDto> Assets { get; init; } = new();
        public List<TitleFeatureDto> Titles { get; init; } = new();
        public List<AreaPolygonDto> WaterPolygons { get; init; } = new();
        public List<AreaPolygonDto> LandPolygons { get; init; } = new();
        public List<AreaPolygonDto> ElevationPolygons { get; init; } = new();
        public List<AreaLayerDto> AreaLayers { get; init; } = new();
        public string? ActiveAreaLayerKey { get; init; }
        public int? ActiveAreaLayerIndex { get; init; }
        public float LastX { get; init; }
        public float LastY { get; init; }
        public bool HasLastPlacement { get; init; }
    }

    private sealed class EditingPointFeature
    {
        public TreeFeatureDto? Tree { get; init; }
        public HouseFeatureDto? House { get; init; }
        public AssetFeatureDto? Asset { get; init; }
        public CharacterFeatureDto? Character { get; init; }
        public bool IsStaged { get; init; }
    }

    private sealed class EditingTitleFeature
    {
        public TitleFeatureDto Title { get; init; } = new();
        public bool IsStaged { get; init; }
    }

    // MapX/MapY = position on the actual map (used to seed layout); X/Y = position in the tree SVG.
    private sealed class RelationshipTreeNode
    {
        public int FeatureId { get; init; }
        public string FeatureType { get; init; } = string.Empty;
        public string Label { get; init; } = string.Empty;
        public bool IsCharacter { get; init; }
        public CharacterFeatureDto? Character { get; init; }
        public float MapX { get; init; }
        public float MapY { get; init; }
        public float X { get; set; }
        public float Y { get; set; }
    }

    private sealed class RelationshipTreeDirectedEdge
    {
        public int SourceId { get; init; }
        public int TargetId { get; init; }
        public List<string> RelationshipTypes { get; init; } = new();
        public string Description { get; init; } = string.Empty;
    }

    // Multiple directed edges between the same pair of nodes are merged into one here.
    // AToB and BToA may each have multiple relationship types if there were multiple relationships.
    private sealed class RelationshipTreeMergedEdge
    {
        public int NodeAId { get; init; }
        public int NodeBId { get; init; }
        public RelationshipTreeDirectedEdge? AToB { get; set; }
        public RelationshipTreeDirectedEdge? BToA { get; set; }
    }

    private sealed record ToolDefinition(MapToolType Tool, string Label, string Description, bool IsImplemented);
    private sealed record PlacementDefinition(PlacementType PlacementType, string Label, string ImageUrl);
    private sealed record EraserTargetDefinition(EraserTarget Target, string Label);
    private sealed record FeatureStyleDefinition(PlacementType PlacementType, string MenuLabel, IReadOnlyList<string> Styles);
    private sealed record RelationshipTargetSelection(int TargetId, bool IsCharacter);
    private sealed record CanvasClientSize(float Width, float Height);
    private sealed record SvgScreenScale(float ScaleX, float ScaleY);

    // ── Dialog state classes ──────────────────────────────────
    private sealed class ConfirmDialogState
    {
        public bool IsOpen { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Message { get; set; } = string.Empty;
        public TaskCompletionSource<bool>? Tcs { get; set; }
    }

    private sealed class PromptDialogState
    {
        public bool IsOpen { get; set; }
        public string Title { get; set; } = string.Empty;
        public string Value { get; set; } = string.Empty;
        public TaskCompletionSource<string?>? Tcs { get; set; }
    }

    // ── Dialog helpers ────────────────────────────────────────
    // Both dialogs use a TaskCompletionSource so callers can await the result directly
    // without callback indirection. The TCS is resolved by the confirm/cancel buttons.
    private Task<bool> ShowConfirmDialogAsync(string title, string message)
    {
        _confirmDialog.Title = title;
        _confirmDialog.Message = message;
        _confirmDialog.Tcs = new TaskCompletionSource<bool>();
        _confirmDialog.IsOpen = true;
        StateHasChanged();
        return _confirmDialog.Tcs.Task;
    }

    private void ConfirmDialogConfirm()
    {
        var tcs = _confirmDialog.Tcs;
        _confirmDialog.IsOpen = false;
        _confirmDialog.Tcs = null;
        tcs?.TrySetResult(true);
    }

    private void ConfirmDialogCancel()
    {
        var tcs = _confirmDialog.Tcs;
        _confirmDialog.IsOpen = false;
        _confirmDialog.Tcs = null;
        tcs?.TrySetResult(false);
    }

    private async Task<string?> ShowPromptDialogAsync(string title, string initialValue)
    {
        _promptDialog.Title = title;
        _promptDialog.Value = initialValue;
        _promptDialog.Tcs = new TaskCompletionSource<string?>();
        _promptDialog.IsOpen = true;
        StateHasChanged();
        await Task.Yield(); // let Blazor render before we focus
        try { await JS.InvokeVoidAsync("inkAndRealmDemo.focusElement", _promptDialogInputRef); } catch { }
        return await _promptDialog.Tcs.Task;
    }

    private void PromptDialogConfirm()
    {
        var tcs = _promptDialog.Tcs;
        var value = _promptDialog.Value;
        _promptDialog.IsOpen = false;
        _promptDialog.Tcs = null;
        tcs?.TrySetResult(value);
    }

    private void PromptDialogCancel()
    {
        var tcs = _promptDialog.Tcs;
        _promptDialog.IsOpen = false;
        _promptDialog.Tcs = null;
        tcs?.TrySetResult(null);
    }

    private void PromptDialogKeyDown(KeyboardEventArgs e)
    {
        if (e.Key == "Enter")
            PromptDialogConfirm();
        else if (e.Key == "Escape")
            PromptDialogCancel();
    }
}
