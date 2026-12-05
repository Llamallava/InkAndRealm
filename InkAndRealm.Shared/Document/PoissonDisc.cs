namespace InkAndRealm.Shared.Document;

// Poisson-disc sampling (Bridson) inside a circle: points at least `spacing` apart, filling the
// circle evenly without clumps or gaps. Used by the scatter brush; growing from the points already
// standing nearby makes overlapping stamps and repeated strokes continue one even pattern.
public static class PoissonDisc
{
    // New points in the circle. `seeds` are points already there (they are grown from, never
    // returned); `blocked` rejects a candidate (too near something else, off the map, on a cliff).
    public static List<(float X, float Y)> FillCircle(float cx, float cy, float radius, float spacing,
        IReadOnlyList<(float X, float Y)> seeds, Func<float, float, bool> blocked, Random rng, int max, int candidates = 24)
    {
        var result = new List<(float X, float Y)>();
        if (!(radius > 0f) || !(spacing > 0f) || max <= 0) return result;

        var cell = spacing / MathF.Sqrt(2f);
        var grid = new Dictionary<long, List<int>>();
        var points = new List<(float X, float Y)>();
        var active = new List<int>();
        long Key(int gx, int gy) => ((long)gx << 32) ^ (uint)gy;
        (int, int) CellOf(float x, float y) => ((int)MathF.Floor((x - cx) / cell), (int)MathF.Floor((y - cy) / cell));

        void Add(float x, float y, bool grow)
        {
            var index = points.Count;
            points.Add((x, y));
            var (gx, gy) = CellOf(x, y);
            if (!grid.TryGetValue(Key(gx, gy), out var list)) grid[Key(gx, gy)] = list = new List<int>(1);
            list.Add(index);
            if (grow) active.Add(index);
        }

        bool Crowded(float x, float y)
        {
            var (gx, gy) = CellOf(x, y);
            var s2 = spacing * spacing;
            for (var dx = -2; dx <= 2; dx += 1)
            for (var dy = -2; dy <= 2; dy += 1)
            {
                if (!grid.TryGetValue(Key(gx + dx, gy + dy), out var list)) continue;
                foreach (var i in list)
                {
                    var ex = points[i].X - x;
                    var ey = points[i].Y - y;
                    if (ex * ex + ey * ey < s2) return true;
                }
            }
            return false;
        }

        bool Inside(float x, float y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= radius * radius;

        // Seeds that can reach into the circle grow it; seeds farther out only matter to `blocked`.
        var reach = radius + 2f * spacing;
        foreach (var (x, y) in seeds)
        {
            if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= reach * reach) Add(x, y, grow: true);
        }
        if (active.Count == 0)
        {
            for (var attempt = 0; attempt < 30; attempt += 1)
            {
                var angle = rng.NextSingle() * MathF.Tau;
                var r = radius * MathF.Sqrt(rng.NextSingle()) * (attempt == 0 ? 0f : 1f);
                var x = cx + MathF.Cos(angle) * r;
                var y = cy + MathF.Sin(angle) * r;
                if (blocked(x, y)) continue;
                Add(x, y, grow: true);
                result.Add((x, y));
                break;
            }
        }

        while (active.Count > 0 && result.Count < max)
        {
            var slot = rng.Next(active.Count);
            var (px, py) = points[active[slot]];
            var found = false;
            for (var k = 0; k < candidates; k += 1)
            {
                var angle = rng.NextSingle() * MathF.Tau;
                var r = spacing * (1f + rng.NextSingle());
                var x = px + MathF.Cos(angle) * r;
                var y = py + MathF.Sin(angle) * r;
                if (!Inside(x, y) || Crowded(x, y) || blocked(x, y)) continue;
                Add(x, y, grow: true);
                result.Add((x, y));
                found = true;
                break;
            }
            if (!found)
            {
                active[slot] = active[^1];
                active.RemoveAt(active.Count - 1);
            }
        }
        return result;
    }
}
