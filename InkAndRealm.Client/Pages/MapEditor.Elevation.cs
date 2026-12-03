using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Components.Web;
using InkAndRealm.Shared;

namespace InkAndRealm.Client.Pages;

// Elevation: raised and lowered ground (see InkAndRealm.Shared/ElevationModel.cs for the shape of
// a region and wwwroot/js/terrain.js for how it is drawn). The camera looks from the south at 45°
// with a 1:1 vertical scale, so ground at height z is drawn z meters further up the screen.
//
// The pointer gives two kinds of map position:
//   flat   - TryGetMapPoint: where the screen point would be on flat ground. Anything standing on
//            raised ground is drawn raised, so hit tests compare the flat point with where things are
//            drawn (see DrawnY). Titles are never raised, so they use the flat point as it is.
//   ground - TryGetGroundPoint: the ground point visible under the cursor. Used to place and move
//            anything that stands on the ground, and to outline land, water and elevation regions.
public partial class MapEditor
{
    // ── Elevation: state ─────────────────────────────────────────────────────────
    private readonly List<AreaPolygonDto> _liveElevationPolygons = new();
    // Map-wide drawing settings (Map style dialog); each region can override them.
    private ElevationDisplayDto _elevationDisplay = new();

    // Settings for the next region drawn with the Elevation tool.
    private float _newElevationHeight = ElevationRules.DefaultHeightMeters;
    private float _newElevationAngle = ElevationRules.DefaultSlopeAngle;
    private string _newElevationWallStyle = string.Empty; // empty = the built-in inked cliff

    // The selected region's base: the height of the ground its outline sits on. Fixed while the
    // region is selected so its handles stay under the cursor while they are dragged.
    private float _editingElevationBase;
    // The selected region's outline and vertex angles when the current drag started, put back if
    // the drag ends somewhere that breaks a rule.
    private List<MapPointDto>? _elevationDragStartPoints;
    private List<float?>? _elevationDragStartAngles;
    // Regions nested on the selected one, carried along when the whole region is dragged.
    private List<(AreaPolygonDto Polygon, List<MapPointDto> Points)>? _elevationDragDescendants;

    // ElevationModel built from _liveElevationPolygons, rebuilt when anything that shapes the
    // ground changes (outline, height, angles, or the list itself).
    private ElevationModel _elevationModel = ElevationModel.Empty;
    private ulong _elevationModelKey;
    private bool _elevationModelBuilt;

    private ElevationModel CurrentElevation
    {
        get
        {
            var key = ComputeElevationModelKey();
            if (!_elevationModelBuilt || key != _elevationModelKey)
            {
                _elevationModel = ElevationModel.Build(_liveElevationPolygons);
                _elevationModelKey = key;
                _elevationModelBuilt = true;
            }

            return _elevationModel;
        }
    }

    private ulong ComputeElevationModelKey()
    {
        var hash = 14695981039346656037UL;
        void Mix(ulong value)
        {
            hash ^= value;
            hash *= 1099511628211UL;
        }

        Mix((ulong)_liveElevationPolygons.Count);
        foreach (var polygon in _liveElevationPolygons)
        {
            // Object identity too: the model's regions point back at these polygon objects.
            Mix((ulong)(uint)RuntimeHelpers.GetHashCode(polygon));
            Mix((ulong)(uint)RuntimeHelpers.GetHashCode(polygon.Points));
            Mix((ulong)polygon.Points.Count);
            foreach (var point in polygon.Points)
            {
                Mix(BitConverter.SingleToUInt32Bits(point.X));
                Mix(BitConverter.SingleToUInt32Bits(point.Y));
            }

            var settings = polygon.Elevation;
            if (settings is null)
            {
                Mix(0xFFFF_FFFF_FFFFUL);
                continue;
            }

            Mix(BitConverter.SingleToUInt32Bits(settings.HeightMeters));
            Mix(BitConverter.SingleToUInt32Bits(settings.SlopeAngle));
            Mix((ulong)(settings.VertexSlopeAngles?.Count ?? 0));
            if (settings.VertexSlopeAngles is not null)
            {
                foreach (var angle in settings.VertexSlopeAngles)
                {
                    Mix(angle.HasValue ? BitConverter.SingleToUInt32Bits(angle.Value) : 0x1_0000_0000UL);
                }
            }
        }

        return hash;
    }

    private bool IsEditingElevation => _editingPolygon is not null && ElevationRules.IsElevation(_editingPolygon);

    // About one screen pixel, in meters.
    private float PickTolerance => ((GetCanvasScaleX() + GetCanvasScaleY()) / 2f) / MathF.Max(_zoom, 1e-7f);

