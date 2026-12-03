using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Pages;

// Presentation-only helpers for the editor UI: the asset library, tool rail metadata,
// save indicator, zoom controls and keyboard shortcuts. Editing logic stays in
// MapEditor.razor.cs; everything here either reads that state or calls into it.
public partial class MapEditor
{
    // ── Header / save indicator ───────────────────────────────────────────────
    private string _mapName = string.Empty;
    // Cheap "something changed since the last save" flag. Set wherever edits happen and
    // reconciled with the real diff on each auto-save tick, so the header never has to
    // run the (JSON-serialising) diff on every render.
    private bool _dirtyHint;
    private DateTime? _lastSavedAt;
    private bool _fitViewPending;

    private string DisplayMapName => string.IsNullOrWhiteSpace(_mapName) ? "Untitled realm" : _mapName;

    private enum SaveState { Saving, Unsaved, Saved, Idle }

    private SaveState CurrentSaveState =>
        _isSaving ? SaveState.Saving
        : _dirtyHint ? SaveState.Unsaved
        : _lastSavedAt.HasValue ? SaveState.Saved
        : SaveState.Idle;

    private string SaveStateLabel => CurrentSaveState switch
    {
        SaveState.Saving => "Saving…",
        SaveState.Unsaved => "Unsaved changes",
        SaveState.Saved => $"Saved {_lastSavedAt!.Value:h:mm tt}",
        _ => "All changes saved"
    };

    private string SaveStateTooltip => CurrentSaveState == SaveState.Unsaved
        ? "Your map auto-saves every few seconds. Click (or press Ctrl+S) to save now."
        : "Your map auto-saves as you work. Click (or press Ctrl+S) to save now.";

    private async Task SaveNowAsync()
    {
        if (_isSaving || !_hasMap)
        {
            return;
        }

        if (IsBlockingActionActive)
        {
            _autoSavePending = true;
            _statusMessage = "Will save as soon as you finish the current edit.";
            return;
        }

        if (!HasUnsavedChanges)
        {
            _dirtyHint = false;
            _lastSavedAt ??= DateTime.Now;
            _statusMessage = "Everything is already saved.";
            return;
        }

        await SaveEditsAsync();
    }

    // ── Tools ─────────────────────────────────────────────────────────────────
    private static readonly IReadOnlyDictionary<MapToolType, string> ToolShortcutKeys = new Dictionary<MapToolType, string>
    {
        [MapToolType.Pointer] = "H",
        [MapToolType.Point] = "P",
        [MapToolType.Brush] = "B",
        [MapToolType.Polygon] = "L",
        [MapToolType.Elevation] = "T",
        [MapToolType.Eraser] = "E",
        [MapToolType.Edit] = "V",
        [MapToolType.Duplicate] = "D",
    };

    private static string GetToolIconName(MapToolType tool) => tool switch
    {
        MapToolType.Pointer => "hand",
        MapToolType.Point => "pin",
        MapToolType.Brush => "brush",
        MapToolType.Polygon => "polygon",
        MapToolType.Elevation => "elevation",
        MapToolType.Eraser => "eraser",
        MapToolType.Edit => "cursor",
        MapToolType.Duplicate => "copy",
        MapToolType.Undo => "undo",
        MapToolType.Redo => "redo",
        _ => "info"
    };

    private static string? GetToolShortcut(MapToolType tool) =>
        ToolShortcutKeys.TryGetValue(tool, out var key) ? key : null;

    private static bool IsPlacementTool(MapToolType tool) =>
        tool is MapToolType.Point or MapToolType.Brush or MapToolType.Polygon;

    // Mirrors the guards in HandlePointerDown / HandlePointerUp so the UI can explain them up front.
    private bool IsToolCompatible(MapToolType tool, PlacementType placement) => tool switch
    {
        _ when placement == PlacementType.Asset && IsPlacementTool(tool) => GenericAssetSupportsTool(_selectedAssetTypeId, tool),
        MapToolType.Point => placement is not (PlacementType.Land or PlacementType.Water),
        MapToolType.Brush => placement is PlacementType.Tree or PlacementType.House,
        MapToolType.Polygon => placement is not PlacementType.Character,
        _ => true
    };

