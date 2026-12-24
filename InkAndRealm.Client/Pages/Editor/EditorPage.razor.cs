using System.Text.Json;
using InkAndRealm.Client.Assets;
using InkAndRealm.Client.Pages.Editor.Services;
using InkAndRealm.Client.Pages.Editor.State;
using InkAndRealm.Client.Pages.Editor.Tools;
using InkAndRealm.Client.Services;
using InkAndRealm.Client.State;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Routing;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Pages.Editor;

// The map editor (refactor-plan.md, sections D and I). This page owns the lifetime of one open map:
// it loads the snapshot, builds the EditorContext, connects the canvas and autosave, and routes
// canvas intents to the active tool. Everything else is in the components under Components/.
public partial class EditorPage : IAsyncDisposable
{
    [Parameter] public Guid MapId { get; set; }

    [Inject] private MapsApi Api { get; set; } = null!;
    [Inject] private AssetCatalog Catalog { get; set; } = null!;
    [Inject] private AssetShelf Shelf { get; set; } = null!;
    [Inject] private UserState User { get; set; } = null!;
    [Inject] private AuthTokenStore Tokens { get; set; } = null!;
    [Inject] private IJSRuntime JS { get; set; } = null!;
    [Inject] private NavigationManager Navigation { get; set; } = null!;

    private ElementReference _host;
    private EditorContext? _ctx;
    private SceneBridge? _bridge;
    private SaveService? _save;
    private DotNetObjectReference<SaveService>? _saveRef;
    private IJSObjectReference? _saveHooks;
    private byte[]? _pendingSnapshot;
    private bool _canvasReady;
    private string? _loadError;
    private bool _notSignedIn;
    private Guid _loadedMapId;
    private bool _disposed;
    private readonly Dictionary<ToolKind, IEditorTool> _tools = new();
    private IEditorTool? _tool;

    // Dialogs and menus.
    private bool _mapSettingsOpen;
    private bool _styleOpen;
    private bool _shareOpen;
    private bool _exportOpen;
    private bool _treeOpen;
    private ConfirmRequest? _confirm;
    private RelationshipDraft? _relationshipDraft;
    private bool _renamingMap;
    private bool _focusMapName;
    private string _mapNameInput = string.Empty;

    private EditorSession? Session => _ctx?.Session;
    private MapDocument? Doc => _ctx?.Document;

    protected override async Task OnParametersSetAsync()
    {
        if (_loadedMapId == MapId && (_ctx is not null || _loadError is not null)) return;
        await TearDownAsync();
        _loadedMapId = MapId;
        _loadError = null;
        _notSignedIn = false;
        await LoadAsync();
    }