    // ── Elevation: pointer positions ─────────────────────────────────────────────

    private bool TryGetGroundPoint(MouseEventArgs args, out float mapX, out float mapY)
        => TryGetGroundPoint(args, out mapX, out mapY, out _);

    // The ground point visible under the cursor. onWall: the cursor is on a cliff face, and the
    // point returned is the top edge of that cliff.
    private bool TryGetGroundPoint(MouseEventArgs args, out float mapX, out float mapY, out bool onWall)
    {
        var (rawX, rawY) = ScreenToMap((float)args.OffsetX, (float)args.OffsetY);
        mapX = 0f;
        mapY = 0f;
        onWall = false;
        if (rawX < 0f || rawX > MapWidth)
        {
            return false;
        }

        var (groundX, groundY, wall) = ToGround(rawX, rawY);
        if (groundY < 0f || groundY > MapHeight)
        {
            return false;
        }

        mapX = Math.Clamp(groundX, 0f, MapWidth);
        mapY = Math.Clamp(groundY, 0f, MapHeight);
        onWall = wall;
        return true;
    }

    // A flat map point (where the cursor would be on flat ground) to the ground point drawn there.
    private (float X, float Y, bool OnWall) ToGround(float flatX, float flatY)
    {
        var terrain = CurrentElevation;
        if (terrain.IsEmpty)
        {
            return (flatX, flatY, false);
        }

        var pick = terrain.Pick(flatX, flatY, PickTolerance);
        return (pick.X, pick.Y, pick.OnWall);
    }

    // Where a ground point is drawn, as a flat map y.
    private static float DrawnY(ElevationModel terrain, float x, float y)
        => terrain.IsEmpty ? y : y - terrain.HeightAt(x, y);

    // ── Elevation: the cliff rule ────────────────────────────────────────────────

    private const string CliffPlacementMessage = "Too steep here: nothing can stand on a slope steeper than 60°.";

    private bool IsCliffAt(float x, float y) => CurrentElevation.IsCliff(x, y);

    private static string DescribeCharacter(CharacterFeatureDto character) =>
        string.IsNullOrWhiteSpace(character.Name) ? "A character" : character.Name.Trim();

    // Removes trees, buildings and other objects that now stand on a cliff. Characters are never
    // removed here: TryFinishElevationChange refuses a change that would put one on a cliff,
    // because characters (and their stories) are not covered by undo.
    private int RemoveObjectsOnCliffs(ElevationModel terrain)
    {
        if (terrain.IsEmpty)
        {
            return 0;
        }

        var removed = 0;
        foreach (var tree in _liveTrees.Where(tree => terrain.IsCliff(tree.X, tree.Y)).ToList())
        {
            _liveTrees.Remove(tree);
            RemoveTitlesForTargetFeature(tree.Id);
            RemoveStagedRelationshipChangesForTarget(tree.Id);
            removed++;
        }

        foreach (var house in _liveHouses.Where(house => terrain.IsCliff(house.X, house.Y)).ToList())
        {
            _liveHouses.Remove(house);
            RemoveTitlesForTargetFeature(house.Id);
            RemoveStagedRelationshipChangesForTarget(house.Id);
            removed++;
        }

        foreach (var asset in _liveAssets.Where(asset => terrain.IsCliff(asset.X, asset.Y)).ToList())
        {
            _liveAssets.Remove(asset);
            RemoveTitlesForTargetFeature(asset.Id);
            RemoveStagedRelationshipChangesForTarget(asset.Id);
            removed++;
        }

        return removed;
    }

    // Call after changing elevation regions. Checks every region against the rules and that no
    // character ends up on a cliff. When that passes it records the undo step (before: the state
    // captured before the change, or null when the caller already pushed it) and removes the
    // objects now on a cliff. Returns false when the caller must put the change back; message
    // then says why. On success message is empty or says what was removed.
    private bool TryFinishElevationChange(UndoState? before, out string message)
    {
        var error = ElevationModel.Validate(_liveElevationPolygons);
        if (error is not null)
        {
            message = error;
            return false;
        }

        var terrain = CurrentElevation;
        var stranded = _liveCharacters.FirstOrDefault(character => terrain.IsCliff(character.X, character.Y));
        if (stranded is not null)
        {
            message = $"{DescribeCharacter(stranded)} stands where this would make a cliff. Move them first.";
            return false;
        }

        if (before is not null)
        {
            PushUndoState(before);
        }

        _dirtyHint = true;
        var removed = RemoveObjectsOnCliffs(terrain);
        message = removed == 0
            ? string.Empty
            : $"{removed} object{(removed == 1 ? " was" : "s were")} on the new cliff and {(removed == 1 ? "was" : "were")} removed.";
        return true;
    }