    // Generic asset types list their placement tools in the registry (type.json "tools").
    private bool GenericAssetSupportsTool(string assetTypeId, MapToolType tool)
    {
        var tools = AssetCatalog.GetType(assetTypeId)?.Tools;
        if (tools is null || tools.Count == 0)
        {
            return tool == MapToolType.Point;
        }

        var name = tool switch
        {
            MapToolType.Point => "point",
            MapToolType.Brush => "brush",
            MapToolType.Polygon => "polygon",
            _ => string.Empty
        };
        return tools.Contains(name, StringComparer.OrdinalIgnoreCase);
    }

    private MapToolType PreferredToolFor(PlacementType placement) => placement switch
    {
        PlacementType.Land or PlacementType.Water => MapToolType.Polygon,
        PlacementType.Asset when !GenericAssetSupportsTool(_selectedAssetTypeId, MapToolType.Point)
            => GenericAssetSupportsTool(_selectedAssetTypeId, MapToolType.Brush) ? MapToolType.Brush : MapToolType.Polygon,
        _ => MapToolType.Point
    };

    private string GetPlacementToolSummary(PlacementType placement) => placement switch
    {
        PlacementType.Tree or PlacementType.House => "Point, Brush or Polygon",
        PlacementType.Character => "Point tool only",
        PlacementType.Title => "Point (on a feature) or Polygon (an area)",
        PlacementType.Land or PlacementType.Water => "Polygon tool only",
        PlacementType.Asset => GetGenericAssetToolSummary(_selectedAssetTypeId),
        _ => string.Empty
    };

    private string GetGenericAssetToolSummary(string assetTypeId)
    {
        var names = new[] { MapToolType.Point, MapToolType.Brush, MapToolType.Polygon }
            .Where(tool => GenericAssetSupportsTool(assetTypeId, tool))
            .Select(tool => tool.ToString())
            .ToList();
        return names.Count switch
        {
            0 => string.Empty,
            1 => $"{names[0]} tool only",
            _ => string.Join(", ", names.Take(names.Count - 1)) + " or " + names[^1]
        };
    }

    private bool ActiveToolIncompatible =>
        IsPlacementTool(_activeTool) && !IsToolCompatible(_activeTool, _placementType);

    private string GetToolOptionsHint() => _activeTool switch
    {
        MapToolType.Pointer => "Drag to pan · click a character to read their story",
        MapToolType.Point when _placementType == PlacementType.Title => "Click a tree or house to name it",
        MapToolType.Point => "Click the map to place",
        MapToolType.Brush => "Click and drag to paint",
        MapToolType.Polygon when _activePolygonPoints.Count > 0 => $"{_activePolygonPoints.Count} point{(_activePolygonPoints.Count == 1 ? "" : "s")} · right-click to finish · Esc to cancel",
        MapToolType.Polygon => "Click to drop points · right-click to finish",
        MapToolType.Elevation when _activePolygonPoints.Count > 0 => $"{_activePolygonPoints.Count} point{(_activePolygonPoints.Count == 1 ? "" : "s")} · right-click to finish · Esc to cancel",
        MapToolType.Elevation => "Click around the area to raise or lower · right-click to finish",
        MapToolType.Edit => "Click a feature to edit · right-click to confirm",
        MapToolType.Duplicate => "Click a feature to clone it",
        _ => string.Empty
    };

    private string GetToolIncompatibilityReason(MapToolType tool)
    {
        if (!IsPlacementTool(tool) || IsToolCompatible(tool, _placementType))
        {
            return string.Empty;
        }

        return $"Can't place {GetPlacementLabel(_placementType)} with this tool.";
    }

    // ── Library (asset catalogue) ────────────────────────────────────────────
    private string _librarySearch = string.Empty;
    private bool _isLibraryCollapsed;
    private readonly HashSet<PlacementType> _collapsedCategories = new();

    private void ToggleLibrary() => _isLibraryCollapsed = !_isLibraryCollapsed;

    private void ToggleCategoryCollapsed(PlacementType placement)
    {
        if (!_collapsedCategories.Remove(placement))
        {
            _collapsedCategories.Add(placement);
        }
    }

