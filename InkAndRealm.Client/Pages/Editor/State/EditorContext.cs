using InkAndRealm.Client.Assets;
using InkAndRealm.Client.Pages.Editor.Services;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;

namespace InkAndRealm.Client.Pages.Editor.State;

// Everything one open map needs, shared by the editor's components and tools: the document and
// its history, change tracking and indexes, the height field, the session (UI state), and the
// bridge to the canvas.
public sealed class EditorContext : IDisposable
{
    private readonly HeightFieldBuilder _heights = new();
    private bool _uiPending;

    public EditorContext(MapDocument document, long revision, bool readOnly, AssetCatalog assets, AssetShelf shelf, SceneBridge bridge)
    {
        Document = document;
        Revision = revision;
        ReadOnly = readOnly;
        Assets = assets;
        Shelf = shelf;
        Bridge = bridge;
        History = new History(document);
        Tracker = new ChangeTracker(document);
        Positions = new PositionIndex(document);
        _heights.Rebuild(document);

        Session.ActiveLayerId = document.DefaultLayer()?.Id;
        document.Changed += OnDocumentChanged;
        History.Changed += RequestUi;
        Shelf.Changed += RequestUi;
    }

    public MapDocument Document { get; }
    public long Revision { get; }
    public bool ReadOnly { get; }
    public AssetCatalog Assets { get; }
    // The user's chosen and favorite assets (the Asset library).
    public AssetShelf Shelf { get; }
    public SceneBridge Bridge { get; }
    public History History { get; }
    public ChangeTracker Tracker { get; }
    public PositionIndex Positions { get; }
    public EditorSession Session { get; } = new();
    public IHeightField Height => _heights.Current;

    public MapSettings Settings => Document.Settings;

    // UI refresh requests, coalesced so a burst of changes (a brush stroke) re-renders once.
    public event Action? UiChanged;

    // The last change applied to the document, for components that only care about some kinds.
    public ChangeSet? LastChange { get; private set; }

    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        LastChange = changeSet;
        if (HeightFieldBuilder.Affects(changeSet))
        {
            _heights.Rebuild(Document);
        }

        var selectionChanged = false;
        foreach (var change in changeSet.Changes)
        {
            var value = direction == ChangeDirection.Forward ? change.After : change.Before;
            if (value is not null) continue;
            selectionChanged |= Session.Selection.Remove(change.Id);
            if (Session.PanelId == change.Id) Session.ClosePanel();
            if (Session.EditingRegionId == change.Id)
            {
                Session.EditingRegionId = null;
                Session.EditingVertex = null;
            }
            if (Session.ActiveLayerId == change.Id) Session.ActiveLayerId = Document.DefaultLayer()?.Id;
        }

        if (selectionChanged) Bridge.SetSelection(Session.Selection);
        RequestUi();
    }

    public void RequestUi()
    {
        if (_uiPending) return;
        _uiPending = true;
        // Components marshal to the renderer themselves (InvokeAsync(StateHasChanged)).
        _ = Task.Delay(16).ContinueWith(_ =>
        {
            _uiPending = false;
            UiChanged?.Invoke();
        }, TaskScheduler.Default);
    }

    public void Status(string? message)
    {
        Session.StatusMessage = message;
        Session.StatusVersion += 1;
        RequestUi();
    }

    // The layer new items go into: the active one if usable, else the first visible unlocked one.
    public Layer? TargetLayer(out string? problem)
    {
        problem = null;
        if (Session.ActiveLayerId is { } id && Document.Layers.TryGetValue(id, out var active))
        {
            if (Document.IsLayerLocked(id))
            {
                problem = $"“{active.Name}” is locked. Unlock it or pick another layer.";
                return null;
            }
            if (!Document.IsLayerVisible(id))
            {
                problem = $"“{active.Name}” is hidden. Show it or pick another layer.";
                return null;
            }
            return active;
        }

        var fallback = Document.DefaultLayer();
        if (fallback is null)
        {
            problem = "Add a layer first.";
            return null;
        }
        Session.ActiveLayerId = fallback.Id;
        return fallback;
    }

    public bool CanEdit(Guid layerId) => !ReadOnly && Document.IsLayerVisible(layerId) && !Document.IsLayerLocked(layerId);

    // ---- Live edits: a slider drag or a run of typing becomes one history entry ----

    private Transaction? _live;
    private string? _liveKey;

    // Applies now; keeps merging into one entry while the key stays the same.
    public void Live(string key, string label, params EntityChange[] changes)
    {
        if (ReadOnly || changes.Length == 0) return;
        if (_live is not null && _liveKey != key) CommitLive();
        if (_live is null)
        {
            if (History.InTransaction)
            {
                History.Execute(label, changes);
                return;
            }
            _live = History.Begin(label);
            _liveKey = key;
        }
        _live.Apply(changes);
    }

    public void CommitLive()
    {
        var live = _live;
        _live = null;
        _liveKey = null;
        live?.Commit();
    }

    // A single undoable change (closes any live edit first).
    public void Execute(string label, params EntityChange[] changes)
    {
        if (ReadOnly) return;
        CommitLive();
        History.Execute(label, changes);
    }

    public void Execute(string label, IEnumerable<EntityChange> changes)
    {
        if (ReadOnly) return;
        CommitLive();
        History.Execute(label, changes);
    }

    // Saved but not undoable (layer visibility and lock, tree layout).
    public void ExecuteUnrecorded(string label, params EntityChange[] changes)
    {
        if (ReadOnly) return;
        CommitLive();
        History.Execute(ChangeSet.Of(label, changes, undoable: false));
    }

    public void Undo()
    {
        CommitLive();
        if (History.InTransaction) return;
        var label = History.UndoLabel;
        if (History.Undo()) Status($"Undid {label?.ToLowerInvariant()}");
    }

    public void Redo()
    {
        CommitLive();
        if (History.InTransaction) return;
        var label = History.RedoLabel;
        if (History.Redo()) Status($"Redid {label?.ToLowerInvariant()}");
    }

    public void SetSelection(IEnumerable<Guid> ids)
    {
        Session.Selection.Clear();
        foreach (var id in ids) Session.Selection.Add(id);
        Bridge.SetSelection(Session.Selection);
        RequestUi();
    }

    public void Dispose()
    {
        Document.Changed -= OnDocumentChanged;
        History.Changed -= RequestUi;
        Shelf.Changed -= RequestUi;
        Tracker.Dispose();
        Positions.Dispose();
    }
}