    private static string JoinStatus(string first, string second) =>
        string.IsNullOrEmpty(second) ? first : $"{first} {second}";

    // ── Elevation tool ───────────────────────────────────────────────────────────

    private async Task HandleElevationToolPointerDownAsync(MouseEventArgs args)
    {
        if (args.Button != 0)
        {
            return;
        }

        if (!TryGetGroundPoint(args, out var mapX, out var mapY))
        {
            return;
        }

        if (_activePolygonPoints.Count >= ElevationRules.MaxPoints)
        {
            _statusMessage = $"An elevation region can have at most {ElevationRules.MaxPoints:#,0} points. Right-click to finish.";
            return;
        }

        EnsureAreaLayers();
        _activePolygonPoints.Add(new MapPointDto { X = mapX, Y = mapY });
        var count = _activePolygonPoints.Count;
        _statusMessage = count < 3
            ? $"Point {count} added. Keep clicking around the edge of the {(_newElevationHeight < 0f ? "basin" : "rise")}."
            : $"{count} points. Right-click to finish, Esc to cancel.";
        await DrawAsync();
    }

    private async Task FinishElevationRegionAsync()
    {
        if (_activePolygonPoints.Count < 3)
        {
            _activePolygonPoints.Clear();
            _statusMessage = "Region cleared (an elevation region needs at least three points).";
            await DrawAsync();
            return;
        }

        EnsureAreaLayers();
        var layer = _activeAreaLayer;
        if (layer is null)
        {
            _statusMessage = "Select a layer before placing an elevation region.";
            return;
        }

        var points = _activePolygonPoints
            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
            .ToList();
        var polygon = new AreaPolygonDto
        {
            FeatureType = ElevationRules.FeatureType,
            LayerIndex = layer.LayerIndex,
            Points = points,
            UseCurves = false,
            Elevation = ElevationRules.Normalize(new ElevationDto
            {
                HeightMeters = _newElevationHeight,
                SlopeAngle = _newElevationAngle,
                WallStyle = string.IsNullOrWhiteSpace(_newElevationWallStyle) ? null : _newElevationWallStyle
            }, points.Count)
        };

        var before = CaptureUndoState();
        _liveElevationPolygons.Add(polygon);
        _activePolygonPoints.Clear();
        if (!TryFinishElevationChange(before, out var message))
        {
            _liveElevationPolygons.Remove(polygon);
            _statusMessage = message;
            await DrawAsync();
            return;
        }

        var kind = polygon.Elevation.HeightMeters < 0f ? "Basin" : "Rise";
        _statusMessage = JoinStatus(
            $"{kind} of {ElevationRules.FormatHeight(polygon.Elevation.HeightMeters)} placed on {GetLayerLabel(layer)} (unsaved).",
            message);
        await DrawAsync();
    }

    // The slope width a region with these settings gets, for the options bar and inspector.
    private static string DescribeSlope(float heightMeters, float angleDegrees)
    {
        var width = ElevationRules.SlopeWidth(heightMeters, angleDegrees);
        return width <= 0.0001d ? "sheer cliff" : $"slope {MapScale.FormatDistance((float)width)} wide";
    }

    private float NewElevationHeight
    {
        get => _newElevationHeight;
        set => _newElevationHeight = ElevationRules.ClampHeight(value);
    }

    private float NewElevationAngle
    {
        get => _newElevationAngle;
        set => _newElevationAngle = ElevationRules.ClampAngle(value);
    }

    // Registry wall styles (type "cliff", kind "texture"; see ASSET_GUIDE.md). The built-in inked
    // cliff is always offered first, as the empty value.
    private IReadOnlyList<(string Id, string Label)> GetWallStyleOptions()
    {
        var options = new List<(string, string)> { (string.Empty, "Inked cliff") };
        foreach (var style in AssetCatalog.GetStyleIds("cliff"))
        {
            options.Add((style, AssetCatalog.GetStyleDisplayName("cliff", style) ?? style));
        }

        return options;
    }

    // ── Edit tool: selecting and reshaping regions ───────────────────────────────

    private float GetElevationBase(AreaPolygonDto polygon, ElevationModel terrain)
    {
        var region = terrain.RegionFor(polygon);
        if (region is not null)
        {
            return (float)region.BaseHeight;
        }

        return polygon.Points.Count > 0 ? terrain.HeightAt(polygon.Points[0].X, polygon.Points[0].Y) : 0f;
    }

