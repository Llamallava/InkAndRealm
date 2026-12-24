using System.Collections.Immutable;
using InkAndRealm.Client.Pages.Editor.Services;
using InkAndRealm.Client.Pages.Editor.State;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;
using InkAndRealm.Shared.Structures;

namespace InkAndRealm.Client.Pages.Editor.Tools;

// A tool turns canvas intents into ChangeSets (refactor-plan.md, section I). The canvas side of each
// tool (ts/src/editor/tools.ts) previews locally; Activate tells it which controller to use.
public interface IEditorTool
{
    ToolKind Kind { get; }
    void Activate();
    void Deactivate() { }
    // True when the intent was handled.
    Task<bool> HandleAsync(CanvasIntent intent);
}

public abstract class EditorToolBase : IEditorTool
{
    protected EditorToolBase(EditorContext ctx)
    {
        Ctx = ctx;
    }

    protected EditorContext Ctx { get; }
    protected MapDocument Doc => Ctx.Document;
    protected EditorSession Session => Ctx.Session;

    public abstract ToolKind Kind { get; }
    public abstract void Activate();
    public virtual void Deactivate() { }
    public abstract Task<bool> HandleAsync(CanvasIntent intent);

    protected bool InsideMap(float x, float y) =>
        x >= 0f && y >= 0f && x <= Ctx.Settings.Width && y <= Ctx.Settings.Height;
}

// Creating placed things from the library selection.
public static class Placement
{
    public const string CharacterType = "character";
    // What a new title says until it is named (the inspector selects it for typing).
    public const string NewTitleName = "New title";
    public const string NewPinName = "New pin";
    public static bool IsNewName(string name) => name is NewTitleName or NewPinName;

    public static bool IsCharacter(string type) => string.Equals(type, CharacterType, StringComparison.OrdinalIgnoreCase);

    public static IMapEntity Create(EditorContext ctx, Guid layerId, float x, float y)
    {
        var session = ctx.Session;
        var type = session.PlaceType;
        var style = session.PlaceStyle;
        var version = ctx.Assets.GetLatestVersion(type, style);
        var seed = Random.Shared.Next();
        if (IsCharacter(type))
        {
            return new Character(Guid.NewGuid(), layerId, style, version, x, y, session.PlaceSize, seed,
                string.Empty, string.Empty, string.Empty, string.Empty);
        }
        return new PlacedObject(Guid.NewGuid(), layerId, type, style, "default", version, x, y, session.PlaceSize, 0f, false, seed);
    }

    // Width in meters of what is being placed (for scatter spacing).
    public static float FootprintMeters(EditorContext ctx)
    {
        var entry = ctx.Assets.Resolve(ctx.Session.PlaceType, ctx.Session.PlaceStyle);
        var width = entry?.Size?.Width ?? 6f;
        return MathF.Max(0.3f, width * ctx.Session.PlaceSize);
    }

    // Copies of the given objects, characters and titles, shifted together beside the originals
    // (the first offset that keeps them all on the map). A title copied with what it names follows
    // the copy; copied alone it stands free. Relationships are not copied. Copies that would stand
    // on a cliff are skipped and counted in `blocked`.
    public static List<IMapEntity> Duplicate(EditorContext ctx, IEnumerable<Guid> ids, out int blocked)
    {
        blocked = 0;
        var doc = ctx.Document;
        var sources = ids.Select(doc.Get)
            .Where(e => e is PlacedObject or Character or Title or Structure && ctx.CanEdit(((ILayered)e!).LayerId))
            .Cast<IMapEntity>()
            .ToList();
        var copies = new List<IMapEntity>();
        if (sources.Count == 0) return copies;

        var view = ctx.Session.ViewWidthMeters > 0f ? ctx.Session.ViewWidthMeters : ctx.Settings.Width;
        var step = MathF.Max(1f, view * 0.03f);
        var (width, height) = (ctx.Settings.Width, ctx.Settings.Height);
        var points = sources.Select(Position).ToList();
        var (dx, dy) = (step, step);
        foreach (var (cx, cy) in new[] { (1f, 1f), (1f, 0f), (0f, 1f), (-1f, 1f), (1f, -1f), (-1f, 0f), (0f, -1f), (-1f, -1f) })
        {
            if (points.All(p => p.X + cx * step is var x && x >= 0f && x <= width && p.Y + cy * step is var y && y >= 0f && y <= height))
            {
                (dx, dy) = (cx * step, cy * step);
                break;
            }
        }

        var newIds = sources.ToDictionary(s => s.Id, _ => Guid.NewGuid());
        foreach (var source in sources)
        {
            // A wall or fence moves as a whole (it may run a little past the map's edge).
            if (source is Structure wall)
            {
                if (StructureShape.FromEntity(wall)?.Moved(dx, dy) is { } moved && moved.Validate(width, height) is null)
                {
                    copies.Add(wall with { Id = newIds[wall.Id], Seed = Random.Shared.Next(), Data = moved.ToJson() });
                }
                continue;
            }
            var (x, y) = Position(source);
            x = Math.Clamp(x + dx, 0f, width);
            y = Math.Clamp(y + dy, 0f, height);
            if (source is PlacedObject or Character && ctx.Height.IsCliff(x, y))
            {
                blocked += 1;
                continue;
            }
            IMapEntity copy = source switch
            {
                PlacedObject o => o with { Id = newIds[o.Id], X = x, Y = y, Seed = Random.Shared.Next() },
                Character c => c with { Id = newIds[c.Id], X = x, Y = y, Seed = Random.Shared.Next() },
                Title t => t with
                {
                    Id = newIds[t.Id], X = x, Y = y,
                    TargetId = t.TargetId is { } target && newIds.TryGetValue(target, out var copied) ? copied : null,
                    Area = null // a named area is drawn in place; the copy starts as a plain label
                },
                _ => throw new InvalidOperationException()
            };
            copies.Add(copy);
        }
        // A title whose target was skipped (cliff) must not point at an id that was never created.
        var created = copies.Select(c => c.Id).ToHashSet();
        for (var i = 0; i < copies.Count; i++)
        {
            if (copies[i] is Title { TargetId: { } t } title && !created.Contains(t)) copies[i] = title with { TargetId = null };
        }
        return copies;

        static (float X, float Y) Position(IMapEntity e) => e switch
        {
            PlacedObject o => (o.X, o.Y),
            Character c => (c.X, c.Y),
            Title t => (t.X, t.Y),
            Structure w when StructureShape.FromEntity(w) is { Points.Length: > 0 } shape => (shape.Points[0].X, shape.Points[0].Y),
            _ => (0f, 0f)
        };
    }

