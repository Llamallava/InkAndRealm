using System.Collections.Immutable;
using System.Text.Json;
using System.Text.Json.Serialization;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;

namespace InkAndRealm.Shared.Structures;

// Hard limits of any structure, whatever its style (a style's own ranges sit inside these).
public static class StructureRules
{
    public const int MaxPoints = 1000;
    public const float MinHeight = 0.3f, MaxHeight = 80f;
    public const float MinThickness = 0.03f, MaxThickness = 20f;
    public const float MinNodeSize = 0.5f, MaxNodeSize = 60f;
    public const float MaxNodeHeight = 120f;
    public const float MaxBulge = 1f; // a half circle
    public const int MaxDataLength = 200_000;
    public const int MaxSkins = 16;
    public const int MaxSkinIdLength = 64;
}

// A tower, gatehouse or gate at one vertex. Sizes left null follow the style's defaults for the
// wall's height and thickness there.
public sealed record StructureNode(
    string Kind,
    float? R = null,
    float? W = null,
    float? D = null,
    float? H = null,
    float? Gw = null,
    float? Gh = null,
    string? Roof = null);

// One segment's own settings: its own height, or a gap (no wall at all: a breach, a ford, a lane).
public sealed record StructureSegment(float? H = null, bool Gap = false)
{
    public bool IsEmpty => H is null && !Gap;
}

// A surface asset on one of the style's materials (ASSET_GUIDE.md, section 11a): a style of the
// registry texture type the material names ("masonry" for stone), pinned to the version that was
// latest when it was chosen (null: follow the latest, as for assets without a version yet).
public sealed record StructureSkin(string Style, int? Version = null);