    private async Task LoadAsync()
    {
        await User.InitializeAsync();
        if (User.CurrentUser is null)
        {
            _notSignedIn = true;
            return;
        }

        byte[] bytes;
        MapSnapshot? snapshot;
        try
        {
            var registry = Catalog.EnsureLoadedAsync();
            var shelf = Shelf.LoadAsync(User.CurrentUser.UserId);
            bytes = await Api.GetSnapshotBytesAsync(MapId);
            snapshot = await SnapshotReader.ReadAsync(JS, bytes);
            await registry;
            await shelf;
        }
        catch (ApiException ex)
        {
            _loadError = ex.Status switch
            {
                System.Net.HttpStatusCode.NotFound => "This map doesn't exist, or it isn't yours.",
                System.Net.HttpStatusCode.Unauthorized => "Sign in again to open this map.",
                _ => $"The map couldn't be loaded ({(int)ex.Status})."
            };
            return;
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            _loadError = "The map couldn't be loaded. Check your connection and try again.";
            Console.Error.WriteLine(ex);
            return;
        }

        if (snapshot?.Settings is null)
        {
            _loadError = "The map couldn't be read.";
            return;
        }

        _bridge = new SceneBridge(JS);
        var document = snapshot.ToDocument();
        _ctx = new EditorContext(document, snapshot.Revision, snapshot.Access != MapAccess.Owner, Catalog, Shelf, _bridge);
        _ctx.UiChanged += OnUiChanged;
        _mapNameInput = document.Settings.Name;
        PickDefaultPlacement();

        _tools[ToolKind.Select] = new SelectTool(_ctx);
        _tools[ToolKind.Place] = new PlaceTool(_ctx);
        _tools[ToolKind.Scatter] = new ScatterTool(_ctx);
        _tools[ToolKind.Erase] = new EraseTool(_ctx);
        _tools[ToolKind.Elevation] = new ElevationTool(_ctx);
        _tools[ToolKind.ElevationEdit] = new ElevationEditTool(_ctx);
        _tools[ToolKind.Title] = new TitleTool(_ctx);
        _tools[ToolKind.Pin] = new TitleTool(_ctx, pin: true);
        _tools[ToolKind.Land] = new LandTool(_ctx);
        _tools[ToolKind.Biome] = new BiomeTool(_ctx);
        _tools[ToolKind.River] = new RiverTool(_ctx);
        _tools[ToolKind.Structure] = new StructureTool(_ctx);

        if (!_ctx.ReadOnly)
        {
            _save = new SaveService(Api, Tokens);
            _save.Attach(MapId, snapshot.Revision, document, _ctx.Tracker);
            _save.StateChanged += OnUiChanged;
        }

        _pendingSnapshot = bytes;
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (_focusMapName && _renamingMap && _bridge is not null && !_disposed)
        {
            // autofocus does nothing on an element Blazor inserts later.
            _focusMapName = false;
            try { await _bridge.SelectTextAsync("editor-map-name"); } catch (JSException) { }
        }
        if (_ctx is null || _bridge is null || _pendingSnapshot is null || _canvasReady || _disposed) return;
        var bytes = _pendingSnapshot;
        _pendingSnapshot = null;
        try
        {
            await _bridge.InitAsync(_host, new SceneBridge.Options { ReadOnly = _ctx.ReadOnly }, HandleIntentAsync);
            await _bridge.LoadAsync(bytes, _ctx.Document);
            if (_save is not null)
            {
                _saveRef = DotNetObjectReference.Create(_save);
                _saveHooks = await _bridge.InstallSaveHooksAsync(_saveRef);
            }
        }
        catch (JSException ex)
        {
            _loadError = "The map canvas couldn't start in this browser.";
            Console.Error.WriteLine(ex);
            StateHasChanged();
            return;
        }

        _canvasReady = true;
        SetTool(ToolKind.Select);
        _bridge.Focus();
        StateHasChanged();
    }

    private void OnUiChanged() => _ = InvokeAsync(StateHasChanged);

    // ---- Tools ----------------------------------------------------------------------

    private void SetTool(ToolKind kind)
    {
        if (_ctx is null) return;
        if (_ctx.ReadOnly) kind = ToolKind.Select;
        _ctx.CommitLive();
        // Land & water and Biomes keep their options in the Library panel: show it when switching to them.
        if (kind is ToolKind.Land or ToolKind.Biome && _ctx.Session.Tool != kind) _ctx.Session.LibraryCollapsed = false;
        if (_tool is not null && _tool.Kind != kind) _tool.Deactivate();
        _ctx.Session.Tool = kind;
        _ctx.Session.PickingRelationshipFor = null;
        _tool = _tools[kind];
        if (kind is not (ToolKind.Select or ToolKind.ElevationEdit) && _ctx.Session.Panel is PanelKind.Elevation)
        {
            _ctx.Session.ClosePanel();
        }
        _tool.Activate();
        _ctx.RequestUi();
    }

    // The library choice changed: placement tools pick it up (and a non-placement tool switches to
    // the type's preferred one).
    private void OnPlacementChanged()
    {
        if (_ctx is null) return;
        var session = _ctx.Session;
        var supportsScatter = _ctx.Assets.GetType(session.PlaceType)?.Tools.Contains("brush") == true;
        var kind = session.Tool switch
        {
            ToolKind.Place => ToolKind.Place,
            ToolKind.Scatter when supportsScatter => ToolKind.Scatter,
            _ => supportsScatter && AssetGroups.PrefersScatter(session.PlaceType) ? ToolKind.Scatter : ToolKind.Place
        };
        SetTool(kind);
    }

    private void PickDefaultPlacement()
    {
        if (_ctx is null) return;
        var session = _ctx.Session;
        if (_ctx.Assets.GetStyleIds(session.PlaceType).Count > 0) return;
        var type = _ctx.Assets.Registry?.Types.FirstOrDefault(t => t.Value.Kind == "object" && t.Value.StyleOrder.Count > 0);
        if (type is { Key: not null } pair)
        {
            session.PlaceType = pair.Key;
            session.PlaceStyle = pair.Value.StyleOrder[0];
        }
    }