    public static string Noun(IMapEntity? entity) => entity switch
    {
        Character => "character",
        PlacedObject o => o.AssetType switch { "tree" => "tree", "vegetation" => "plant", "house" => "building", "prop" => "prop", _ => "object" },
        Title t => t.Pin ? "pin" : "title",
        ElevationSource => "elevation region",
        River => "river",
        Structure st => StructureTool.Noun(st),
        _ => "item"
    };
}

// ── Select and move ──────────────────────────────────────────────────────────────

public sealed class SelectTool : EditorToolBase
{
    public SelectTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Select;

    public override void Activate() => Ctx.Bridge.SetTool(Ctx.ReadOnly ? "pan" : "select");

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        switch (intent.Type)
        {
            case "select":
                var ids = intent.Ids ?? new List<Guid>();
                if (intent.Mode == "replace") Session.Selection.Clear();
                foreach (var id in ids)
                {
                    if (intent.Mode == "toggle" && Session.Selection.Contains(id)) Session.Selection.Remove(id);
                    else if (Doc.Contains(id)) Session.Selection.Add(id);
                }
                Ctx.Bridge.SetSelection(Session.Selection);
                // A single selection opens its inspector; clicking empty ground closes it.
                if (Session.Selection.Count == 1) OpenInspector(Session.Selection.First());
                else if (Session.Selection.Count == 0) Session.ClosePanel();
                Ctx.RequestUi();
                return Task.FromResult(true);

            case "move":
                Move(intent.Moves ?? new List<CanvasIntent.MoveItem>());
                return Task.FromResult(true);

            default:
                return Task.FromResult(false);
        }
    }

    private void OpenInspector(Guid id)
    {
        switch (Doc.Get(id))
        {
            case PlacedObject: Session.OpenPanel(PanelKind.Object, id); break;
            case Character: Session.OpenPanel(PanelKind.Character, id); break;
            case Title: Session.OpenPanel(PanelKind.Title, id); break;
            case Structure: Session.OpenPanel(PanelKind.Structure, id); break;
        }
    }

    private void Move(List<CanvasIntent.MoveItem> moves)
    {
        var changes = new List<EntityChange>();
        var blocked = 0;
        foreach (var move in moves)
        {
            var entity = Doc.Get(move.Id);
            if (entity is not ILayered layered || !Ctx.CanEdit(layered.LayerId)) continue;
            var x = Math.Clamp(move.X, 0f, Ctx.Settings.Width);
            var y = Math.Clamp(move.Y, 0f, Ctx.Settings.Height);
            if (entity is PlacedObject or Character && Ctx.Height.IsCliff(x, y))
            {
                blocked += 1;
                continue;
            }
            IMapEntity? after = entity switch
            {
                PlacedObject o => o with { X = x, Y = y },
                Character c => c with { X = x, Y = y },
                Title t => t with { X = x, Y = y },
                _ => null
            };
            if (after is not null) changes.Add(EntityChange.Update(entity, after));
        }

        if (changes.Count > 0) Ctx.History.Execute(changes.Count == 1 ? $"Move {Placement.Noun(changes[0].Before)}" : $"Move {changes.Count} items", changes);
        if (blocked > 0) Ctx.Status(blocked == 1 ? "That spot is a cliff: nothing can stand there." : $"{blocked} items would land on a cliff and stayed put.");
    }
}

// ── Place one ────────────────────────────────────────────────────────────────────

public sealed class PlaceTool : EditorToolBase
{
    public PlaceTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Place;

    public override void Activate() => Ctx.Bridge.SetTool("place", new
    {
        assetType = Session.PlaceType,
        style = Session.PlaceStyle,
        size = Session.PlaceSize,
        assetVersion = Ctx.Assets.GetLatestVersion(Session.PlaceType, Session.PlaceStyle)
    });

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        if (intent.Type != "place") return Task.FromResult(false);
        if (!InsideMap(intent.X, intent.Y))
        {
            Ctx.Status("That's off the edge of the map.");
            return Task.FromResult(true);
        }
        if (Ctx.Height.IsCliff(intent.X, intent.Y))
        {
            Ctx.Status("That spot is a cliff: nothing can stand there.");
            return Task.FromResult(true);
        }
        var layer = Ctx.TargetLayer(out var problem);
        if (layer is null)
        {
            Ctx.Status(problem);
            return Task.FromResult(true);
        }

        var entity = Placement.Create(Ctx, layer.Id, intent.X, intent.Y);
        Ctx.History.Execute($"Place {Placement.Noun(entity)}", EntityChange.Create(entity));
        return Task.FromResult(true);
    }
}

// ── Scatter brush ──────────────────────────────────────────────────────────────────

public sealed class ScatterTool : EditorToolBase
{
    private const int MaxPerSegment = 400;
    private Transaction? _stroke;
    private float _lastX, _lastY;
    private bool _hasLast;
    private int _placed;

    public ScatterTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Scatter;

    public override void Activate() => Ctx.Bridge.SetTool("brush", new { radiusPx = Session.BrushSizePx, erase = false });

    public override void Deactivate() => EndStroke();

    // Meters between neighbors: density 1 is sparse (2.4 footprints), 10 is tight (0.7).
    private float Spacing => Placement.FootprintMeters(Ctx) * (2.4f - 1.7f * (Math.Clamp(Session.Density, 1, 10) - 1) / 9f);

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        if (intent.Type != "stroke") return Task.FromResult(false);
        if (intent.Erase)
        {
            // Right-drag or Shift erases what is being scattered.
            new EraseTool(Ctx).EraseAlong(intent, sameAsLibrary: true, ref _stroke, $"Erase {Session.PlaceStyle}");
            if (intent.Phase == "end") EndStroke();
            return Task.FromResult(true);
        }

        if (intent.Phase == "begin")
        {
            EndStroke();
            var layer = Ctx.TargetLayer(out var problem);
            if (layer is null)
            {
                Ctx.Status(problem);
                return Task.FromResult(true);
            }
            _stroke = Ctx.History.Begin($"Scatter {Ctx.Assets.GetStyleDisplayName(Session.PlaceType, Session.PlaceStyle) ?? Session.PlaceStyle}");
            _hasLast = false;
            _placed = 0;
        }

