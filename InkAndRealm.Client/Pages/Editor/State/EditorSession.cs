namespace InkAndRealm.Client.Pages.Editor.State;

public enum ToolKind
{
    Select,
    Place,
    Scatter,
    Erase,
    Elevation,
    ElevationEdit,
    Title
}

public enum PanelKind
{
    None,
    Object,
    Character,
    Title,
    Elevation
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
    public bool ElevationLasso { get; set; }

    public float TitleSize { get; set; } = 1f;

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