    private async Task HandleIntentAsync(CanvasIntent intent)
    {
        var ctx = _ctx;
        if (ctx is null || _tool is null || _disposed) return;
        try
        {
            switch (intent.Type)
            {
                case "view":
                    ctx.Session.Zoom = intent.Zoom;
                    ctx.Session.ViewWidthMeters = intent.Width;
                    ctx.RequestUi();
                    return;
                case "key":
                    await HandleKeyAsync(intent);
                    return;
                case "open":
                    if (intent.Id is { } openId) OpenInspector(openId);
                    return;
                case "cancel":
                    return;
                case "notice":
                    ctx.Status(intent.Message);
                    return;
            }

            if (ctx.Session.PickingRelationshipFor is { } source && intent.Type is "select" or "click")
            {
                var target = intent.Type == "select" ? intent.Ids?.FirstOrDefault() : intent.HitId;
                if (target is { } t && t != Guid.Empty && t != source && ctx.Document.Contains(t))
                {
                    BeginRelationship(source, t);
                }
                return;
            }

            // A continuing stroke keeps its own transaction; anything else ends a live edit.
            if (intent.Type != "stroke" || intent.Phase == "begin") ctx.CommitLive();
            if (ctx.ReadOnly && intent.Type != "select")
            {
                return;
            }
            // The starter land mass arrives whatever tool is active.
            if (intent.Type == "region" && _tool is not RegionPaintTool)
            {
                RegionPaintTool.Apply(ctx, intent);
                return;
            }
            await _tool.HandleAsync(intent);
        }
        catch (Exception ex)
        {
            // A bug in one tool must not take the editor down; the canvas keeps the last good state.
            Console.Error.WriteLine($"Editor intent '{intent.Type}' failed: {ex}");
            ctx.Status("Something went wrong with that action. It was not applied.");
        }
    }

    private async Task HandleKeyAsync(CanvasIntent key)
    {
        if (_ctx is null) return;
        var session = _ctx.Session;
        var k = key.Key ?? string.Empty;
        // The Asset library is modal: Escape closes it, and no shortcut reaches the map behind it.
        if (session.AssetBrowserGroup is not null)
        {
            if (k == "Escape")
            {
                session.AssetBrowserGroup = null;
                StateHasChanged();
            }
            return;
        }
        if (key.Ctrl)
        {
            switch (k.ToLowerInvariant())
            {
                case "z" when key.Shift:
                case "y":
                    _ctx.Redo();
                    return;
                case "z":
                    _ctx.Undo();
                    return;
                case "s":
                    await SaveNowAsync();
                    return;
                case "a" when session.Tool == ToolKind.Select:
                    SelectAllVisible();
                    return;
                case "d":
                    DuplicateSelection();
                    return;
            }
            return;
        }

        switch (k)
        {
            case "Escape":
                if (_confirm is not null) { _confirm = null; StateHasChanged(); return; }
                if (_relationshipDraft is not null || session.PickingRelationshipFor is not null)
                {
                    CancelRelationship();
                    return;
                }
                if (session.Tool == ToolKind.River && session.EditingRiverId is not null)
                {
                    ((RiverTool)_tools[ToolKind.River]).Select(null);
                }
                if (session.Tool == ToolKind.Structure && session.EditingStructureId is not null)
                {
                    ((StructureTool)_tools[ToolKind.Structure]).Select(null);
                }
                if (session.Panel != PanelKind.None) { session.ClosePanel(); _ctx.RequestUi(); }
                if (session.Tool == ToolKind.ElevationEdit && session.EditingRegionId is not null)
                {
                    session.EditingRegionId = null;
                    ((ElevationEditTool)_tools[ToolKind.ElevationEdit]).Refresh();
                }
                if (session.Selection.Count > 0) _ctx.SetSelection(Array.Empty<Guid>());
                return;
            case "Delete":
            case "Backspace":
                DeleteSelection();
                return;
            case "0":
                _bridge?.Fit();
                return;
            case "+":
            case "=":
                _bridge?.ZoomBy(1.25f);
                return;
            case "-":
            case "_":
                _bridge?.ZoomBy(1f / 1.25f);
                return;
            case "[":
            case "]":
                ResizeBrush(k == "]");
                return;
        }

        if (_ctx.ReadOnly) return;
        var tool = k.ToLowerInvariant() switch
        {
            "v" => ToolKind.Select,
            "p" => ToolKind.Place,
            "b" => ToolKind.Scatter,
            "e" => ToolKind.Erase,
            "h" => ToolKind.Elevation,
            "g" => ToolKind.ElevationEdit,
            "t" => ToolKind.Title,
            "n" => ToolKind.Pin,
            "l" => ToolKind.Land,
            "f" => ToolKind.Biome,
            "r" => ToolKind.River,
            "w" => ToolKind.Structure,
            _ => (ToolKind?)null
        };
        if (tool is { } kind) SetTool(kind);
    }