    private string GetPlacementLabel(PlacementType placement) =>
        placement == PlacementType.Asset
            ? (AssetCatalog.GetType(_selectedAssetTypeId)?.DisplayName ?? "assets").ToLowerInvariant()
            : PlacementDefinitions.FirstOrDefault(p => p.PlacementType == placement)?.Label.ToLowerInvariant() switch
        {
            "tree" => "trees",
            "house" => "houses",
            "character" => "characters",
            "title" => "titles",
            "land" => "land",
            "water" => "water",
            var other => other ?? "this"
        };

    private string GetCategoryTitle(PlacementType placement) => placement switch
    {
        PlacementType.Asset => AssetCatalog.GetType(_selectedAssetTypeId)?.DisplayName ?? "Assets",
        PlacementType.Tree => "Trees",
        PlacementType.House => "Buildings",
        PlacementType.Character => "Characters",
        PlacementType.Title => "Titles",
        PlacementType.Land => "Land",
        PlacementType.Water => "Water",
        _ => placement.ToString()
    };

    // Quick picks for the map background (the sea beneath the land). The colour input
    // remains for anything custom.
    private static readonly IReadOnlyList<(string Hex, string Name)> BackgroundPresets = new List<(string, string)>
    {
        ("#b8d4e8", "Shallows"),
        ("#7fa7c4", "Open sea"),
        ("#3d5a6c", "Deep ocean"),
        ("#e9dcc0", "Parchment"),
        ("#a9c49a", "Meadow"),
        ("#2b2f3a", "Night")
    };

    private static string GetPlacementGlyph(PlacementType placement) => placement switch
    {
        PlacementType.Tree => "tree",
        PlacementType.House => "home",
        PlacementType.Character => "user",
        PlacementType.Title => "type",
        PlacementType.Land => "mountain",
        PlacementType.Water => "waves",
        _ => "info"
    };

    // Land/water textures read best as filled swatches; sprites as cut-outs.
    private static bool IsSwatchPlacement(PlacementType placement) =>
        placement is PlacementType.Land or PlacementType.Water;

    private IReadOnlyList<string> GetLibraryStyles(PlacementType placement, string label)
    {
        var styles = GetStylesForPlacement(placement);
        if (string.IsNullOrWhiteSpace(_librarySearch))
        {
            return styles;
        }

        var query = _librarySearch.Trim();
        if (label.Contains(query, StringComparison.OrdinalIgnoreCase))
        {
            return styles;
        }

        return styles.Where(style => style.Contains(query, StringComparison.OrdinalIgnoreCase)
            || GetStyleLabel(placement, style).Contains(query, StringComparison.OrdinalIgnoreCase)).ToList();
    }

    // Generic asset types collapse by registry type id (they all share PlacementType.Asset).
    private readonly HashSet<string> _collapsedAssetTypes = new(StringComparer.Ordinal);

    private void ToggleAssetTypeCollapsed(string assetTypeId)
    {
        if (!_collapsedAssetTypes.Remove(assetTypeId))
        {
            _collapsedAssetTypes.Add(assetTypeId);
        }
    }

    private IReadOnlyList<string> GetGenericLibraryStyles(string assetTypeId, string label)
    {
        var styles = AssetCatalog.GetStyleIds(assetTypeId);
        if (string.IsNullOrWhiteSpace(_librarySearch))
        {
            return styles;
        }

        var query = _librarySearch.Trim();
        if (label.Contains(query, StringComparison.OrdinalIgnoreCase))
        {
            return styles;
        }

        return styles.Where(style => style.Contains(query, StringComparison.OrdinalIgnoreCase)
            || (AssetCatalog.GetStyleDisplayName(assetTypeId, style) ?? string.Empty).Contains(query, StringComparison.OrdinalIgnoreCase)).ToList();
    }

    private async Task SelectLibraryItemAsync(PlacementType placement, string style)
    {
        _styleMenuOpenFor = null;
        await SelectPlacementStyle(placement, style);
        var styleLabel = GetStyleLabel(placement, style);

        // Picking an asset is a statement of intent to place it. If the current placement tool
        // can't place it (e.g. Brush + Water), switch to one that can instead of failing silently.
        if (IsPlacementTool(_activeTool) && !IsToolCompatible(_activeTool, placement))
        {
            var preferred = PreferredToolFor(placement);
            await SelectTool(preferred);
            _statusMessage = $"{styleLabel} selected. Switched to the {preferred} tool.";
        }
        else if (IsPlacementTool(_activeTool))
        {
            _statusMessage = _activeTool == MapToolType.Polygon
                ? $"{styleLabel} selected. Click to drop points; right-click to finish."
                : $"{styleLabel} selected. Click the map to place it.";
        }
        else
        {
            _statusMessage = $"{styleLabel} selected. Choose a placement tool (P, B or L) to place it.";
        }
    }