        if (_stroke is not null && intent.Points is { Length: >= 2 } points)
        {
            var layerId = Session.ActiveLayerId ?? Doc.DefaultLayer()!.Id;
            var created = new List<EntityChange>();
            var radius = MathF.Max(0.1f, intent.Radius);
            var spacing = Spacing;
            var step = MathF.Max(spacing, radius * 0.5f);
            for (var i = 0; i + 1 < points.Length; i += 2)
            {
                var x = points[i];
                var y = points[i + 1];
                if (!_hasLast)
                {
                    Stamp(x, y, radius, spacing, layerId, created);
                    _lastX = x;
                    _lastY = y;
                    _hasLast = true;
                    continue;
                }
                var dx = x - _lastX;
                var dy = y - _lastY;
                var distance = MathF.Sqrt(dx * dx + dy * dy);
                while (distance >= step && created.Count < MaxPerSegment)
                {
                    _lastX += dx / distance * step;
                    _lastY += dy / distance * step;
                    Stamp(_lastX, _lastY, radius, spacing, layerId, created);
                    dx = x - _lastX;
                    dy = y - _lastY;
                    distance = MathF.Sqrt(dx * dx + dy * dy);
                }
            }
            if (created.Count > 0)
            {
                _stroke.Apply(created);
                _placed += created.Count;
            }
        }

        if (intent.Phase == "end") EndStroke();
        return Task.FromResult(true);
    }

    private readonly List<Guid> _near = new();
    private readonly List<(float X, float Y)> _seeds = new();

    // Fills the brush circle with an even Poisson-disc pattern, grown from what already stands
    // nearby, so overlapping stamps and repeated strokes never stack or clump.
    private void Stamp(float cx, float cy, float radius, float spacing, Guid layerId, List<EntityChange> created)
    {
        var clearance = spacing * 0.92f;
        bool Blocked(float x, float y) =>
            !InsideMap(x, y) || Ctx.Positions.AnyNear(x, y, clearance) || NearCreated(created, x, y, clearance) || Ctx.Height.IsCliff(x, y);

        if (radius <= spacing * 0.75f)
        {
            // A brush smaller than the spacing places one at a time.
            if (created.Count < MaxPerSegment && !Blocked(cx, cy)) created.Add(EntityChange.Create(Placement.Create(Ctx, layerId, cx, cy)));
            return;
        }

        _seeds.Clear();
        _near.Clear();
        Ctx.Positions.Near(cx, cy, radius + 2f * clearance, _near);
        foreach (var id in _near)
        {
            switch (Doc.Get(id))
            {
                case PlacedObject o: _seeds.Add((o.X, o.Y)); break;
                case Character c: _seeds.Add((c.X, c.Y)); break;
            }
        }
        for (var i = Math.Max(0, created.Count - 120); i < created.Count; i += 1)
        {
            if (created[i].After is PlacedObject o) _seeds.Add((o.X, o.Y));
            else if (created[i].After is Character c) _seeds.Add((c.X, c.Y));
        }

        var points = PoissonDisc.FillCircle(cx, cy, radius, clearance, _seeds, Blocked, Random.Shared, MaxPerSegment - created.Count);
        foreach (var (x, y) in points)
        {
            created.Add(EntityChange.Create(Placement.Create(Ctx, layerId, x, y)));
        }
    }

    // Placed in this segment but not applied yet (the index sees them after Apply).
    private static bool NearCreated(List<EntityChange> created, float x, float y, float clearance)
    {
        var c2 = clearance * clearance;
        for (var i = Math.Max(0, created.Count - 120); i < created.Count; i += 1)
        {
            var (px, py) = created[i].After switch
            {
                PlacedObject o => (o.X, o.Y),
                Character c => (c.X, c.Y),
                _ => (float.NaN, float.NaN)
            };
            var dx = px - x;
            var dy = py - y;
            if (dx * dx + dy * dy < c2) return true;
        }
        return false;
    }

    private void EndStroke()
    {
        if (_stroke is null) return;
        var stroke = _stroke;
        _stroke = null;
        if (stroke.HasChanges)
        {
            stroke.Label = $"Scatter {_placed:#,0} {Ctx.Assets.GetStyleDisplayName(Session.PlaceType, Session.PlaceStyle) ?? Session.PlaceStyle}";
            stroke.Commit();
        }
        else
        {
            stroke.Rollback();
        }
    }
}

// ── Erase brush ─────────────────────────────────────────────────────────────────────

public sealed class EraseTool : EditorToolBase
{
    private Transaction? _stroke;

    public EraseTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Erase;

    public override void Activate() => Ctx.Bridge.SetTool("brush", new { radiusPx = Session.BrushSizePx, erase = true });

    public override void Deactivate()
    {
        _stroke?.Commit();
        _stroke = null;
    }

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        if (intent.Type != "stroke") return Task.FromResult(false);
        EraseAlong(intent, Session.EraseTarget == EraseTarget.SameAsLibrary, ref _stroke, "Erase");
        return Task.FromResult(true);
    }

    private bool Matches(IMapEntity entity, bool sameAsLibrary)
    {
        if (entity is not ILayered layered || !Ctx.CanEdit(layered.LayerId)) return false;
        if (sameAsLibrary)
        {
            return entity switch
            {
                PlacedObject o => string.Equals(o.AssetType, Session.PlaceType, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(o.Style, Session.PlaceStyle, StringComparison.OrdinalIgnoreCase),
                Character c => Placement.IsCharacter(Session.PlaceType)
                    && string.Equals(c.Style, Session.PlaceStyle, StringComparison.OrdinalIgnoreCase),
                _ => false
            };
        }
        return Session.EraseTarget switch
        {
            EraseTarget.Objects => entity is PlacedObject,
            EraseTarget.Characters => entity is Character,
            _ => true
        };
    }

    // Deletes what stands under the stroke, as one history entry per stroke.
    public void EraseAlong(CanvasIntent intent, bool sameAsLibrary, ref Transaction? stroke, string label)
    {
        if (intent.Phase == "begin")
        {
            stroke?.Commit();
            stroke = Ctx.History.Begin(label);
        }

        if (stroke is not null && intent.Points is { Length: >= 2 } points)
        {
            var hits = new List<Guid>();
            var radius = MathF.Max(0.1f, intent.Radius);
            for (var i = 0; i + 1 < points.Length; i += 2) Ctx.Positions.Near(points[i], points[i + 1], radius, hits);
            var ids = hits.Distinct().Where(id => Doc.Get(id) is { } e && Matches(e, sameAsLibrary)).ToList();
            if (ids.Count > 0) stroke.Apply(Doc.DeleteWithCascade(ids));
        }

        if (intent.Phase == "end" && stroke is not null)
        {
            var count = stroke.Peek().Changes.Count(c => c.After is null && c.Before is PlacedObject or Character);
            stroke.Label = count == 1 ? "Erase 1 item" : $"Erase {count:#,0} items";
            if (stroke.HasChanges) stroke.Commit(); else stroke.Rollback();
            stroke = null;
        }
    }
}

// ── Elevation: draw a new region ─────────────────────────────────────────────────────

public sealed class ElevationTool : EditorToolBase
{
    public ElevationTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Elevation;