    // [ and ]: the active brush a step smaller or larger (about 20%, at least one pixel).
    private void ResizeBrush(bool larger)
    {
        if (_ctx is null || _ctx.ReadOnly) return;
        var session = _ctx.Session;
        static int Step(int px, bool up, int min, int max)
        {
            var next = (int)Math.Round(up ? px * 1.25 : px / 1.25);
            if (next == px) next += up ? 1 : -1;
            return Math.Clamp(next, min, max);
        }
        switch (session.Tool)
        {
            case ToolKind.Land when session.LandShape == RegionShape.Brush:
            case ToolKind.Biome when session.BiomeShape == RegionShape.Brush:
                session.RegionBrushPx = Step(session.RegionBrushPx, larger, EditorSession.MinRegionBrushPx, EditorSession.MaxRegionBrushPx);
                break;
            case ToolKind.Scatter:
            case ToolKind.Erase:
                session.BrushSizePx = Step(session.BrushSizePx, larger, 16, 320);
                break;
            default:
                return;
        }
        SetTool(session.Tool);
    }

    private void SelectAllVisible()
    {
        if (_ctx is null) return;
        var doc = _ctx.Document;
        var ids = doc.Objects.Values.Where(o => doc.IsLayerVisible(o.LayerId) && !doc.IsLayerLocked(o.LayerId)).Select(o => o.Id)
            .Concat(doc.Characters.Values.Where(c => doc.IsLayerVisible(c.LayerId) && !doc.IsLayerLocked(c.LayerId)).Select(c => c.Id))
            .Concat(doc.Titles.Values.Where(t => doc.IsLayerVisible(t.LayerId) && !doc.IsLayerLocked(t.LayerId)).Select(t => t.Id));
        _ctx.SetSelection(ids);
        _ctx.Status($"Selected {_ctx.Session.Selection.Count:#,0} items.");
    }

    private void DeleteSelection()
    {
        if (_ctx is null || _ctx.ReadOnly) return;
        var session = _ctx.Session;
        if (session.Tool == ToolKind.ElevationEdit && session.EditingRegionId is { } region)
        {
            DeleteEntity(region);
            return;
        }
        if (session.Tool == ToolKind.River && session.EditingRiverId is { } river)
        {
            DeleteEntity(river);
            return;
        }
        if (session.Tool == ToolKind.Structure && session.EditingStructureId is { } wall)
        {
            DeleteEntity(wall);
            return;
        }
        var ids = session.Selection
            .Where(id => _ctx.Document.Get(id) is ILayered layered && _ctx.CanEdit(layered.LayerId))
            .ToList();
        if (ids.Count == 0) return;
        var changes = _ctx.Document.DeleteWithCascade(ids);
        _ctx.Execute(ids.Count == 1 ? $"Delete {Placement.Noun(_ctx.Document.Get(ids[0]))}" : $"Delete {ids.Count:#,0} items", changes);
    }

    // Ctrl+D and the inspector's Duplicate: copies land beside the originals and become the selection.
    private void DuplicateSelection() => Duplicate(_ctx?.Session.Selection.ToList() ?? new List<Guid>());