// A structure's shape: Structure.Data (JSON, see Json below; ts/src/shared/structures.ts reads the
// same JSON). Points in meters. Bulges: one per segment (segment i runs from point i to i + 1, the
// last back to point 0 when closed), the tangent of a quarter of the arc's angle (0 straight, 1 a
// half circle; positive bulges toward the left of the segment's direction, (-dy, dx)).
public sealed record StructureShape(
    ImmutableArray<MapPoint> Points,
    bool Closed,
    float Height,
    float Thickness,
    ImmutableArray<float> Bulges,
    ImmutableArray<StructureSegment?> Segments,
    ImmutableArray<StructureNode?> Nodes,
    bool Flip = false,
    ImmutableSortedDictionary<string, StructureSkin>? Skins = null)
{
    public int SegmentCount => Points.IsDefaultOrEmpty ? 0 : Closed ? Points.Length : Points.Length - 1;

    public static StructureShape Create(IEnumerable<MapPoint> points, bool closed, float height, float thickness, IEnumerable<float>? bulges = null)
    {
        var array = points.ToImmutableArray();
        var shape = new StructureShape(array, closed, height, thickness, (bulges ?? Array.Empty<float>()).ToImmutableArray(),
            ImmutableArray<StructureSegment?>.Empty, ImmutableArray<StructureNode?>.Empty);
        return shape.Normalize();
    }

    public float BulgeOf(int segment) => !Bulges.IsDefault && segment >= 0 && segment < Bulges.Length ? Bulges[segment] : 0f;
    public StructureSegment? SegmentOf(int segment) => !Segments.IsDefault && segment >= 0 && segment < Segments.Length ? Segments[segment] : null;
    public StructureNode? NodeOf(int vertex) => !Nodes.IsDefault && vertex >= 0 && vertex < Nodes.Length ? Nodes[vertex] : null;
    public float HeightOf(int segment) => SegmentOf(segment)?.H ?? Height;
    public StructureSkin? SkinOf(string material) => Skins is not null && Skins.TryGetValue(material, out var skin) ? skin : null;

    // Every value inside the limits, consecutive repeats dropped, one bulge, segment and node slot
    // per segment / vertex (closed needs 3 points, open 2; fewer stays as is for Validate to refuse).
    public StructureShape Normalize()
    {
        var src = Points.IsDefault ? ImmutableArray<MapPoint>.Empty : Points;
        var keep = new List<int>(src.Length);
        for (var i = 0; i < src.Length && keep.Count < StructureRules.MaxPoints; i++)
        {
            var p = src[i];
            if (!float.IsFinite(p.X) || !float.IsFinite(p.Y)) continue;
            if (keep.Count > 0 && Near(src[keep[^1]], p)) continue;
            keep.Add(i);
        }
        if (Closed && keep.Count > 1 && Near(src[keep[0]], src[keep[^1]])) keep.RemoveAt(keep.Count - 1);

        var points = keep.Select(i => src[i]).ToImmutableArray();
        var segCount = points.Length == 0 ? 0 : Closed ? points.Length : points.Length - 1;
        var bulges = new float[segCount];
        var segments = new StructureSegment?[segCount];
        for (var s = 0; s < segCount; s++)
        {
            // A segment keeps the bulge of the segment that started at the same kept point.
            var from = keep[s];
            var b = BulgeOf(from);
            bulges[s] = float.IsFinite(b) ? Math.Clamp(b, -StructureRules.MaxBulge, StructureRules.MaxBulge) : 0f;
            if (MathF.Abs(bulges[s]) < 1e-4f) bulges[s] = 0f;
            segments[s] = CleanSegment(SegmentOf(from));
        }
        var nodes = keep.Select(i => CleanNode(NodeOf(i))).ToArray();

        return this with
        {
            Points = points,
            Height = Clamp(Height, StructureRules.MinHeight, StructureRules.MaxHeight, 3f),
            Thickness = Clamp(Thickness, StructureRules.MinThickness, StructureRules.MaxThickness, 0.5f),
            Bulges = bulges.ToImmutableArray(),
            Segments = segments.ToImmutableArray(),
            Nodes = nodes.ToImmutableArray(),
            Skins = CleanSkins(Skins)
        };
    }

    // Ids that look like registry ids (lowercase kebab-case), versions 1 and up; empty is null.
    private static ImmutableSortedDictionary<string, StructureSkin>? CleanSkins(ImmutableSortedDictionary<string, StructureSkin>? skins)
    {
        if (skins is null || skins.Count == 0) return null;
        var builder = ImmutableSortedDictionary.CreateBuilder<string, StructureSkin>(StringComparer.Ordinal);
        foreach (var (material, skin) in skins)
        {
            if (builder.Count >= StructureRules.MaxSkins) break;
            if (!IsId(material) || skin is null || !IsId(skin.Style)) continue;
            builder[material] = new StructureSkin(skin.Style, skin.Version is > 0 ? skin.Version : null);
        }
        return builder.Count == 0 ? null : builder.ToImmutable();
    }

    private static bool IsId(string? id) =>
        !string.IsNullOrEmpty(id) && id.Length <= StructureRules.MaxSkinIdLength
        && id.All(c => c is (>= 'a' and <= 'z') or (>= '0' and <= '9') or '-')
        && id[0] != '-' && id[^1] != '-';

    private static bool Near(MapPoint a, MapPoint b) => MathF.Abs(a.X - b.X) < 1e-3f && MathF.Abs(a.Y - b.Y) < 1e-3f;

    private static float Clamp(float v, float min, float max, float fallback) => float.IsFinite(v) ? Math.Clamp(v, min, max) : fallback;

    private static float? Clamp(float? v, float min, float max) =>
        v is { } x && float.IsFinite(x) ? Math.Clamp(x, min, max) : null;

    private static StructureSegment? CleanSegment(StructureSegment? s)
    {
        if (s is null) return null;
        var clean = new StructureSegment(Clamp(s.H, StructureRules.MinHeight, StructureRules.MaxHeight), s.Gap);
        return clean.IsEmpty ? null : clean;
    }

    private static StructureNode? CleanNode(StructureNode? n)
    {
        if (n is null || !StructureNodeKinds.IsKnown(n.Kind)) return null;
        return new StructureNode(
            n.Kind,
            Clamp(n.R, StructureRules.MinNodeSize, StructureRules.MaxNodeSize),
            Clamp(n.W, StructureRules.MinNodeSize, StructureRules.MaxNodeSize),
            Clamp(n.D, StructureRules.MinNodeSize, StructureRules.MaxNodeSize),
            Clamp(n.H, StructureRules.MinHeight, StructureRules.MaxNodeHeight),
            Clamp(n.Gw, StructureRules.MinNodeSize, StructureRules.MaxNodeSize),
            Clamp(n.Gh, StructureRules.MinHeight, StructureRules.MaxNodeHeight),
            n.Roof is "flat" or "cone" or "pyramid" ? n.Roof : null);
    }

    // An error message for a shape that can't be saved, or null. Points may lie up to 10% of the
    // map's size outside it (like rivers).
    public string? Validate(float mapWidth, float mapHeight)
    {
        var need = Closed ? 3 : 2;
        if (Points.IsDefault || Points.Length < need) return Closed ? "A closed wall needs at least three points." : "A wall needs at least two points.";
        if (Points.Length > StructureRules.MaxPoints) return $"A wall can have at most {StructureRules.MaxPoints} points.";
        var margin = MathF.Max(mapWidth, mapHeight) * 0.1f;
        foreach (var p in Points)
        {
            if (!float.IsFinite(p.X) || !float.IsFinite(p.Y)) return "That wall has an invalid point.";
            if (p.X < -margin || p.Y < -margin || p.X > mapWidth + margin || p.Y > mapHeight + margin) return "That wall goes too far outside the map.";
        }
        if (!float.IsFinite(Height) || Height < StructureRules.MinHeight || Height > StructureRules.MaxHeight) return "That wall's height is out of range.";
        if (!float.IsFinite(Thickness) || Thickness < StructureRules.MinThickness || Thickness > StructureRules.MaxThickness) return "That wall's thickness is out of range.";
        if (!Bulges.IsDefault && Bulges.Any(b => !float.IsFinite(b) || MathF.Abs(b) > StructureRules.MaxBulge)) return "That wall has an invalid curve.";
        if (!Bulges.IsDefault && Bulges.Length > SegmentCount) return "That wall has too many curves.";
        if (!Segments.IsDefault && Segments.Length > SegmentCount) return "That wall has too many segment settings.";
        if (!Nodes.IsDefault && Nodes.Length > Points.Length) return "That wall has too many towers or gates.";
        if (!Nodes.IsDefault && Nodes.Any(n => n is not null && !StructureNodeKinds.IsKnown(n.Kind))) return "That wall has an unknown kind of tower or gate.";
        // The editor always saves normalized shapes; anything else was not made by it.
        return ToJson() == Normalize().ToJson() ? null : "That wall's settings are out of range.";
    }

    // ---- Geometry (lengths and areas for the inspector; the renderer has its own, finer version) ----

    // The segment's arc: center, radius and signed sweep (0 radius: straight).
    public static (MapPoint Center, float Radius, float Sweep) Arc(MapPoint a, MapPoint b, float bulge)
    {
        if (MathF.Abs(bulge) < 1e-6f) return (default, 0f, 0f);
        var dx = b.X - a.X;
        var dy = b.Y - a.Y;
        var chord = MathF.Sqrt(dx * dx + dy * dy);
        if (chord < 1e-6f) return (default, 0f, 0f);
        var sweep = 4f * MathF.Atan(bulge);
        var radius = chord * (1 + bulge * bulge) / (4 * MathF.Abs(bulge));
        // The center lies on the chord's perpendicular, on the side away from the bulge.
        var mx = (a.X + b.X) / 2;
        var my = (a.Y + b.Y) / 2;
        var nx = -dy / chord;
        var ny = dx / chord;
        var sagitta = bulge * chord / 2;
        var toCenter = sagitta - MathF.Sign(bulge) * radius; // along n from the midpoint
        return (new MapPoint(mx + nx * toCenter, my + ny * toCenter), radius, sweep);
    }

    // Points along the line with arcs split into steps of at most maxStep radians.
    public List<MapPoint> Tessellate(float maxStep = MathF.PI / 36)
    {
        var result = new List<MapPoint>();
        var n = SegmentCount;
        if (n == 0) return result;
        result.Add(Points[0]);
        for (var s = 0; s < n; s++)
        {
            var a = Points[s];
            var b = Points[(s + 1) % Points.Length];
            var (c, r, sweep) = Arc(a, b, BulgeOf(s));
            if (r > 0)
            {
                var steps = Math.Max(1, (int)MathF.Ceiling(MathF.Abs(sweep) / maxStep));
                var start = MathF.Atan2(a.Y - c.Y, a.X - c.X);
                var dir = ArcDirection(a, b, c, BulgeOf(s));
                for (var k = 1; k < steps; k++)
                {
                    var ang = start + dir * MathF.Abs(sweep) * k / steps;
                    result.Add(new MapPoint(c.X + MathF.Cos(ang) * r, c.Y + MathF.Sin(ang) * r));
                }
            }
            result.Add(b);
        }
        if (Closed && result.Count > 1) result.RemoveAt(result.Count - 1);
        return result;
    }

    // +1 or -1: the direction of increasing angle that runs from a to b through the arc's bulge.
    private static float ArcDirection(MapPoint a, MapPoint b, MapPoint c, float bulge)
    {
        var dx = b.X - a.X;
        var dy = b.Y - a.Y;
        // Mid-arc point: the chord midpoint pushed out along (-dy, dx) by the sagitta.
        var chord = MathF.Sqrt(dx * dx + dy * dy);
        var sag = bulge * chord / 2;
        var mx = (a.X + b.X) / 2 - dy / chord * sag;
        var my = (a.Y + b.Y) / 2 + dx / chord * sag;
        // Cross product of (a - c) and (m - c): positive means counter-clockwise in math terms.
        var cross = (a.X - c.X) * (my - c.Y) - (a.Y - c.Y) * (mx - c.X);
        return cross >= 0 ? 1f : -1f;
    }

    public float SegmentLength(int segment)
    {
        var a = Points[segment];
        var b = Points[(segment + 1) % Points.Length];
        var (_, r, sweep) = Arc(a, b, BulgeOf(segment));
        if (r > 0) return r * MathF.Abs(sweep);
        return MathF.Sqrt((b.X - a.X) * (b.X - a.X) + (b.Y - a.Y) * (b.Y - a.Y));
    }

    // Length along the centre line, gaps included.
    public float Length
    {
        get
        {
            var total = 0f;
            for (var s = 0; s < SegmentCount; s++) total += SegmentLength(s);
            return total;
        }
    }

    // Area enclosed by a closed line (square meters), 0 when open.
    public float EnclosedArea
    {
        get
        {
            if (!Closed) return 0f;
            var pts = Tessellate();
            var a = 0d;
            for (int i = 0, j = pts.Count - 1; i < pts.Count; j = i++)
            {
                a += (double)pts[j].X * pts[i].Y - (double)pts[i].X * pts[j].Y;
            }
            return (float)Math.Abs(a / 2);
        }
    }

    public RectF Bounds => Points.IsDefaultOrEmpty ? default : RectF.Around(Tessellate());

    // ---- JSON ----

    public string ToJson()
    {
        var json = new Json
        {
            Pts = new float[Points.Length * 2],
            Closed = Closed ? true : null,
            H = Height,
            T = Thickness,
            Bulge = !Bulges.IsDefault && Bulges.Any(b => b != 0) ? Bulges.ToArray() : null,
            Segs = !Segments.IsDefault && Segments.Any(s => s is not null)
                ? Segments.Select(s => s is null ? null : new SegJson { H = s.H, Gap = s.Gap ? true : null }).ToArray()
                : null,
            Nodes = !Nodes.IsDefault && Nodes.Any(n => n is not null)
                ? Nodes.Select(n => n is null ? null : new NodeJson { K = n.Kind, R = n.R, W = n.W, D = n.D, H = n.H, Gw = n.Gw, Gh = n.Gh, Roof = n.Roof }).ToArray()
                : null,
            Flip = Flip ? true : null,
            Skin = Skins is { Count: > 0 }
                ? new SortedDictionary<string, SkinJson?>(Skins.ToDictionary(p => p.Key, p => (SkinJson?)new SkinJson { S = p.Value.Style, V = p.Value.Version }), StringComparer.Ordinal)
                : null
        };
        for (var i = 0; i < Points.Length; i++)
        {
            json.Pts[i * 2] = Points[i].X;
            json.Pts[i * 2 + 1] = Points[i].Y;
        }
        return JsonSerializer.Serialize(json, JsonOptions);
    }

    public static StructureShape? FromEntity(Structure structure) => FromJson(structure.Data);

    public static StructureShape? FromJson(string? data)
    {
        if (string.IsNullOrEmpty(data) || data.Length > StructureRules.MaxDataLength) return null;
        Json? json;
        try
        {
            json = JsonSerializer.Deserialize<Json>(data, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
        if (json?.Pts is null || json.Pts.Length % 2 != 0) return null;
        var points = new MapPoint[json.Pts.Length / 2];
        for (var i = 0; i < points.Length; i++) points[i] = new MapPoint(json.Pts[i * 2], json.Pts[i * 2 + 1]);
        return new StructureShape(
            points.ToImmutableArray(),
            json.Closed == true,
            json.H,
            json.T,
            (json.Bulge ?? Array.Empty<float>()).ToImmutableArray(),
            (json.Segs ?? Array.Empty<SegJson?>()).Select(s => s is null ? null : new StructureSegment(s.H, s.Gap == true)).ToImmutableArray(),
            (json.Nodes ?? Array.Empty<NodeJson?>()).Select(n => n?.K is null ? null : new StructureNode(n.K, n.R, n.W, n.D, n.H, n.Gw, n.Gh, n.Roof)).ToImmutableArray(),
            json.Flip == true,
            json.Skin is null ? null : json.Skin
                .Where(p => p.Value?.S is not null)
                .ToImmutableSortedDictionary(p => p.Key, p => new StructureSkin(p.Value!.S!, p.Value.V), StringComparer.Ordinal));
    }

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private sealed class Json
    {
        public float[] Pts { get; set; } = Array.Empty<float>();
        public bool? Closed { get; set; }
        public float H { get; set; } = 3f;
        public float T { get; set; } = 0.5f;
        public float[]? Bulge { get; set; }
        public SegJson?[]? Segs { get; set; }
        public NodeJson?[]? Nodes { get; set; }
        public bool? Flip { get; set; }
        public SortedDictionary<string, SkinJson?>? Skin { get; set; }
    }

    private sealed class SkinJson
    {
        public string? S { get; set; }
        public int? V { get; set; }
    }

    private sealed class SegJson
    {
        public float? H { get; set; }
        public bool? Gap { get; set; }
    }

    private sealed class NodeJson
    {
        public string? K { get; set; }
        public float? R { get; set; }
        public float? W { get; set; }
        public float? D { get; set; }
        public float? H { get; set; }
        public float? Gw { get; set; }
        public float? Gh { get; set; }
        public string? Roof { get; set; }
    }
}