    // The selected polygon as it is drawn, in flat map coordinates, for hit tests on its handles:
    // title areas stay flat, an elevation region's outline sits on the ground it rises from, and
    // land and water follow the ground. Mirrors the edit outline in mapDemo.js.
    private AreaPolygonDto GetDrawnEditPolygon(AreaPolygonDto polygon, ElevationModel terrain)
    {
        if (string.Equals(polygon.FeatureType, "Title", StringComparison.OrdinalIgnoreCase))
        {
            return polygon;
        }

        if (ElevationRules.IsElevation(polygon))
        {
            var baseHeight = ReferenceEquals(polygon, _editingPolygon) ? _editingElevationBase : GetElevationBase(polygon, terrain);
            return new AreaPolygonDto
            {
                FeatureType = polygon.FeatureType,
                Points = polygon.Points.Select(point => new MapPointDto { X = point.X, Y = point.Y - baseHeight }).ToList()
            };
        }

        if (terrain.IsEmpty)
        {
            return polygon;
        }

        return new AreaPolygonDto
        {
            FeatureType = polygon.FeatureType,
            Points = polygon.Points.Select(point => new MapPointDto { X = point.X, Y = DrawnY(terrain, point.X, point.Y) }).ToList()
        };
    }

    // The centre handle is drawn at the outline's centroid, raised like the outline.
    private bool IsNearDrawnCenter(AreaPolygonDto polygon, ElevationModel terrain, float mapX, float mapY, float threshold)
    {
        if (polygon.Points.Count == 0)
        {
            return false;
        }

        var center = GetPolygonCentroid(polygon.Points);
        var drawnY = string.Equals(polygon.FeatureType, "Title", StringComparison.OrdinalIgnoreCase)
            ? center.Y
            : ElevationRules.IsElevation(polygon)
                ? center.Y - (ReferenceEquals(polygon, _editingPolygon) ? _editingElevationBase : GetElevationBase(polygon, terrain))
                : DrawnY(terrain, center.X, center.Y);
        var dx = center.X - mapX;
        var dy = drawnY - mapY;
        return (dx * dx) + (dy * dy) <= threshold * threshold;
    }

    // Where a click on edge edgeIndex of the drawn outline lands on the real outline: the same
    // fraction of the way along the edge.
    private static (MapPointDto Point, float T) GetEditInsertPoint(AreaPolygonDto polygon, AreaPolygonDto drawn, int edgeIndex, float mapX, float mapY)
    {
        var count = polygon.Points.Count;
        var drawnStart = drawn.Points[edgeIndex];
        var drawnEnd = drawn.Points[(edgeIndex + 1) % count];
        var dx = drawnEnd.X - drawnStart.X;
        var dy = drawnEnd.Y - drawnStart.Y;
        var lengthSquared = (dx * dx) + (dy * dy);
        var t = lengthSquared <= float.Epsilon
            ? 0f
            : Math.Clamp(((mapX - drawnStart.X) * dx + (mapY - drawnStart.Y) * dy) / lengthSquared, 0f, 1f);
        var start = polygon.Points[edgeIndex];
        var end = polygon.Points[(edgeIndex + 1) % count];
        return (new MapPointDto { X = start.X + ((end.X - start.X) * t), Y = start.Y + ((end.Y - start.Y) * t) }, t);
    }

    // Keeps an elevation region's per-vertex angles in step with its points when a vertex is
    // inserted after edgeIndex. The new vertex continues the angle the edge already had there.
    private static void InsertElevationVertexAngle(AreaPolygonDto polygon, int edgeIndex, float t)
    {
        if (!ElevationRules.IsElevation(polygon))
        {
            return;
        }

        var settings = polygon.Elevation ??= new ElevationDto();
        // Points already holds the new vertex at edgeIndex + 1.
        var oldCount = polygon.Points.Count - 1;
        var angles = settings.VertexSlopeAngles ?? new List<float?>();
        while (angles.Count < oldCount) angles.Add(null);
        if (angles.Count > oldCount) angles.RemoveRange(oldCount, angles.Count - oldCount);

        var a = angles[edgeIndex];
        var b = angles[(edgeIndex + 1) % oldCount];
        float? inserted = null;
        if (a.HasValue || b.HasValue)
        {
            var start = a ?? settings.SlopeAngle;
            var end = b ?? settings.SlopeAngle;
            inserted = ElevationRules.ClampAngle(start + ((end - start) * t));
        }

        angles.Insert(edgeIndex + 1, inserted);
        settings.VertexSlopeAngles = angles;
    }