    private void Duplicate(IReadOnlyList<Guid> ids)
    {
        if (_ctx is null || _ctx.ReadOnly) return;
        var copies = Placement.Duplicate(_ctx, ids, out var blocked);
        if (copies.Count == 0)
        {
            _ctx.Status(blocked > 0 ? "The copy would land on a cliff." : "Select something to duplicate.");
            return;
        }
        _ctx.Execute(copies.Count == 1 ? $"Duplicate {Placement.Noun(copies[0])}" : $"Duplicate {copies.Count:#,0} items",
            copies.Select(EntityChange.Create));
        _ctx.SetSelection(copies.Select(c => c.Id));
        if (copies.Count == 1) OpenInspector(copies[0].Id);
        if (blocked > 0) _ctx.Status($"{blocked:#,0} copies would land on a cliff and were skipped.");
    }

    private void DeleteEntity(Guid id)
    {
        if (_ctx is null) return;
        var entity = _ctx.Document.Get(id);
        if (entity is null) return;
        _ctx.Execute($"Delete {Placement.Noun(entity)}", _ctx.Document.DeleteWithCascade(new[] { id }));
        if (_ctx.Session.Tool == ToolKind.ElevationEdit) ((ElevationEditTool)_tools[ToolKind.ElevationEdit]).Refresh();
    }

    private void OpenInspector(Guid id)
    {
        if (_ctx is null) return;
        var kind = _ctx.Document.Get(id) switch
        {
            PlacedObject => PanelKind.Object,
            Character => PanelKind.Character,
            Title => PanelKind.Title,
            Structure => PanelKind.Structure,
            _ => PanelKind.None
        };
        if (kind == PanelKind.None) return;
        // A wall or fence opens in the Walls tool, with its corners ready to drag.
        if (kind == PanelKind.Structure && !_ctx.ReadOnly)
        {
            EditStructure(id);
            return;
        }
        _ctx.SetSelection(new[] { id });
        _ctx.Session.OpenPanel(kind, id);
        _ctx.RequestUi();
    }

    private void ClosePanel()
    {
        if (_ctx is null) return;
        _ctx.CommitLive();
        if (_ctx.Session.Panel == PanelKind.Elevation)
        {
            _ctx.Session.EditingRegionId = null;
            ((ElevationEditTool)_tools[ToolKind.ElevationEdit]).Refresh();
        }
        if (_ctx.Session.Panel == PanelKind.River && _ctx.Session.Tool == ToolKind.River)
        {
            ((RiverTool)_tools[ToolKind.River]).Select(null);
        }
        if (_ctx.Session.Panel == PanelKind.Structure && _ctx.Session.Tool == ToolKind.Structure)
        {
            ((StructureTool)_tools[ToolKind.Structure]).Select(null);
        }
        _ctx.Session.ClosePanel();
        _ctx.RequestUi();
    }

    // The wall or fence in the Walls tool, selected for editing.
    private void EditStructure(Guid id)
    {
        if (_ctx is null || _ctx.Document.Get<Structure>(id) is null) return;
        if (_ctx.Session.Tool != ToolKind.Structure) SetTool(ToolKind.Structure);
        _ctx.SetSelection(new[] { id });
        ((StructureTool)_tools[ToolKind.Structure]).Select(id);
    }

    private void OnElevationEdited()
    {
        if (_ctx?.Session.Tool == ToolKind.ElevationEdit) ((ElevationEditTool)_tools[ToolKind.ElevationEdit]).Refresh();
    }

    // ---- Relationships ------------------------------------------------------------------

    public sealed class RelationshipDraft
    {
        public Guid SourceId { get; init; }
        public Guid TargetId { get; init; }
        public string Types { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public bool Reciprocal { get; set; }
        public string ReverseTypes { get; set; } = string.Empty;
        public string ReverseDescription { get; set; } = string.Empty;
        public string? Problem { get; set; }
    }

    private void StartPickingRelationship(Guid characterId)
    {
        if (_ctx is null) return;
        _ctx.CommitLive();
        if (_ctx.Session.Tool != ToolKind.Select) SetTool(ToolKind.Select);
        _ctx.Session.PickingRelationshipFor = characterId;
        _ctx.RequestUi();
    }

    private void BeginRelationship(Guid source, Guid target)
    {
        if (_ctx is null) return;
        _ctx.Session.PickingRelationshipFor = null;
        _relationshipDraft = new RelationshipDraft { SourceId = source, TargetId = target, Reciprocal = _ctx.Document.Get(target) is Character };
        _ctx.RequestUi();
    }

    private void CancelRelationship()
    {
        if (_ctx is null) return;
        _ctx.Session.PickingRelationshipFor = null;
        _relationshipDraft = null;
        _ctx.RequestUi();
    }