    public override void Activate()
    {
        Ctx.Bridge.SetTool("polygon", new { mode = Session.ElevationLasso ? "lasso" : "both", flat = false, color = "#f6c343", minPoints = 3 });
        ElevationEditTool.ShowOutlines(Ctx, null);
        Doc.Changed -= OnDocumentChanged;
        Doc.Changed += OnDocumentChanged;
    }

    public override void Deactivate()
    {
        Doc.Changed -= OnDocumentChanged;
        Ctx.Bridge.SetOverlayShapes(Array.Empty<OverlayShape>());
    }

    // Undo, redo and layer changes move the outlines.
    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (HeightFieldBuilder.Affects(changeSet)) ElevationEditTool.ShowOutlines(Ctx, null);
    }

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        if (intent.Type != "polygon" || intent.Points is not { Length: >= 6 } flat) return Task.FromResult(false);
        var layer = Ctx.TargetLayer(out var problem);
        if (layer is null)
        {
            Ctx.Status(problem);
            return Task.FromResult(true);
        }

        var points = ElevationEditTool.ToPoints(flat, Ctx.Settings);
        if (points.Length > ElevationRules.MaxPoints) points = Simplify(points, ElevationRules.MaxPoints);
        var profile = SlopeProfile.Presets.FirstOrDefault(p => p.Id == Session.NewElevationProfile) ?? SlopeProfile.Presets[0];
        var source = RegionSource.Create(points, Session.NewElevationHeight, Session.NewElevationAngle) with
        {
            WallStyle = Session.NewElevationWallStyle,
            Profile = profile.Points is null ? null : profile.Points.ToImmutableArray()
        };
        source = source.Normalize();
        var id = Guid.NewGuid();
        var error = ElevationEditTool.ValidateWith(Ctx, id, source);
        if (error is not null)
        {
            Ctx.Status(error);
            return Task.FromResult(true);
        }

        var entity = source.ToEntity(id, layer.Id);
        Ctx.History.Execute(source.HeightMeters >= 0 ? "Raise ground" : "Lower ground", EntityChange.Create(entity));
        ElevationEditTool.ShowOutlines(Ctx, null);
        return Task.FromResult(true);
    }

    // Keeps every n-th point so a long lasso fits the point limit.
    private static ImmutableArray<MapPoint> Simplify(ImmutableArray<MapPoint> points, int max)
    {
        var step = (int)Math.Ceiling(points.Length / (double)max);
        return points.Where((_, i) => i % step == 0).ToImmutableArray();
    }
}

// ── Elevation: edit a region's outline (the inspector edits its numbers) ─────────────────

public sealed class ElevationEditTool : EditorToolBase
{
    public ElevationEditTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.ElevationEdit;

    public override void Activate()
    {
        Doc.Changed -= OnDocumentChanged;
        Doc.Changed += OnDocumentChanged;
        Refresh();
    }

    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (HeightFieldBuilder.Affects(changeSet)) Refresh();
    }

    public override void Deactivate()
    {
        Doc.Changed -= OnDocumentChanged;
        Session.EditingRegionId = null;
        Session.EditingVertex = null;
        if (Session.Panel == PanelKind.Elevation) Session.ClosePanel();
        Ctx.Bridge.SetOverlayShapes(Array.Empty<OverlayShape>());
    }

    // Shows the chosen region's handles, or lets the user pick one.
    public void Refresh()
    {
        var source = Session.EditingRegionId is { } id ? Doc.Get<ElevationSource>(id) : null;
        var region = source is null ? null : RegionSource.FromEntity(source);
        if (source is null || region is null || !Doc.IsLayerVisible(source.LayerId))
        {
            Session.EditingRegionId = null;
            if (Session.Panel == PanelKind.Elevation) Session.ClosePanel();
            Ctx.Bridge.SetTool("point", new { cursor = "pointer" });
            ShowOutlines(Ctx, null);
            return;
        }

        var baseZ = BaseOf(Ctx, source.Id);
        if (Session.EditingVertex is { } v && v >= region.Points.Length) Session.EditingVertex = null;
        Ctx.Bridge.SetTool("shapeEdit", new { points = Flatten(region.Points), flat = false, baseZ, color = "#f6c343", selected = Session.EditingVertex });
        ShowOutlines(Ctx, source.Id);
    }

    public static float BaseOf(EditorContext ctx, Guid regionId) =>
        (ctx.Height as RegionHeightField)?.Model.RegionFor(regionId) is { } r ? (float)r.BaseHeight : 0f;

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        switch (intent.Type)
        {
            case "click":
            {
                var model = (Ctx.Height as RegionHeightField)?.Model;
                var region = model?.RegionAt(intent.X, intent.Y);
                Session.EditingRegionId = region?.Id;
                Session.EditingVertex = null;
                if (region is not null) Session.OpenPanel(PanelKind.Elevation, region.Id);
                else if (Session.Panel == PanelKind.Elevation) Session.ClosePanel();
                Refresh();
                Ctx.RequestUi();
                return Task.FromResult(true);
            }
            case "vertex" when Session.EditingRegionId is not null:
                Session.EditingVertex = intent.Index;
                Ctx.RequestUi();
                return Task.FromResult(true);
            case "shapeEdit" when intent.Points is { Length: >= 6 } flat && Session.EditingRegionId is { } id:
            {
                var entity = Doc.Get<ElevationSource>(id);
                var region = entity is null ? null : RegionSource.FromEntity(entity);
                if (entity is null || region is null || !Ctx.CanEdit(entity.LayerId))
                {
                    Refresh();
                    return Task.FromResult(true);
                }

                var points = ToPoints(flat, Ctx.Settings);
                // Keep per-vertex angles on the points that survived (matched by position).
                var angles = new float?[points.Length];
                for (var i = 0; i < points.Length; i += 1)
                {
                    var j = region.Points.IndexOf(points[i]);
                    angles[i] = j >= 0 && j < region.VertexSlopeAngles.Length ? region.VertexSlopeAngles[j] : null;
                }
                var updated = (region with { Points = points, VertexSlopeAngles = angles.ToImmutableArray() }).Normalize();
                var error = ValidateWith(Ctx, id, updated);
                if (error is not null)
                {
                    Ctx.Status(error);
                    Refresh();
                    return Task.FromResult(true);
                }
                Ctx.History.Execute("Reshape elevation", EntityChange.Update(entity, updated.ToEntity(id, entity.LayerId)));
                Refresh();
                return Task.FromResult(true);
            }
            default:
                return Task.FromResult(false);
        }
    }

    public static ImmutableArray<MapPoint> ToPoints(float[] flat, MapSettings settings)
    {
        var builder = ImmutableArray.CreateBuilder<MapPoint>(flat.Length / 2);
        var marginX = settings.Width * 0.1f;
        var marginY = settings.Height * 0.1f;
        for (var i = 0; i + 1 < flat.Length; i += 2)
        {
            builder.Add(new MapPoint(
                Math.Clamp(flat[i], -marginX, settings.Width + marginX),
                Math.Clamp(flat[i + 1], -marginY, settings.Height + marginY)));
        }
        return builder.ToImmutable();
    }

    public static float[] Flatten(ImmutableArray<MapPoint> points)
    {
        var flat = new float[points.Length * 2];
        for (var i = 0; i < points.Length; i += 1)
        {
            flat[i * 2] = points[i].X;
            flat[i * 2 + 1] = points[i].Y;
        }
        return flat;
    }

    // Validates all visible regions with this one replaced (or added). Returns a message or null.
    public static string? ValidateWith(EditorContext ctx, Guid id, RegionSource region)
    {
        var specs = HeightFieldBuilder.VisibleRegions(ctx.Document).Where(s => s.Id != id).ToList();
        specs.Add(region.ToSpec(id));
        return ElevationModel.Validate(specs);
    }

    // Outlines of every visible region (the edited one highlighted) while elevation tools are active.
    public static void ShowOutlines(EditorContext ctx, Guid? highlighted)
    {
        var shapes = new List<OverlayShape>();
        foreach (var source in ctx.Document.ElevationSources.Values)
        {
            if (source.Id == highlighted || !ctx.Document.IsLayerVisible(source.LayerId)) continue;
            var region = RegionSource.FromEntity(source);
            if (region is null) continue;
            shapes.Add(new OverlayShape
            {
                Points = Flatten(region.Points),
                BaseZ = BaseOf(ctx, source.Id),
                Stroke = "rgba(246, 195, 67, 0.55)",
                Width = 1.25f,
                Dash = new[] { 6f, 4f }
            });
        }
        ctx.Bridge.SetOverlayShapes(shapes);
    }
}