    // Inserts a vertex where the click meets an edge of the selected polygon and starts dragging it.
    private void InsertEditVertex(AreaPolygonDto polygon, AreaPolygonDto drawn, int edgeIndex, float mapX, float mapY)
    {
        var (point, t) = GetEditInsertPoint(polygon, drawn, edgeIndex, mapX, mapY);
        var insertIndex = edgeIndex + 1;
        if (ElevationRules.IsElevation(polygon))
        {
            if (polygon.Points.Count >= ElevationRules.MaxPoints)
            {
                _statusMessage = $"An elevation region can have at most {ElevationRules.MaxPoints:#,0} points.";
                return;
            }

            BeginElevationDragSnapshot();
        }

        PushUndoState();
        polygon.Points.Insert(insertIndex, point);
        InsertElevationVertexAngle(polygon, edgeIndex, t);
        _editingPointIndex = insertIndex;
        _editingEdgeIndex = -1;
        _isDraggingEditPoint = true;
        _statusMessage = "Vertex added. Drag to position.";
    }

    private void BeginElevationDragSnapshot()
    {
        if (!IsEditingElevation)
        {
            return;
        }

        _elevationDragStartPoints = _editingPolygon!.Points
            .Select(point => new MapPointDto { X = point.X, Y = point.Y })
            .ToList();
        _elevationDragStartAngles = _editingPolygon.Elevation?.VertexSlopeAngles?.ToList();
        _elevationDragDescendants = null;
        if (_isDraggingEditPolygon)
        {
            var region = CurrentElevation.RegionFor(_editingPolygon);
            if (region is not null && region.Children.Count > 0)
            {
                _elevationDragDescendants = new List<(AreaPolygonDto, List<MapPointDto>)>();
                var pending = new Stack<ElevationModel.Region>(region.Children);
                while (pending.Count > 0)
                {
                    var child = pending.Pop();
                    _elevationDragDescendants.Add((child.Polygon, child.Polygon.Points
                        .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                        .ToList()));
                    foreach (var grandchild in child.Children)
                    {
                        pending.Push(grandchild);
                    }
                }
            }
        }
    }

    // Moves the regions nested on the dragged region by the same offset as the region itself.
    private void MoveElevationDescendants(float dx, float dy)
    {
        if (_elevationDragDescendants is null)
        {
            return;
        }

        foreach (var (polygon, points) in _elevationDragDescendants)
        {
            polygon.Points = points
                .Select(point => new MapPointDto { X = point.X + dx, Y = point.Y + dy })
                .ToList();
        }
    }

    // Ends a drag of the selected region's outline: keeps it if it follows the rules (removing
    // objects left on a cliff), otherwise puts the outline back.
    private void FinishElevationDrag()
    {
        if (!IsEditingElevation)
        {
            return;
        }

        var polygon = _editingPolygon!;
        var start = _elevationDragStartPoints;
        var moved = start is null
            || start.Count != polygon.Points.Count
            || start.Where((point, i) => point.X != polygon.Points[i].X || point.Y != polygon.Points[i].Y).Any();
        if (!moved)
        {
            _statusMessage = _editingPointIndex >= 0
                ? "Point selected. Drag it to reshape the region, or give it its own slope angle in the panel."
                : "Elevation region selected.";
            _elevationDragStartPoints = null;
            _elevationDragStartAngles = null;
            _elevationDragDescendants = null;
            return;
        }

        if (TryFinishElevationChange(null, out var message))
        {
            _statusMessage = JoinStatus("Region reshaped (unsaved).", message);
        }
        else
        {
            if (_elevationDragStartPoints is not null)
            {
                polygon.Points = _elevationDragStartPoints;
                if (polygon.Elevation is not null)
                {
                    polygon.Elevation.VertexSlopeAngles = _elevationDragStartAngles ?? new List<float?>();
                }

                if (_editingPointIndex >= polygon.Points.Count)
                {
                    _editingPointIndex = -1;
                }

                MoveElevationDescendants(0f, 0f);
            }

            _statusMessage = $"{message} The region was put back.";
        }

        _elevationDragStartPoints = null;
        _elevationDragStartAngles = null;
        _elevationDragDescendants = null;
    }

