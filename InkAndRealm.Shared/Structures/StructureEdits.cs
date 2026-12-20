using System.Collections.Immutable;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Structures;

// Changes to a structure's shape made from the inspector (the canvas makes its own:
// ts/src/shared/structureEdits.ts). Each returns a normalized shape.
public static class StructureEdits
{
    // Towers further apart than this many meters beyond their footprints (so they never touch).
    private const float NodeGap = 1f;

    public static StructureShape WithNode(this StructureShape shape, int vertex, StructureNode? node)
    {
        var s = shape.Normalize();
        if (vertex < 0 || vertex >= s.Points.Length) return s;
        return (s with { Nodes = s.Nodes.SetItem(vertex, node) }).Normalize();
    }

    public static StructureShape WithSegment(this StructureShape shape, int segment, StructureSegment? data)
    {
        var s = shape.Normalize();
        if (segment < 0 || segment >= s.SegmentCount) return s;
        return (s with { Segments = s.Segments.SetItem(segment, data is { IsEmpty: true } ? null : data) }).Normalize();
    }

    public static StructureShape WithBulge(this StructureShape shape, int segment, float bulge)
    {
        var s = shape.Normalize();
        if (segment < 0 || segment >= s.SegmentCount) return s;
        return (s with { Bulges = s.Bulges.SetItem(segment, bulge) }).Normalize();
    }

    public static StructureShape Moved(this StructureShape shape, float dx, float dy) =>
        (shape with { Points = shape.Points.Select(p => new MapPoint(p.X + dx, p.Y + dy)).ToImmutableArray() }).Normalize();

    // Closing joins the last point back to the first with a straight segment; opening drops that
    // segment (the wall then runs from the first point round to the last).
    public static StructureShape WithClosed(this StructureShape shape, bool closed)
    {
        var s = shape.Normalize();
        if (s.Closed == closed) return s;
        if (closed)
        {
            if (s.Points.Length < 3) return s;
            return (s with { Closed = true, Bulges = s.Bulges.Add(0f), Segments = s.Segments.Add(null) }).Normalize();
        }
        var last = s.SegmentCount - 1;
        return (s with { Closed = false, Bulges = s.Bulges.RemoveAt(last), Segments = s.Segments.RemoveAt(last) }).Normalize();
    }

    // The widest extent of a node of this kind (m), with the style's defaults for the wall's size.
    public static float NodeSpan(StructureStyle style, string kind, float h, float t, StructureNode? node = null)
    {
        var def = style.Node(kind);
        if (def is null) return 0f;
        if (def.R is not null || node?.R is not null)
        {
            var r = node?.R ?? StructureExpr.Eval(def.R, h, t, 4f);
            return 2f * MathF.Max(t / 2f + 0.3f, r);
        }
        var w = node?.W ?? StructureExpr.Eval(def.W, h, t, 6f);
        var d = node?.D ?? StructureExpr.Eval(def.D, h, t, 6f);
        return MathF.Max(w, d);
    }

    // Vertices where the line turns (by at least minTurnDegrees; arcs flow on, so a vertex inside a
    // smooth curve is not a corner), and both ends of an open line.
    public static IReadOnlyList<int> Corners(this StructureShape shape, float minTurnDegrees = 20f)
    {
        var s = shape.Normalize();
        var n = s.Points.Length;
        var result = new List<int>();
        var limit = minTurnDegrees * MathF.PI / 180f;
        for (var v = 0; v < n; v++)
        {
            if (!s.Closed && (v == 0 || v == n - 1))
            {
                result.Add(v);
                continue;
            }
            var before = (v - 1 + n) % n;
            var inDir = TangentAt(s, before, atEnd: true);
            var outDir = TangentAt(s, v, atEnd: false);
            var turn = MathF.Abs(inDir - outDir);
            if (turn > MathF.PI) turn = 2 * MathF.PI - turn;
            if (turn >= limit) result.Add(v);
        }
        return result;
    }

    // Direction (radians) of segment `segment` at its start or end, arcs included.
    private static float TangentAt(StructureShape s, int segment, bool atEnd)
    {
        var a = s.Points[segment];
        var b = s.Points[(segment + 1) % s.Points.Length];
        var chord = MathF.Atan2(b.Y - a.Y, b.X - a.X);
        // An arc leaves its start turned by half its sweep toward the bulge (a positive bulge turns
        // toward (-dy, dx), i.e. +angle), and arrives turned as far the other way.
        var half = 2f * MathF.Atan(s.BulgeOf(segment));
        return atEnd ? chord - half : chord + half;
    }

    // A node of `kind` at every corner that has none, skipping corners that would crowd another node.
    public static StructureShape WithNodesAtCorners(this StructureShape shape, StructureStyle style, string kind)
    {
        var s = shape.Normalize();
        if (style.Node(kind) is null) return s;
        var span = NodeSpan(style, kind, s.Height, s.Thickness);
        var nodes = s.Nodes.ToBuilder();
        var taken = new List<MapPoint>();
        for (var v = 0; v < s.Points.Length; v++)
        {
            if (nodes[v] is not null) taken.Add(s.Points[v]);
        }
        foreach (var v in s.Corners())
        {
            if (nodes[v] is not null) continue;
            var p = s.Points[v];
            if (taken.Any(q => Distance(p, q) < span + NodeGap)) continue;
            nodes[v] = new StructureNode(kind);
            taken.Add(p);
        }
        return (s with { Nodes = nodes.ToImmutable() }).Normalize();
    }

    public static StructureShape WithoutNodes(this StructureShape shape, Func<StructureNode, bool> which)
    {
        var s = shape.Normalize();
        return (s with { Nodes = s.Nodes.Select(n => n is not null && which(n) ? null : n).ToImmutableArray() }).Normalize();
    }

    public static int CountNodes(this StructureShape shape, Func<StructureNode, bool> which) =>
        shape.Nodes.IsDefault ? 0 : shape.Nodes.Count(n => n is not null && which(n));

    // The shape fitted to another style: height and thickness inside its ranges, nodes it doesn't
    // offer taken away, node sizes back to the style's defaults.
    public static StructureShape Restyled(this StructureShape shape, StructureStyle style, StructureStyle? from = null)
    {
        var s = shape.Normalize();
        return (s with
        {
            Height = style.Height.Clamp(s.Height),
            Thickness = style.Thickness.Clamp(s.Thickness),
            Segments = s.Segments.Select(seg => seg is null ? null : seg with { H = seg.H is { } h ? style.Height.Clamp(h) : null }).ToImmutableArray(),
            Nodes = s.Nodes.Select(n => n is not null && style.Node(n.Kind) is not null ? new StructureNode(n.Kind) : null).ToImmutableArray(),
            // A surface asset stays only on a material of the new style that takes the same type.
            Skins = s.Skins?.Where(p => style.TextureOf(p.Key) is { } type && (from is null || type == from.TextureOf(p.Key))).ToImmutableSortedDictionary(StringComparer.Ordinal)
        }).Normalize();
    }

    // The shape with a surface asset on a material (null: back to the style's drawn pattern).
    public static StructureShape WithSkin(this StructureShape shape, string material, StructureSkin? skin)
    {
        var s = shape.Normalize();
        var skins = s.Skins ?? ImmutableSortedDictionary.Create<string, StructureSkin>(StringComparer.Ordinal);
        skins = skin is null ? skins.Remove(material) : skins.SetItem(material, skin);
        return (s with { Skins = skins }).Normalize();
    }

    private static float Distance(MapPoint a, MapPoint b) => MathF.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
}