// ── Land, water and biomes ────────────────────────────────────────────────────────────
// The canvas (ts/src/editor/regionTool.ts) previews the stroke and geometry.worker computes the
// chunks; these tools check and apply them as one undoable change (refactor-plan.md, section F2).

public abstract class RegionPaintTool : EditorToolBase
{
    public const string BiomeType = "land";
    // Water styles (swamp, deep ocean) are painted with the Biome tool too, kept on water.
    public const string WaterType = "water";
    // The water the map is made of: not offered as a style to paint.
    public const string BaseWaterStyle = "lake";
    public const string LandColor = "#6f8f4e";
    public const string WaterColor = "#2f6f9f";

    protected RegionPaintTool(EditorContext ctx) : base(ctx) { }

    protected static string ShapeName(RegionShape shape) => shape switch
    {
        RegionShape.Lasso => "lasso",
        RegionShape.Fill => "fill",
        _ => "brush"
    };

    public static string BiomeColor(string style) => style switch
    {
        "forest" => "#4f7a3a",
        "desert" => "#d8b56a",
        "plains" => "#a7bf6a",
        "swamp" => "#55684a",
        "deep-ocean" => "#2e5a78",
        _ => "#8a9a5b"
    };

    public static IEnumerable<string> WaterStyles(EditorContext ctx) =>
        ctx.Assets.GetStyleIds(WaterType).Where(s => s != BaseWaterStyle && !ctx.Assets.GetStyleIds(BiomeType).Contains(s));

    public static bool IsWaterStyle(EditorContext ctx, string style) => WaterStyles(ctx).Contains(style);

    public static string StyleName(EditorContext ctx, string style, bool onWater) =>
        (ctx.Assets.GetStyleDisplayName(onWater ? WaterType : BiomeType, style) ?? style).ToLowerInvariant();

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        switch (intent.Type)
        {
            case "notice":
                Ctx.Status(intent.Message);
                return Task.FromResult(true);
            case "region":
                Apply(Ctx, intent);
                return Task.FromResult(true);
            default:
                return Task.FromResult(false);
        }
    }

    // Also used for the starter land mass (which can arrive while any tool is active).
    public static void Apply(EditorContext ctx, CanvasIntent intent)
    {
        var doc = ctx.Document;
        var session = ctx.Session;
        var edits = intent.Edits ?? new List<ChunkEdit>();
        if (edits.Count == 0) return;
        var isBiome = intent.Op is "biome" or "biomeErase";
        var maskId = ctx.Settings.LandMaskId;

        if (!isBiome && ctx.Settings.CoastLocked)
        {
            ctx.Status("The coastline is locked. Unlock it in the layer panel to change land and water.");
            return;
        }
        if (!isBiome)
        {
            // Water trims biomes to the land, but not on locked or hidden layers (biomes are drawn
            // cut to the land anyway, so what is left under the water doesn't show).
            edits = edits.Where(e => e.OwnerId == maskId || doc.Get<BiomeRegion>(e.OwnerId) is not { } b || ctx.CanEdit(b.LayerId)).ToList();
        }

        BiomeRegion? newBiome = null;
        string label;
        if (isBiome)
        {
            if (intent.BiomeId is not { } biomeId)
            {
                return;
            }
            if (doc.Get<BiomeRegion>(biomeId) is { } biome)
            {
                if (!ctx.CanEdit(biome.LayerId))
                {
                    ctx.Status("That biome is on a locked or hidden layer.");
                    return;
                }
                label = $"{(intent.Op == "biome" ? "Paint" : "Erase")} {StyleName(ctx, biome.Style, biome.OnWater)}";
            }
            else
            {
                if (intent.Op != "biome") return;
                var layer = ctx.TargetLayer(out var problem);
                if (layer is null)
                {
                    ctx.Status(problem);
                    return;
                }
                var onWater = IsWaterStyle(ctx, session.BiomeStyle);
                newBiome = new BiomeRegion(biomeId, layer.Id, session.BiomeStyle, Random.Shared.Next(),
                    RegionEdits.DefaultEdgeSoftness(ctx.Settings), RegionEdits.NextBiomeOrder(doc, layer.Id), onWater);
                label = $"Paint {StyleName(ctx, session.BiomeStyle, onWater)}";
            }
        }
        else
        {
            label = intent.Shape switch
            {
                "generate" => "Starter land mass",
                "fill" => intent.Op == "land" ? "Fill lake" : "Flood land",
                _ => intent.Op == "land" ? "Paint land" : "Paint water"
            };
        }

        var changes = new List<EntityChange>();
        var error = RegionEdits.Build(doc, edits, newBiome, changes);
        if (error is not null)
        {
            ctx.Status(error);
            return;
        }
        if (changes.Count == 0) return;
        ctx.Execute(label, changes);

        if (newBiome is not null && doc.Contains(newBiome.Id))
        {
            // Later strokes continue this biome; the next "new" one gets a fresh id.
            session.BiomeTargetId = newBiome.Id;
            session.NextBiomeId = Guid.NewGuid();
            ctx.RequestUi();
        }
    }
}