    // Finds the elevation region a click in the Edit tool means: one whose drawn outline (vertex
    // or edge) is within threshold of the click, else (when allowInterior) the innermost region
    // under the cursor.
    private AreaPolygonDto? FindElevationRegionForEdit(
        float mapX,
        float mapY,
        float threshold,
        ElevationModel terrain,
        bool allowInterior,
        out int pointIndex)
    {
        pointIndex = -1;
        if (terrain.IsEmpty)
        {
            return null;
        }

        var thresholdSquared = threshold * threshold;
        AreaPolygonDto? best = null;
        var bestDistance = float.MaxValue;
        foreach (var region in terrain.Regions)
        {
            var points = region.Polygon.Points;
            var baseHeight = (float)region.BaseHeight;
            for (var i = 0; i < points.Count; i++)
            {
                var dx = points[i].X - mapX;
                var dy = (points[i].Y - baseHeight) - mapY;
                var distance = (dx * dx) + (dy * dy);
                if (distance <= thresholdSquared && distance < bestDistance)
                {
                    bestDistance = distance;
                    best = region.Polygon;
                    pointIndex = i;
                }
            }
        }

        if (best is not null)
        {
            return best;
        }

        foreach (var region in terrain.Regions)
        {
            var points = region.Polygon.Points;
            var baseHeight = (float)region.BaseHeight;
            for (var i = 0; i < points.Count; i++)
            {
                var a = points[i];
                var b = points[(i + 1) % points.Count];
                var closest = GetClosestPointOnSegment(
                    new MapPointDto { X = a.X, Y = a.Y - baseHeight },
                    new MapPointDto { X = b.X, Y = b.Y - baseHeight },
                    mapX,
                    mapY);
                var dx = closest.X - mapX;
                var dy = closest.Y - mapY;
                var distance = (dx * dx) + (dy * dy);
                if (distance <= thresholdSquared && distance < bestDistance)
                {
                    bestDistance = distance;
                    best = region.Polygon;
                }
            }
        }

        if (best is not null || !allowInterior)
        {
            return best;
        }

        var (groundX, groundY, _) = ToGround(mapX, mapY);
        return terrain.RegionAt(groundX, groundY)?.Polygon;
    }

    private void SelectElevationRegion(AreaPolygonDto polygon, ElevationModel terrain)
    {
        if (!ReferenceEquals(_editingPolygon, polygon))
        {
            if (_editingPolygon is not null || _editingPointFeature is not null || _editingTitleFeature is not null)
            {
                ClearEditSelection(false);
            }

            BeginUndoBatch(UndoBatchKind.Edit);
            _editingPolygon = polygon;
            _editingOriginalPoints = polygon.Points
                .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                .ToList();
            _editingElevationBase = GetElevationBase(polygon, terrain);
            polygon.Elevation = ElevationRules.Normalize(polygon.Elevation, polygon.Points.Count);
        }

        _editingPointIndex = -1;
        _editingEdgeIndex = -1;
        _isDraggingEditPoint = false;
        _isDraggingEditPolygon = false;
    }

    // Edit tool click on the map, after titles and objects had their chance. Returns true when
    // the click selected or reshaped an elevation region.
    private async Task<bool> TrySelectElevationRegionAsync(float mapX, float mapY, float hitRadius, ElevationModel terrain)
    {
        var allowInterior = _placementType is not (PlacementType.Land or PlacementType.Water);
        var hit = FindElevationRegionForEdit(mapX, mapY, hitRadius, terrain, allowInterior, out var pointIndex);
        if (hit is null)
        {
            return false;
        }

        SelectElevationRegion(hit, terrain);
        if (pointIndex >= 0)
        {
            _editingPointIndex = pointIndex;
            _isDraggingEditPoint = true;
            BeginElevationDragSnapshot();
            _statusMessage = "Adjusting region outline...";
        }
        else
        {
            _statusMessage = "Elevation region selected. Drag a point or the centre to reshape it; click an edge to add a point.";
        }

        await DrawAsync();
        return true;
    }

    // Where a dragged vertex of the selected polygon goes: on the ground under the cursor for land
    // and water, at the flat cursor for titles, and for an elevation region where its outline is
    // drawn (raised by the ground it sits on).
    private bool TryGetEditDragPoint(MouseEventArgs args, out float mapX, out float mapY)
    {
        if (_editingPolygon is null || string.Equals(_editingPolygon.FeatureType, "Title", StringComparison.OrdinalIgnoreCase))
        {
            return TryGetMapPoint(args, out mapX, out mapY);
        }

        if (ElevationRules.IsElevation(_editingPolygon))
        {
            var (rawX, rawY) = ScreenToMap((float)args.OffsetX, (float)args.OffsetY);
            var groundY = rawY + _editingElevationBase;
            mapX = 0f;
            mapY = 0f;
            if (rawX < 0f || rawX > MapWidth || groundY < 0f || groundY > MapHeight)
            {
                return false;
            }

            mapX = rawX;
            mapY = groundY;
            return true;
        }

        return TryGetGroundPoint(args, out mapX, out mapY);
    }