    private async Task UsePreferredToolAsync()
    {
        await SelectTool(PreferredToolFor(_placementType));
    }

    // ── Layers panel ─────────────────────────────────────────────────────────
    private bool _isLayersCollapsed;

    private void ToggleLayersCollapsed() => _isLayersCollapsed = !_isLayersCollapsed;

    // ── Inspector helpers ────────────────────────────────────────────────────
    private (string? Url, bool IsSprite) GetEditingPointFeaturePortrait()
    {
        if (_editingPointFeature?.Tree is not null)
        {
            return (GetStyleImageUrl(PlacementType.Tree, _editingPointFeature.Tree.TreeType ?? string.Empty), false);
        }

        if (_editingPointFeature?.House is not null)
        {
            return (GetStyleImageUrl(PlacementType.House, _editingPointFeature.House.HouseType ?? string.Empty), false);
        }

        if (_editingPointFeature?.Character is not null)
        {
            return (GetStyleImageUrl(PlacementType.Character, _editingPointFeature.Character.CharacterType ?? string.Empty), true);
        }

        if (_editingPointFeature?.Asset is not null)
        {
            return (GetEditingStyleImageUrl(_editingPointFeature.Asset.Style), false);
        }

        return (null, false);
    }

    private string GetEditingPointFeatureDisplayName()
    {
        if (_editingPointFeature?.Character is not null)
        {
            return string.IsNullOrWhiteSpace(_editingPointFeature.Character.Name)
                ? "Unnamed character"
                : _editingPointFeature.Character.Name;
        }

        if (_editingPointFeature?.Tree is not null)
        {
            return $"{GetStyleLabel(PlacementType.Tree, _editingPointFeature.Tree.TreeType)} tree";
        }

        if (_editingPointFeature?.House is not null)
        {
            return string.IsNullOrWhiteSpace(_editingPointFeature.House.HouseType) ? "House" : GetStyleLabel(PlacementType.House, _editingPointFeature.House.HouseType);
        }

        if (_editingPointFeature?.Asset is not null)
        {
            return GetEditingStyleLabel(_editingPointFeature.Asset.Style);
        }

        return "Feature";
    }

    private static string GetInitial(string? text) =>
        string.IsNullOrWhiteSpace(text) ? "?" : text.Trim()[0].ToString().ToUpperInvariant();

    // ── Zoom controls ────────────────────────────────────────────────────────
    private bool CanUseZoomControls => _hasMap && !_isPointFeatureEditorOpen;

    // The zoom readout: how much of the map is in view, left to right ("1.9 km"). Zoom is pixels
    // per meter, so a percentage would mean nothing to users once maps are in meters.
    private string ViewWidthLabel => FormatDistance(CanvasWidth / Math.Max(1e-7f, _zoom));

    private async Task ZoomByAsync(float factor)
    {
        if (!CanUseZoomControls)
        {
            return;
        }

        var newZoom = Math.Clamp(_zoom * factor, MinZoom, MaxZoom);
        // Relative: zoom (px per meter) can be as small as ~0.0005 on a continent map.
        if (Math.Abs(newZoom - _zoom) <= _zoom * 1e-4f)
        {
            return;
        }

        // Zoom around the centre of the viewport.
        var centerX = _viewX + (CanvasWidth / 2f) / _zoom;
        var centerY = _viewY + (CanvasHeight / 2f) / _zoom;
        _zoom = newZoom;
        _viewX = centerX - (CanvasWidth / 2f) / _zoom;
        _viewY = centerY - (CanvasHeight / 2f) / _zoom;
        ClampView();
        await DrawAsync();
    }

    private void FitView()
    {
        _zoom = Math.Clamp(FitZoom * 0.94f, MinZoom, MaxZoom);
        ClampView();
    }