public sealed class LandTool : RegionPaintTool
{
    public LandTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Land;

    public override void Activate() => Ctx.Bridge.SetTool("region", new
    {
        shape = ShapeName(Session.LandShape),
        op = Session.PaintWater ? "water" : "land",
        radiusPx = Session.RegionBrushPx,
        color = Session.PaintWater ? WaterColor : LandColor,
        eraseColor = Session.PaintWater ? LandColor : WaterColor
    });
}

public sealed class BiomeTool : RegionPaintTool
{
    public BiomeTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Biome;

    // The biome strokes go into: the chosen one if it still exists, else a new one (created by the
    // first stroke that paints something).
    public Guid TargetId
    {
        get
        {
            if (Session.BiomeTargetId is { } id && Doc.Get<BiomeRegion>(id) is { } biome && biome.Style == Session.BiomeStyle
                && (Session.ActiveLayerId is not { } layer || biome.LayerId == layer))
            {
                return id;
            }
            Session.BiomeTargetId = null;
            return Session.NextBiomeId;
        }
    }

    private Guid _sent;

    public override void Activate()
    {
        var target = TargetId;
        _sent = target;
        var existing = Doc.Get<BiomeRegion>(target);
        var style = existing?.Style ?? Session.BiomeStyle;
        Ctx.Bridge.SetTool("region", new
        {
            shape = ShapeName(Session.BiomeShape),
            op = "biome",
            biomeId = target,
            onWater = existing?.OnWater ?? IsWaterStyle(Ctx, style),
            radiusPx = Session.RegionBrushPx,
            color = BiomeColor(style),
            eraseColor = "#b04a3a"
        });
    }

    public override async Task<bool> HandleAsync(CanvasIntent intent)
    {
        var handled = await base.HandleAsync(intent);
        // A new biome was created: the canvas keeps painting into it. (Replacing the canvas tool
        // only when the target changes keeps the stroke preview up until the tiles redraw.)
        if (intent.Type == "region" && TargetId != _sent) Activate();
        return handled;
    }
}

// ── Rivers ───────────────────────────────────────────────────────────────────────────
// The canvas (ts/src/editor/riverTool.ts) draws, extends, joins and reshapes rivers and sends the
// whole path; this checks it and applies it as one change (refactor-plan.md, section G).

public sealed class RiverTool : EditorToolBase
{
    public RiverTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.River;

    public override void Activate()
    {
        Doc.Changed -= OnDocumentChanged;
        Doc.Changed += OnDocumentChanged;
        Refresh(force: true);
    }

    public override void Deactivate()
    {
        Doc.Changed -= OnDocumentChanged;
        _shown = null;
        Session.EditingRiverId = null;
        Session.EditingRiverVertex = null;
        if (Session.Panel == PanelKind.River) Session.ClosePanel();
    }

    private string? _shown;

    // Undo, redo and inspector edits move the handles.
    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (changeSet.Changes.Any(c => c.After is River || c.Before is River || c.After is Layer)) Refresh();
    }

    // The canvas tool, with handles on the river being edited (if it is still there and visible).
    public void Refresh(bool force = false)
    {
        var river = Session.EditingRiverId is { } id ? Doc.Get<River>(id) : null;
        if (river is null || !Doc.IsLayerVisible(river.LayerId))
        {
            Session.EditingRiverId = null;
            Session.EditingRiverVertex = null;
            if (Session.Panel == PanelKind.River) Session.ClosePanel();
            river = null;
        }

        var points = river is null ? null : RiverEdits.PointsOf(river);
        if (points is not null && Session.EditingRiverVertex is { } v && v >= points.Length / RiverEdits.Stride) Session.EditingRiverVertex = null;
        var options = new
        {
            widthPx = Session.RiverWidthPx,
            editing = river is null ? null : new
            {
                id = river.Id,
                points,
                joinsRiver = river.JoinsRiver,
                selected = Session.EditingRiverVertex,
                locked = !Ctx.CanEdit(river.LayerId)
            }
        };
        // Only replace the canvas tool when what it shows changed (keeps a drawing in progress).
        var json = System.Text.Json.JsonSerializer.Serialize(options);
        if (!force && json == _shown) return;
        _shown = json;
        Ctx.Bridge.SetTool("river", options);
    }

    public void Select(Guid? riverId)
    {
        Session.EditingRiverId = riverId;
        Session.EditingRiverVertex = null;
        if (riverId is { } id) Session.OpenPanel(PanelKind.River, id);
        else if (Session.Panel == PanelKind.River) Session.ClosePanel();
        Refresh();
        Ctx.RequestUi();
    }

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        switch (intent.Type)
        {
            case "notice":
                Ctx.Status(intent.Message);
                return Task.FromResult(true);
            case "click":
                Select(intent.HitKind == "river" && intent.HitId is { } hit && Doc.Get<River>(hit) is not null ? hit : null);
                return Task.FromResult(true);
            case "vertex" when Session.EditingRiverId is not null:
                Session.EditingRiverVertex = intent.Index;
                Refresh();
                Ctx.RequestUi();
                return Task.FromResult(true);
            case "river":
                Apply(intent);
                return Task.FromResult(true);
            default:
                return Task.FromResult(false);
        }
    }

    private void Apply(CanvasIntent intent)
    {
        var error = RiverEdits.Clean(Ctx.Settings, intent.Path, out var points);
        if (error is not null)
        {
            Ctx.Status(error);
            Refresh(force: true);
            return;
        }

        if (intent.Id is { } id)
        {
            var river = Doc.Get<River>(id);
            if (river is null || !Ctx.CanEdit(river.LayerId))
            {
                Ctx.Status(river is null ? "That river no longer exists." : "That river is on a locked or hidden layer.");
                Refresh(force: true);
                return;
            }
            error = RiverEdits.CheckJoin(Doc, id, intent.JoinsRiver);
            if (error is not null)
            {
                Ctx.Status(error);
                Refresh(force: true);
                return;
            }
            var updated = river with { Path = RiverEdits.Encode(points), JoinsRiver = intent.JoinsRiver };
            var label = intent.Op switch
            {
                "extend" => "Extend river",
                _ when updated.JoinsRiver != river.JoinsRiver && updated.JoinsRiver is not null => "Join river",
                _ => "Reshape river"
            };
            Ctx.Execute(label, EntityChange.Update(river, updated));
            if (intent.Op == "extend" && Session.EditingRiverId != id) Select(id);
            else Refresh(force: true);
            return;
        }

        var layer = Ctx.TargetLayer(out var problem);
        if (layer is null)
        {
            Ctx.Status(problem);
            Refresh(force: true);
            return;
        }
        var newId = Guid.NewGuid();
        error = RiverEdits.CheckJoin(Doc, newId, intent.JoinsRiver);
        if (error is not null)
        {
            Ctx.Status(error);
            Refresh(force: true);
            return;
        }
        var created = new River(newId, layer.Id, RiverEdits.Encode(points), RiverEdits.DefaultStyle, Random.Shared.Next(), intent.JoinsRiver);
        Ctx.Execute(intent.JoinsRiver is null ? "Draw river" : "Draw tributary", EntityChange.Create(created));
        Select(newId);
    }
}