    // ── Edit tool: the region inspector ──────────────────────────────────────────

    private ElevationDto? EditingElevation => IsEditingElevation ? _editingPolygon!.Elevation : null;

    // Applies a change to the selected region's settings if the result follows the rules.
    private void ApplyElevationSetting(Action<ElevationDto> change, string successMessage)
    {
        var polygon = _editingPolygon;
        if (polygon is null || !ElevationRules.IsElevation(polygon))
        {
            return;
        }

        var settings = polygon.Elevation ??= ElevationRules.Normalize(null, polygon.Points.Count);
        var before = ElevationRules.Clone(settings);
        var undo = CaptureUndoState();
        change(settings);
        if (AreEqualByJson(before, settings))
        {
            return;
        }

        if (TryFinishElevationChange(undo, out var message))
        {
            _statusMessage = JoinStatus(successMessage, message);
        }
        else
        {
            polygon.Elevation = before;
            _statusMessage = message;
        }

        _ = InvokeAsync(DrawAsync);
    }

    private float EditingElevationHeight
    {
        get => EditingElevation?.HeightMeters ?? ElevationRules.DefaultHeightMeters;
        set => ApplyElevationSetting(settings => settings.HeightMeters = ElevationRules.ClampHeight(value), "Height updated (unsaved).");
    }

    private float EditingElevationAngle
    {
        get => EditingElevation?.SlopeAngle ?? ElevationRules.DefaultSlopeAngle;
        set => ApplyElevationSetting(settings => settings.SlopeAngle = ElevationRules.ClampAngle(value), "Slope updated (unsaved).");
    }

    private bool HasSelectedElevationVertex =>
        IsEditingElevation && _editingPointIndex >= 0 && _editingPointIndex < _editingPolygon!.Points.Count;

    private float? SelectedVertexAngleOverride =>
        HasSelectedElevationVertex
        && EditingElevation?.VertexSlopeAngles is { } angles
        && _editingPointIndex < angles.Count
            ? angles[_editingPointIndex]
            : null;

    private bool SelectedVertexAngleOverridden
    {
        get => SelectedVertexAngleOverride.HasValue;
        set
        {
            if (!HasSelectedElevationVertex || value == SelectedVertexAngleOverridden)
            {
                return;
            }

            var index = _editingPointIndex;
            ApplyElevationSetting(settings =>
            {
                settings.VertexSlopeAngles = ElevationRules.Normalize(settings, _editingPolygon!.Points.Count).VertexSlopeAngles;
                settings.VertexSlopeAngles[index] = value ? settings.SlopeAngle : null;
            }, value ? "This point now has its own slope angle (unsaved)." : "This point uses the region's slope again (unsaved).");
        }
    }

    private float SelectedVertexAngle
    {
        get => SelectedVertexAngleOverride ?? EditingElevationAngle;
        set
        {
            if (!HasSelectedElevationVertex)
            {
                return;
            }

            var index = _editingPointIndex;
            ApplyElevationSetting(settings =>
            {
                settings.VertexSlopeAngles = ElevationRules.Normalize(settings, _editingPolygon!.Points.Count).VertexSlopeAngles;
                settings.VertexSlopeAngles[index] = ElevationRules.ClampAngle(value);
            }, "Slope at this point updated (unsaved).");
        }
    }

    private string EditingElevationWallStyle
    {
        get => EditingElevation?.WallStyle ?? string.Empty;
        set => ApplyElevationSetting(
            settings => settings.WallStyle = string.IsNullOrWhiteSpace(value) ? null : value,
            "Wall style updated (unsaved).");
    }

    // Per-region overrides of the map-wide drawing settings: "default", "on" or "off".
    private static string ToTriState(bool? value) => value is null ? "default" : value.Value ? "on" : "off";

    private static bool? FromTriState(string? value) => value switch
    {
        "on" => true,
        "off" => false,
        _ => null
    };

    private static string DefaultLabel(bool mapValue) => $"Map default ({(mapValue ? "on" : "off")})";

    private void SetElevationOverride(string what, string? value)
    {
        var parsed = FromTriState(value);
        ApplyElevationSetting(settings =>
        {
            switch (what)
            {
                case "walls": settings.ShowWallFaces = parsed; break;
                case "hatching": settings.ShowHatching = parsed; break;
                case "contours": settings.ShowContours = parsed; break;
                case "rim": settings.ShowRimOutline = parsed; break;
            }
        }, "Region drawing updated (unsaved).");
    }