    private void ConfirmRelationship()
    {
        if (_ctx is null || _relationshipDraft is not { } draft) return;
        var types = Relationships.NormalizeTypes(draft.Types);
        if (types.Length == 0)
        {
            draft.Problem = "Say how they're connected, for example \"sister\" or \"owes money to\".";
            return;
        }
        var changes = new List<EntityChange>
        {
            EntityChange.Create(new Relationship(Guid.NewGuid(), draft.SourceId, draft.TargetId, types, Relationships.Clip(draft.Description.Trim(), 1000)))
        };
        if (draft.Reciprocal && _ctx.Document.Get(draft.TargetId) is Character)
        {
            var reverse = Relationships.NormalizeTypes(draft.ReverseTypes);
            changes.Add(EntityChange.Create(new Relationship(Guid.NewGuid(), draft.TargetId, draft.SourceId,
                reverse.Length > 0 ? reverse : types, Relationships.Clip(draft.ReverseDescription.Trim(), 1000))));
        }
        _ctx.Execute("Add relationship", changes);
        _relationshipDraft = null;
        _ctx.Session.OpenPanel(PanelKind.Character, draft.SourceId);
        _ctx.RequestUi();
    }

    // ---- Map-level actions ------------------------------------------------------------

    private async Task GenerateLandAsync()
    {
        if (_ctx is null || _bridge is null || _ctx.ReadOnly) return;
        if (_ctx.Settings.CoastLocked)
        {
            _ctx.Status("The coastline is locked. Unlock it in the layer panel to change land and water.");
            return;
        }
        _ctx.CommitLive();
        try
        {
            if (!await _bridge.GenerateLandAsync(Random.Shared.Next())) _ctx.Status("There's no room for more land in view.");
        }
        catch (JSException ex)
        {
            Console.Error.WriteLine(ex);
            _ctx.Status("The land mass couldn't be made.");
        }
    }

    private async Task SaveNowAsync()
    {
        if (_save is null || _ctx is null) return;
        _ctx.CommitLive();
        if (_save.State is SaveState.Rejected or SaveState.Offline) _save.RetryNow();
        else await _save.FlushAsync();
        if (_save.State == SaveState.Saved) _ctx.Status("Saved.");
    }

    private void BeginRenameMap()
    {
        if (_ctx is null || _ctx.ReadOnly) return;
        _mapNameInput = _ctx.Settings.Name;
        _renamingMap = true;
        _focusMapName = true;
    }

    private void CommitRenameMap()
    {
        _renamingMap = false;
        if (_ctx is null) return;
        var name = _mapNameInput.Trim();
        if (name.Length == 0 || name == _ctx.Settings.Name) return;
        if (name.Length > 100) name = name[..100];
        _ctx.Execute("Rename map", _ctx.Document.Replace(_ctx.Settings with { Name = name }));
    }

    private void OnMapNameKey(Microsoft.AspNetCore.Components.Web.KeyboardEventArgs e)
    {
        if (e.Key == "Enter") CommitRenameMap();
        else if (e.Key == "Escape")
        {
            _renamingMap = false;
            _mapNameInput = _ctx?.Settings.Name ?? string.Empty;
        }
    }

    private void Ask(ConfirmRequest request)
    {
        _confirm = request;
        StateHasChanged();
    }

    private async Task AnswerAsync(bool yes)
    {
        var request = _confirm;
        _confirm = null;
        if (yes && request?.OnConfirm is not null) await request.OnConfirm();
        StateHasChanged();
    }

    private async Task ReloadAsync()
    {
        _loadedMapId = Guid.Empty;
        await TearDownAsync();
        await OnParametersSetAsync();
        StateHasChanged();
    }

    // After a conflict: save this tab's changes over the other version.
    private async Task KeepMineAsync()
    {
        if (_save is null || _ctx is null) return;
        _ctx.CommitLive();
        await _save.OverwriteAsync();
        if (_save.State == SaveState.Saved) _ctx.Status("Your changes are saved. Reload later to see what was changed elsewhere.");
        StateHasChanged();
    }

    // Leaving the editor inside the app: save first.
    private async Task OnBeforeNavigationAsync(LocationChangingContext context)
    {
        if (_save is null || _ctx is null) return;
        _ctx.CommitLive();
        if (_save.PendingCount > 0 && _save.State is not (SaveState.Conflict or SaveState.Rejected))
        {
            await _save.FlushAsync();
        }
    }