// ── Walls and fences ─────────────────────────────────────────────────────────────────
// The canvas (ts/src/editor/structureTool.ts) draws and reshapes walls and fences and sends the whole
// shape; this checks it and applies it as one change. Sizes are true meters, within the style's ranges.

public sealed class StructureTool : EditorToolBase
{
    public StructureTool(EditorContext ctx) : base(ctx) { }

    public override ToolKind Kind => ToolKind.Structure;

    private string? _shown;

    public static string Noun(Structure structure) => Noun(StructureStyles.Find(structure.Style, structure.StyleVersion));

    public static string Noun(StructureStyle? style) => style?.Family == StructureStyles.FenceFamily ? "fence" : "wall";

    // The style new walls get, and their height and thickness (remembered per style).
    public static StructureStyle DrawStyle(EditorSession session) => StructureStyles.Find(session.StructureStyle) ?? StructureStyles.Default;

    public static (float Height, float Thickness) SizeFor(EditorSession session, StructureStyle style) =>
        session.StructureSizes.TryGetValue(style.Id, out var size)
            ? (style.Height.Clamp(size.Height), style.Thickness.Clamp(size.Thickness))
            : (style.Height.Default, style.Thickness.Default);

    public override void Activate()
    {
        Doc.Changed -= OnDocumentChanged;
        Doc.Changed += OnDocumentChanged;
        Refresh(force: true);
    }

    public override void Deactivate()
    {
        Doc.Changed -= OnDocumentChanged;
        _shown = null;
        Session.EditingStructureId = null;
        Session.EditingStructureVertex = null;
        Session.EditingStructureSegment = null;
        if (Session.Panel == PanelKind.Structure) Session.ClosePanel();
    }

