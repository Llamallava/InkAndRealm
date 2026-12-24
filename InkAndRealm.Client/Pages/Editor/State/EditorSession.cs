namespace InkAndRealm.Client.Pages.Editor.State;

public enum ToolKind
{
    Select,
    Place,
    Scatter,
    Erase,
    Elevation,
    ElevationEdit,
    Title,
    Pin,
    Land,
    Biome,
    River,
    Structure
}

public enum RegionShape
{
    Brush,
    Lasso,
    Fill
}

public enum StructureDrawMode
{
    Line,
    Rectangle,
    Circle
}

public enum PanelKind
{
    None,
    Object,
    Character,
    Title,
    Elevation,
    River,
    Structure
}

public enum EraseTarget
{
    Everything,
    SameAsLibrary,
    Objects,
    Characters
}

// UI state of the editor: never part of the document, never saved with the map
// (refactor-plan.md, section D). Refers to entities by Guid only.
public sealed class EditorSession
{
    public ToolKind Tool { get; set; } = ToolKind.Select;

    // What the library has selected for placing: a registry type and style.
    public string PlaceType { get; set; } = "tree";
    public string PlaceStyle { get; set; } = "oak";
    public Dictionary<string, string> RememberedStyles { get; } = new(StringComparer.OrdinalIgnoreCase);

    public float PlaceSize { get; set; } = 1f;
    public int BrushSizePx { get; set; } = 70;
    public int Density { get; set; } = 6;
    public EraseTarget EraseTarget { get; set; } = EraseTarget.Everything;

    public float NewElevationHeight { get; set; } = 20f;
    public float NewElevationAngle { get; set; } = 45f;
    public string? NewElevationWallStyle { get; set; }
    // Preset id (Shared/Elevation/SlopeProfile.Presets) for the edge shape of new regions.
    public string NewElevationProfile { get; set; } = "even";
    public bool ElevationLasso { get; set; }

    public float TitleSize { get; set; } = 1f;

    // Land & water and biome painting. Their brush is its own size (screen px radius), so a fine
    // coastline brush doesn't shrink the scatter brush; it goes much smaller.
    public const int MinRegionBrushPx = 2;
    public const int MaxRegionBrushPx = 320;
    public int RegionBrushPx { get; set; } = 40;
    public RegionShape LandShape { get; set; } = RegionShape.Brush;
    public bool PaintWater { get; set; }
    public RegionShape BiomeShape { get; set; } = RegionShape.Brush;
    public string BiomeStyle { get; set; } = "forest";
    // The biome strokes paint into; null starts a new one on the next stroke.
    public Guid? BiomeTargetId { get; set; }
    // The id the next new biome gets (the canvas paints into it before it exists).
    public Guid NextBiomeId { get; set; } = Guid.NewGuid();

    // Rivers: the mouth width of a new river in screen px, and the river being edited.
    public int RiverWidthPx { get; set; } = 10;
    public Guid? EditingRiverId { get; set; }
    public int? EditingRiverVertex { get; set; }

    // Walls and fences: the style and size new ones get, how they are drawn (line, rectangle,
    // circle), the node kind put at each corner drawn, the node kind clicks place (none: drawing),
    // and the structure being edited with its chosen corner or run.
    public string StructureStyle { get; set; } = "castle-wall";
    public Dictionary<string, (float Height, float Thickness)> StructureSizes { get; } = new(StringComparer.OrdinalIgnoreCase);
    public StructureDrawMode StructureMode { get; set; } = StructureDrawMode.Line;
    public string? StructureCorners { get; set; }
    public string? StructurePlace { get; set; }
    public Guid? EditingStructureId { get; set; }
    public int? EditingStructureVertex { get; set; }
    public int? EditingStructureSegment { get; set; }

    public HashSet<Guid> Selection { get; } = new();
    public Guid? ActiveLayerId { get; set; }

    public PanelKind Panel { get; set; }
    public Guid? PanelId { get; set; }

    // The elevation region being edited (ElevationEdit tool).
    public Guid? EditingRegionId { get; set; }
    public int? EditingVertex { get; set; }

    // Characters: the relationship being added, or a click on the map choosing its target.
    public Guid? PickingRelationshipFor { get; set; }

    public bool LibraryCollapsed { get; set; }
    // The Asset library dialog, open on this group (AssetGroups); null when closed.
    public string? AssetBrowserGroup { get; set; }
    public bool LayersCollapsed { get; set; }
    public HashSet<Guid> ExpandedLayers { get; } = new();

    public float Zoom { get; set; } = 1f;
    public float ViewWidthMeters { get; set; }

    public string? StatusMessage { get; set; }
    public int StatusVersion { get; set; }

    public void OpenPanel(PanelKind kind, Guid id)
    {
        Panel = kind;
        PanelId = id;
    }

    public void ClosePanel()
    {
        Panel = PanelKind.None;
        PanelId = null;
    }
}