    // ---- Display helpers ----------------------------------------------------------------

    private string SaveChipClass => _save?.State switch
    {
        SaveState.Saving => "save-chip--saving",
        SaveState.Unsaved => "save-chip--dirty",
        SaveState.Offline or SaveState.Conflict or SaveState.Rejected => "save-chip--error",
        _ => "save-chip--saved"
    };

    private string SaveChipIcon => _save?.State switch
    {
        SaveState.Saving => "loader",
        SaveState.Unsaved => "cloud",
        SaveState.Offline => "cloud-off",
        SaveState.Conflict or SaveState.Rejected => "alert",
        _ => "cloud-check"
    };

    private string SaveChipLabel => _save?.State switch
    {
        SaveState.Saving => "Saving…",
        SaveState.Unsaved => "Unsaved",
        SaveState.Offline => "Offline",
        SaveState.Conflict => "Changed elsewhere",
        SaveState.Rejected => "Not saved",
        _ => "Saved"
    };

    private string SaveChipTooltip => _save?.State switch
    {
        SaveState.Saving => "Saving your changes…",
        SaveState.Unsaved => $"{_save.PendingCount:#,0} unsaved change(s). Saving shortly. Ctrl+S saves now.",
        SaveState.Offline => $"Can't reach the server; retrying. Your changes are kept in this tab. {_save.LastError}",
        SaveState.Conflict => "This map was saved from another tab or window. Choose which version to keep.",
        SaveState.Rejected => $"The server refused these changes: {_save.LastError}",
        _ => _save?.LastSavedUtc is { } at ? $"All changes saved ({at.ToLocalTime():t})." : "All changes saved."
    };

    private string ViewWidthLabel
    {
        get
        {
            var meters = Session?.ViewWidthMeters ?? 0f;
            if (meters <= 0f) return "Fit";
            if (InkAndRealm.Shared.MapScale.IsImperial(_ctx?.Settings.Units)) return InkAndRealm.Shared.MapScale.FormatDistance(meters, _ctx?.Settings.Units);
            return meters >= 1000f ? $"{meters / 1000f:0.#} km" : $"{meters:0} m";
        }
    }

    // ---- Teardown ----------------------------------------------------------------------

    private async Task TearDownAsync()
    {
        _canvasReady = false;
        _pendingSnapshot = null;
        _tool = null;
        _tools.Clear();
        _confirm = null;
        _relationshipDraft = null;
        _mapSettingsOpen = _styleOpen = _shareOpen = _exportOpen = _treeOpen = false;

        if (_ctx is not null)
        {
            _ctx.CommitLive();
            _ctx.UiChanged -= OnUiChanged;
        }
        if (_save is not null)
        {
            _save.StateChanged -= OnUiChanged;
            await _save.DisposeAsync();
            _save = null;
        }
        if (_saveHooks is not null)
        {
            try
            {
                await _saveHooks.InvokeVoidAsync("dispose");
                await _saveHooks.DisposeAsync();
            }
            catch (JSDisconnectedException) { }
            _saveHooks = null;
        }
        _saveRef?.Dispose();
        _saveRef = null;
        if (_bridge is not null)
        {
            await _bridge.DisposeAsync();
            _bridge = null;
        }
        _ctx?.Dispose();
        _ctx = null;
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        await TearDownAsync();
    }
}

public sealed class ConfirmRequest
{
    public string Title { get; init; } = "Are you sure?";
    public string Message { get; init; } = string.Empty;
    public string ConfirmLabel { get; init; } = "Delete";
    public bool Danger { get; init; } = true;
    public Func<Task>? OnConfirm { get; init; }
}

public static class Relationships
{
    // "Friend,  rival ," → "friend, rival" (case kept, duplicates and blanks dropped).
    public static string NormalizeTypes(string? input)
    {
        var joined = string.Join(", ",
            (input ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(t => t.Length > 60 ? t[..60] : t)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Take(12));
        return joined.Length > 256 ? joined[..256].TrimEnd(' ', ',') : joined;
    }

    public static string Clip(string? text, int max) => text is null ? string.Empty : text.Length > max ? text[..max] : text;
}