    // Undo, redo and inspector edits move the handles.
    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (changeSet.Changes.Any(c => c.After is Structure || c.Before is Structure || c.After is Layer)) Refresh();
    }

    public void Refresh(bool force = false)
    {
        var wall = Session.EditingStructureId is { } id ? Doc.Get<Structure>(id) : null;
        if (wall is null || !Doc.IsLayerVisible(wall.LayerId))
        {
            if (Session.EditingStructureId is not null && Session.Panel == PanelKind.Structure) Session.ClosePanel();
            Session.EditingStructureId = null;
            Session.EditingStructureVertex = null;
            Session.EditingStructureSegment = null;
            wall = null;
        }
        var shape = wall is null ? null : StructureShape.FromEntity(wall);
        if (shape is not null)
        {
            if (Session.EditingStructureVertex is { } v && v >= shape.Points.Length) Session.EditingStructureVertex = null;
            if (Session.EditingStructureSegment is { } s && s >= shape.SegmentCount) Session.EditingStructureSegment = null;
        }

        var style = DrawStyle(Session);
        var (height, thickness) = SizeFor(Session, style);
        // Placing works on the edited wall's style when there is one.
        var placeStyle = wall is null ? style : StructureStyles.Find(wall.Style, wall.StyleVersion) ?? style;
        var options = new
        {
            style = style.Id,
            styleVersion = style.Version,
            height,
            thickness,
            mode = Session.StructureMode switch
            {
                StructureDrawMode.Rectangle => "rect",
                StructureDrawMode.Circle => "circle",
                _ => "path"
            },
            corners = Session.StructureCorners is { } c && style.Node(c) is { IsTower: true } ? c : null,
            place = Session.StructurePlace is { } p && (placeStyle.Node(p) is not null || wall is null) ? p : null,
            editing = wall is null ? null : new
            {
                id = wall.Id,
                data = wall.Data,
                style = wall.Style,
                styleVersion = wall.StyleVersion,
                seed = wall.Seed,
                vertex = Session.EditingStructureVertex,
                segment = Session.EditingStructureSegment,
                locked = !Ctx.CanEdit(wall.LayerId)
            }
        };
        // Only replace the canvas tool when what it shows changed (keeps a drawing in progress).
        var json = System.Text.Json.JsonSerializer.Serialize(options);
        if (!force && json == _shown) return;
        _shown = json;
        Ctx.Bridge.SetTool("structure", options);
    }

    public void Select(Guid? structureId)
    {
        Session.EditingStructureId = structureId;
        Session.EditingStructureVertex = null;
        Session.EditingStructureSegment = null;
        if (structureId is { } id) Session.OpenPanel(PanelKind.Structure, id);
        else if (Session.Panel == PanelKind.Structure) Session.ClosePanel();
        Refresh();
        Ctx.RequestUi();
    }

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        switch (intent.Type)
        {
            case "notice":
                Ctx.Status(intent.Message);
                return Task.FromResult(true);
            case "click":
                Select(intent.HitKind == "structure" && intent.HitId is { } hit && Doc.Get<Structure>(hit) is not null ? hit : null);
                return Task.FromResult(true);
            case "vertex" when Session.EditingStructureId is not null:
                Session.EditingStructureVertex = intent.Index;
                Session.EditingStructureSegment = null;
                Refresh();
                Ctx.RequestUi();
                return Task.FromResult(true);
            case "segment" when Session.EditingStructureId is not null:
                Session.EditingStructureSegment = intent.Index;
                Session.EditingStructureVertex = null;
                Refresh();
                Ctx.RequestUi();
                return Task.FromResult(true);
            case "structure":
                Apply(intent);
                return Task.FromResult(true);
            default:
                return Task.FromResult(false);
        }
    }

    private void Apply(CanvasIntent intent)
    {
        var shape = StructureShape.FromJson(intent.Data)?.Normalize();
        var error = shape is null ? "That wall couldn't be read." : shape.Validate(Ctx.Settings.Width, Ctx.Settings.Height);
        if (error is not null || shape is null)
        {
            Ctx.Status(error);
            Refresh(force: true);
            return;
        }
        var data = shape.ToJson();
        if (data.Length > StructureRules.MaxDataLength)
        {
            Ctx.Status("That wall is too detailed to save. Use fewer corners.");
            Refresh(force: true);
            return;
        }

        if (intent.Id is { } id)
        {
            var wall = Doc.Get<Structure>(id);
            if (wall is null || !Ctx.CanEdit(wall.LayerId))
            {
                Ctx.Status(wall is null ? "That wall no longer exists." : "That wall is on a locked or hidden layer.");
                Refresh(force: true);
                return;
            }
            var style = StructureStyles.Find(wall.Style, wall.StyleVersion);
            shape = style is null ? shape : shape with
            {
                Height = style.Height.Clamp(shape.Height),
                Thickness = style.Thickness.Clamp(shape.Thickness)
            };
            data = shape.Normalize().ToJson();
            Session.EditingStructureId = id;
            Session.EditingStructureVertex = intent.Vertex is { } v && v >= 0 && v < shape.Points.Length ? v : null;
            Session.EditingStructureSegment = intent.Segment is { } sg && sg >= 0 && sg < shape.SegmentCount ? sg : null;
            Session.OpenPanel(PanelKind.Structure, id);
            if (data != wall.Data)
            {
                Ctx.Execute(EditLabel(StructureShape.FromEntity(wall), shape, style), EntityChange.Update(wall, wall with { Data = data }));
            }
            Refresh(force: true);
            Ctx.RequestUi();
            return;
        }

        var layer = Ctx.TargetLayer(out var problem);
        if (layer is null)
        {
            Ctx.Status(problem);
            Refresh(force: true);
            return;
        }
        var drawStyle = DrawStyle(Session);
        shape = shape with
        {
            Height = drawStyle.Height.Clamp(shape.Height),
            Thickness = drawStyle.Thickness.Clamp(shape.Thickness),
            Nodes = shape.Nodes.Select(n => n is not null && drawStyle.Node(n.Kind) is not null ? n : null).ToImmutableArray()
        };
        var created = new Structure(Guid.NewGuid(), layer.Id, drawStyle.Id, drawStyle.Version, Random.Shared.Next(), shape.Normalize().ToJson());
        Ctx.Execute($"Draw {Noun(drawStyle)}", EntityChange.Create(created));
        Select(created.Id);
    }

    // What the canvas did, for the undo list.
    private static string EditLabel(StructureShape? before, StructureShape after, StructureStyle? style)
    {
        var noun = Noun(style);
        if (before is null) return $"Reshape {noun}";
        if (!before.Closed && after.Closed) return $"Close {noun}";
        if (before.Points.Length == after.Points.Length)
        {
            var nodesBefore = before.Nodes.IsDefault ? 0 : before.Nodes.Count(n => n is not null);
            var nodesAfter = after.Nodes.IsDefault ? 0 : after.Nodes.Count(n => n is not null);
            if (nodesAfter > nodesBefore) return $"Add {NodeName(style, after, before)}";
            if (nodesAfter < nodesBefore) return $"Remove {NodeName(style, before, after)}";
            var dx = after.Points[0].X - before.Points[0].X;
            var dy = after.Points[0].Y - before.Points[0].Y;
            if ((dx != 0 || dy != 0) && before.Points.Zip(after.Points).All(p => MathF.Abs(p.Second.X - p.First.X - dx) < 1e-3f && MathF.Abs(p.Second.Y - p.First.Y - dy) < 1e-3f))
            {
                return $"Move {noun}";
            }
            if (!before.Bulges.SequenceEqual(after.Bulges)) return $"Curve {noun}";
            return $"Reshape {noun}";
        }
        if (after.Points.Length > before.Points.Length)
        {
            var added = after.Nodes.Count(n => n is not null) > before.Nodes.Count(n => n is not null);
            if (added && after.Points.Length == before.Points.Length + 1) return $"Add {NodeName(style, after, before)}";
            return after.Points.Length - before.Points.Length > 1 ? $"Extend {noun}" : $"Add corner to {noun}";
        }
        return $"Remove corner from {noun}";
    }

    // The name of a node kind `more` has more of than `less` (e.g. "round tower").
    private static string NodeName(StructureStyle? style, StructureShape more, StructureShape less)
    {
        foreach (var kind in more.Nodes.Where(n => n is not null).Select(n => n!.Kind).Distinct())
        {
            if (more.CountNodes(n => n.Kind == kind) > less.CountNodes(n => n.Kind == kind))
            {
                return (style?.Node(kind)?.Name ?? kind.Replace('-', ' ')).ToLowerInvariant();
            }
        }
        return "tower";
    }
}

// ── Titles ───────────────────────────────────────────────────────────────────────────

// Titles name places and things; pins (pin: true) mark a spot with notes for players and the GM.
public sealed class TitleTool : EditorToolBase
{
    private readonly bool _pin;

    public TitleTool(EditorContext ctx, bool pin = false) : base(ctx) => _pin = pin;

    public override ToolKind Kind => _pin ? ToolKind.Pin : ToolKind.Title;

    public override void Activate() => Ctx.Bridge.SetTool("point", new { cursor = _pin ? "crosshair" : "text" });

    public override Task<bool> HandleAsync(CanvasIntent intent)
    {
        if (intent.Type != "click") return Task.FromResult(false);
        var layer = Ctx.TargetLayer(out var problem);
        if (layer is null)
        {
            Ctx.Status(problem);
            return Task.FromResult(true);
        }

        if (_pin)
        {
            // A pin marks the exact spot clicked, on whatever is there.
            Add(new Title(Guid.NewGuid(), layer.Id, Placement.NewPinName, intent.X, intent.Y, Session.TitleSize, null, null, Pin: true), "Add pin");
            return Task.FromResult(true);
        }

        // Clicking a thing names it: the title is attached to it and goes where it goes.
        var target = intent.HitId is { } hit && Doc.Contains(hit) ? hit : (Guid?)null;
        var (x, y) = (intent.X, intent.Y);
        if (target is { } t && Doc.Get(t) is PlacedObject o) (x, y) = (o.X, o.Y + 1.5f);
        else if (target is { } tc && Doc.Get(tc) is Character c) (x, y) = (c.X, c.Y + 1f);
        var name = target is { } tt && Doc.Get(tt) is Character ch && !string.IsNullOrWhiteSpace(ch.Name) ? ch.Name : Placement.NewTitleName;
        Add(new Title(Guid.NewGuid(), layer.Id, name, x, y, Session.TitleSize, target, null), "Add title");
        return Task.FromResult(true);
    }

    private void Add(Title title, string label)
    {
        Ctx.History.Execute(label, EntityChange.Create(title));
        Session.Selection.Clear();
        Session.Selection.Add(title.Id);
        Ctx.Bridge.SetSelection(Session.Selection);
        Session.OpenPanel(PanelKind.Title, title.Id);
        Ctx.RequestUi();
    }
}