    private async Task FitViewAsync()
    {
        if (!CanUseZoomControls)
        {
            return;
        }

        FitView();
        await DrawAsync();
    }

    // "Reset" means back to the whole map (zoom 1 = 1 px per meter has no special meaning in meters).
    private async Task ResetZoomAsync() => await FitViewAsync();

    [JSInvokable]
    public async Task HandleCanvasResized(float width, float height)
    {
        if (width <= 0 || height <= 0)
        {
            return;
        }

        _canvasClientWidth = width;
        _canvasClientHeight = height;
        ClampView();
        await DrawAsync();
    }

    // ── Keyboard shortcuts ───────────────────────────────────────────────────
    private bool IsAnyEditorDialogOpen =>
        _isMapSettingsModalOpen || _isStyleSettingsModalOpen || _isPostSettingsOpen
        || _isRelationshipDetailModalOpen || _confirmDialog.IsOpen || _promptDialog.IsOpen
        || _isCharacterEditorOpen || _isRelationshipTreeOpen;

    // Invoked from mapDemo.js for everything except plain Ctrl+Z (which keeps its own handler).
    [JSInvokable]
    public async Task HandleEditorShortcut(string key, bool ctrl, bool shift)
    {
        if (string.IsNullOrEmpty(key))
        {
            return;
        }

        var lower = key.ToLowerInvariant();

        if (ctrl)
        {
            if ((lower == "z" && shift) || lower == "y")
            {
                if (!IsAnyEditorDialogOpen)
                {
                    await PerformRedoAsync();
                }
            }
            else if (lower == "s")
            {
                await SaveNowAsync();
            }

            StateHasChanged();
            return;
        }

        if (lower == "escape")
        {
            if (HandleEscape())
            {
                await DrawAsync();
                StateHasChanged();
            }
            return;
        }

        // Single-key shortcuts only apply while the user is working on the canvas itself.
        if (IsAnyEditorDialogOpen || _isPointFeatureEditorOpen || _isRepositioning
            || _isSelectingRelationshipTarget || _isExportMenuOpen || !_hasMap)
        {
            return;
        }

        switch (lower)
        {
            case "+":
            case "=":
                await ZoomByAsync(1.2f);
                break;
            case "-":
            case "_":
                await ZoomByAsync(1f / 1.2f);
                break;
            case "0":
                await FitViewAsync();
                break;
            default:
                var match = ToolShortcutKeys.FirstOrDefault(entry => string.Equals(entry.Value, key, StringComparison.OrdinalIgnoreCase));
                if (match.Value is not null)
                {
                    await SelectTool(match.Key);
                    await DrawAsync();
                }
                else
                {
                    return;
                }
                break;
        }

        StateHasChanged();
    }

    // Closes the top-most lightweight surface. Returns true if something was dismissed.
    private bool HandleEscape()
    {
        if (_isExportMenuOpen)
        {
            _isExportMenuOpen = false;
            return true;
        }

        if (_isMapSettingsModalOpen)
        {
            _isMapSettingsModalOpen = false;
            return true;
        }

        if (_isStyleSettingsModalOpen)
        {
            _isStyleSettingsModalOpen = false;
            return true;
        }

        if (_isPostSettingsOpen)
        {
            _isPostSettingsOpen = false;
            return true;
        }

        if (_styleMenuOpenFor.HasValue)
        {
            _styleMenuOpenFor = null;
            return true;
        }

        if (_activeTool == MapToolType.Polygon && _activePolygonPoints.Count > 0 && !IsAnyEditorDialogOpen)
        {
            _activePolygonPoints.Clear();
            _statusMessage = "Polygon cancelled.";
            return true;
        }

        if (_activeTool == MapToolType.Elevation && _activePolygonPoints.Count > 0 && !IsAnyEditorDialogOpen)
        {
            _activePolygonPoints.Clear();
            _statusMessage = "Elevation region cancelled.";
            return true;
        }

        if (_activeTool == MapToolType.Edit && IsEditingElevation && !_isDraggingEditPoint && !_isDraggingEditPolygon && !IsAnyEditorDialogOpen)
        {
            ClearEditSelection(true);
            _statusMessage = "Elevation region deselected.";
            return true;
        }

        return false;
    }
}