    private bool EditingElevationHasOwnContourInterval
    {
        get => EditingElevation?.ContourIntervalMeters is not null;
        set => ApplyElevationSetting(
            settings => settings.ContourIntervalMeters = value ? _elevationDisplay.ContourIntervalMeters : null,
            "Contour spacing updated (unsaved).");
    }

    private float EditingElevationContourInterval
    {
        get => EditingElevation?.ContourIntervalMeters ?? _elevationDisplay.ContourIntervalMeters;
        set => ApplyElevationSetting(
            settings => settings.ContourIntervalMeters = ElevationRules.ClampContourInterval(value),
            "Contour spacing updated (unsaved).");
    }

    // Height of the selected region's top above the map's base level, for the inspector.
    private float EditingElevationTopHeight => _editingElevationBase + EditingElevationHeight;

    private async Task DeleteEditingElevationRegionAsync()
    {
        var polygon = _editingPolygon;
        if (polygon is null || !ElevationRules.IsElevation(polygon))
        {
            return;
        }

        var index = _liveElevationPolygons.IndexOf(polygon);
        var before = CaptureUndoState();
        _liveElevationPolygons.Remove(polygon);
        if (!TryFinishElevationChange(before, out var message))
        {
            _liveElevationPolygons.Insert(Math.Max(0, index), polygon);
            _statusMessage = message;
            return;
        }

        ClearEditSelection(true);
        _statusMessage = JoinStatus("Elevation region deleted (unsaved).", message);
        await DrawAsync();
    }

    private async Task DeselectElevationRegionAsync()
    {
        ClearEditSelection(true);
        _statusMessage = "Elevation region deselected.";
        await DrawAsync();
    }

    // ── Eraser ───────────────────────────────────────────────────────────────────

    // Erases the innermost elevation region under the cursor on the active layer (regions nested
    // in it stay, now standing on the ground below).
    private bool TryEraseElevationAtPoint(float mapX, float mapY, out string? status)
    {
        status = null;
        var terrain = CurrentElevation;
        if (terrain.IsEmpty)
        {
            return false;
        }

        var (groundX, groundY, _) = ToGround(mapX, mapY);
        var region = terrain.RegionAt(groundX, groundY);
        var activeLayerIndex = _activeAreaLayer?.LayerIndex;
        while (region is not null && activeLayerIndex is not null && region.Polygon.LayerIndex != activeLayerIndex.Value)
        {
            region = region.Parent;
        }

        if (region is null)
        {
            return false;
        }

        var polygon = region.Polygon;
        if (ReferenceEquals(_editingPolygon, polygon))
        {
            ClearEditSelection(true);
        }

        var index = _liveElevationPolygons.IndexOf(polygon);
        _liveElevationPolygons.Remove(polygon);
        if (!TryFinishElevationChange(null, out var message))
        {
            _liveElevationPolygons.Insert(Math.Max(0, index), polygon);
            status = message;
            return false;
        }

        status = JoinStatus("Elevation region erased (unsaved).", message);
        return true;
    }

    // ── Map-wide drawing settings (Map style dialog) ─────────────────────────────

    private void UpdateElevationDisplay(Action<ElevationDisplayDto> change)
    {
        change(_elevationDisplay);
        _elevationDisplay = ElevationRules.Normalize(_elevationDisplay);
        _dirtyHint = true;
        _ = InvokeAsync(DrawAsync);
    }

    private bool ElevationShowWallFaces
    {
        get => _elevationDisplay.ShowWallFaces;
        set => UpdateElevationDisplay(display => display.ShowWallFaces = value);
    }

    private bool ElevationShowHatching
    {
        get => _elevationDisplay.ShowHatching;
        set => UpdateElevationDisplay(display => display.ShowHatching = value);
    }

    private bool ElevationShowContours
    {
        get => _elevationDisplay.ShowContours;
        set => UpdateElevationDisplay(display => display.ShowContours = value);
    }

    private bool ElevationShowRimOutline
    {
        get => _elevationDisplay.ShowRimOutline;
        set => UpdateElevationDisplay(display => display.ShowRimOutline = value);
    }

    private float ElevationContourInterval
    {
        get => _elevationDisplay.ContourIntervalMeters;
        set => UpdateElevationDisplay(display => display.ContourIntervalMeters = value);
    }

    // ── Layers panel ─────────────────────────────────────────────────────────────

    private int CountElevationRegionsOnLayer(int layerIndex) =>
        _liveElevationPolygons.Count(polygon => polygon.LayerIndex == layerIndex);
}
