namespace InkAndRealm.Shared.Document;

// Rivers (refactor-plan.md, section G): a path of (x, y, width) points from source to mouth; a
// tributary names the river it flows into. The canvas draws and reshapes them
// (ts/src/editor/riverTool.ts); this checks what it sends and builds the changes.
public static class RiverEdits
{
    public const int Stride = 3;
    public const int MaxPoints = 2000;
    public const float MinWidth = 0.2f;
    public const float MaxWidth = 500f;
    public const string DefaultStyle = "river";

    // The river's points as flat x, y, width (empty when the path is unreadable).
    public static float[] PointsOf(River river)
    {
        if (river.Path.Stride != Stride) return Array.Empty<float>();
        var rings = river.Path.DecodeRings();
        return rings.Count > 0 ? rings[0] : Array.Empty<float>();
    }

    public static GeometryBlob Encode(float[] points) => new(GeometryBlob.Encode(new[] { points }, Stride));

    // Checks a path from the canvas: enough finite points, kept near the map, widths in range.
    // Returns an error message, or null with the cleaned points.
    public static string? Clean(MapSettings settings, float[]? raw, out float[] points)
    {
        points = Array.Empty<float>();
        if (raw is null || raw.Length % Stride != 0 || raw.Length < 2 * Stride)
        {
            return "A river needs at least two points.";
        }
        if (raw.Length > MaxPoints * Stride)
        {
            return $"A river can have at most {MaxPoints} points.";
        }
        foreach (var v in raw)
        {
            if (!float.IsFinite(v)) return "That river has an invalid point.";
        }

        var margin = MathF.Max(settings.Width, settings.Height) * 0.1f;
        var cleaned = new List<float>(raw.Length);
        for (var i = 0; i < raw.Length; i += Stride)
        {
            var x = Math.Clamp(raw[i], -margin, settings.Width + margin);
            var y = Math.Clamp(raw[i + 1], -margin, settings.Height + margin);
            var w = Math.Clamp(raw[i + 2], MinWidth, MaxWidth);
            // Repeated points make no river.
            var n = cleaned.Count;
            if (n >= Stride && cleaned[n - 3] == x && cleaned[n - 2] == y) continue;
            cleaned.Add(x);
            cleaned.Add(y);
            cleaned.Add(w);
        }
        if (cleaned.Count < 2 * Stride)
        {
            return "A river needs at least two points.";
        }
        points = cleaned.ToArray();
        return null;
    }

    // True when `id` flowing into `joins` would make the rivers flow in a circle.
    public static bool WouldCycle(MapDocument doc, Guid id, Guid? joins)
    {
        var seen = new HashSet<Guid>();
        for (var current = joins; current is { } c; current = doc.Get<River>(c)?.JoinsRiver)
        {
            if (c == id || !seen.Add(c)) return true;
        }
        return false;
    }

    // Checks the river it joins. Returns an error message or null.
    public static string? CheckJoin(MapDocument doc, Guid id, Guid? joins)
    {
        if (joins is not { } target) return null;
        if (target == id) return "A river can't flow into itself.";
        if (doc.Get<River>(target) is null) return "The river it flows into no longer exists.";
        if (WouldCycle(doc, id, joins)) return "Rivers can't flow in a circle.";
        return null;
    }

    // New widths from `source` at the first point to `mouth` at the last, by distance along the
    // river (eased like the canvas: most of the widening happens downstream).
    public static float[] Retaper(float[] points, float source, float mouth)
    {
        var n = points.Length / Stride;
        var result = (float[])points.Clone();
        if (n == 0) return result;
        var along = new double[n];
        for (var i = 1; i < n; i += 1)
        {
            along[i] = along[i - 1] + Math.Sqrt(Sq(points[i * 3] - points[i * 3 - 3]) + Sq(points[i * 3 + 1] - points[i * 3 - 2]));
        }
        var total = along[n - 1] > 0 ? along[n - 1] : 1;
        for (var i = 0; i < n; i += 1)
        {
            var t = Math.Pow(along[i] / total, 0.8);
            result[i * 3 + 2] = Math.Clamp((float)(source + (mouth - source) * t), MinWidth, MaxWidth);
        }
        return result;
    }

    // Splits a river at point `index` (not an end): the downstream part keeps the river's id and
    // where it flows; the upstream part becomes a new river flowing into it. Tributaries flow into
    // whichever part they meet. Returns the changes, or null when the point can't split it.
    public static List<EntityChange>? Split(MapDocument doc, River river, int index, Guid newId)
    {
        var points = PointsOf(river);
        var n = points.Length / Stride;
        if (index <= 0 || index >= n - 1) return null;
        var upstream = points[..((index + 1) * Stride)];
        var downstream = points[(index * Stride)..];
        var upper = new River(newId, river.LayerId, Encode(upstream), river.Style, river.Seed ^ 0x5bd1e995, river.Id);
        var lower = river with { Path = Encode(downstream) };
        var changes = new List<EntityChange> { EntityChange.Create(upper), EntityChange.Update(river, lower) };
        foreach (var tributary in doc.Rivers.Values)
        {
            if (tributary.JoinsRiver != river.Id || tributary.Id == river.Id) continue;
            var tp = PointsOf(tributary);
            if (tp.Length < Stride) continue;
            float mx = tp[^3], my = tp[^2];
            if (DistanceTo(upstream, mx, my) < DistanceTo(downstream, mx, my))
            {
                changes.Add(EntityChange.Update(tributary, tributary with { JoinsRiver = newId }));
            }
        }
        return changes;
    }

    // Distance from a point to the polyline through the river's points.
    public static double DistanceTo(float[] points, float x, float y)
    {
        var n = points.Length / Stride;
        if (n == 0) return double.PositiveInfinity;
        var best = Math.Sqrt(Sq(points[0] - x) + Sq(points[1] - y));
        for (var i = 0; i + 1 < n; i += 1)
        {
            double ax = points[i * 3], ay = points[i * 3 + 1], bx = points[i * 3 + 3], by = points[i * 3 + 4];
            double dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
            var t = l2 > 0 ? Math.Clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0;
            best = Math.Min(best, Math.Sqrt(Sq(ax + dx * t - x) + Sq(ay + dy * t - y)));
        }
        return best;
    }

    private static double Sq(double v) => v * v;
}
