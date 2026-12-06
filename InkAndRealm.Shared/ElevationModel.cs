namespace InkAndRealm.Shared;

// The ground's height, built from a map's elevation regions. The canvas renderer
// (ts/src/shared/terrain.ts) uses the same formulas; keep the two in step.
//
// One region is a polygon (its footprint) with a height h relative to the ground it sits on.
// For a point inside it:
//   d = distance to the polygon's outline
//   w = slope width: M * |h| / tan(angle), the angle blended smoothly between the vertices, where
//       M is how much steeper the profile's steepest part is than its average (1.5 when rounded)
//   t = clamp(d / w, 0, 1)
//   local height = h * e(t)            raised: e is the slope profile (Elevation/SlopeProfile.cs)
//                = h * (1 - e(1 - t))  lowered: the profile runs from the floor up to the rim
// so the slope runs inward from the outline, is steepest at the set angle, and the region is flat
// at full height further in. An angle of 90 gives w = 0: a sheer cliff.
// A region may sit fully inside another region's flat top; the ground height at a point is the
// sum of the local heights of every region that contains it.
public sealed class ElevationModel
{
    private readonly List<Region> _regions;
    private readonly List<Region> _roots;

    private ElevationModel(List<Region> regions, List<Region> roots)
    {
        _regions = regions;
        _roots = roots;
        MinHeight = 0f;
        MaxHeight = 0f;
        foreach (var region in regions)
        {
            MinHeight = MathF.Min(MinHeight, (float)region.TopHeight);
            MaxHeight = MathF.Max(MaxHeight, (float)region.TopHeight);
        }
    }

    public static ElevationModel Empty { get; } = new(new List<Region>(), new List<Region>());

    public bool IsEmpty => _regions.Count == 0;

    // Lowest and highest ground on the map, in meters (0 included).
    public float MinHeight { get; }
    public float MaxHeight { get; }

    public IReadOnlyList<Region> Regions => _regions;

    public static ElevationModel Build(IEnumerable<RegionSpec> specs)
    {
        var regions = new List<Region>();
        foreach (var spec in specs)
        {
            if (spec.Points is null || spec.Points.Count < 3) continue;
            regions.Add(new Region(spec));
        }

        if (regions.Count == 0) return Empty;

        var roots = BuildHierarchy(regions);
        return new ElevationModel(regions, roots);
    }

    // Ground height at a map point, in meters.
    public float HeightAt(float x, float y) => (float)HeightAtCore(x, y, null);

    // Ground height ignoring one region (and everything nested in it).
    public float HeightAtExcluding(float x, float y, Guid excludedRegionId) => (float)HeightAtCore(x, y, excludedRegionId);

    private double HeightAtCore(double x, double y, Guid? excludedRegionId)
    {
        if (_regions.Count == 0) return 0d;
        double z = 0d;
        IReadOnlyList<Region> candidates = _roots;
        while (true)
        {
            Region? hit = null;
            foreach (var region in candidates)
            {
                if (excludedRegionId.HasValue && region.Id == excludedRegionId.Value) continue;
                if (region.Contains(x, y))
                {
                    hit = region;
                    break;
                }
            }

            if (hit is null) return z;
            z += hit.LocalHeight(x, y);
            candidates = hit.Children;
        }
    }

    // Steepness of the ground at a point (rise over run).
    public float SlopeAt(float x, float y)
    {
        if (_regions.Count == 0) return 0f;
        const double delta = 0.1d;
        var gx = (HeightAtCore(x + delta, y, null) - HeightAtCore(x - delta, y, null)) / (2d * delta);
        var gy = (HeightAtCore(x, y + delta, null) - HeightAtCore(x, y - delta, null)) / (2d * delta);
        return (float)Math.Sqrt(gx * gx + gy * gy);
    }

    // True where objects may not stand: ground steeper than ElevationRules.CliffAngle.
    public bool IsCliff(float x, float y) => _regions.Count > 0 && SlopeAt(x, y) > ElevationRules.CliffSlope;

    // The innermost region that contains a point, or null.
    public Region? RegionAt(float x, float y)
    {
        Region? found = null;
        IReadOnlyList<Region> candidates = _roots;
        while (true)
        {
            Region? hit = null;
            foreach (var region in candidates)
            {
                if (region.Contains(x, y))
                {
                    hit = region;
                    break;
                }
            }

            if (hit is null) return found;
            found = hit;
            candidates = hit.Children;
        }
    }

    // The region with this id, or null.
    public Region? RegionFor(Guid id)
    {
        foreach (var region in _regions)
        {
            if (region.Id == id) return region;
        }
        return null;
    }

    // Screen to ground. The view draws ground point (x, y) at height z where flat ground (x, y - z)
    // would be (1:1 vertical scale), so a screen point maps to the visible ground point in its
    // column: the southmost one whose drawn position reaches the screen point. projectedY is
    // that screen position in map meters (y - z). tolerance is about one screen pixel in meters.
    public GroundPick Pick(float x, float projectedY, float tolerance)
    {
        if (_regions.Count == 0)
        {
            return new GroundPick(x, projectedY, 0f, false);
        }

        double zLow = 0d;
        double zHigh = 0d;
        foreach (var region in _regions)
        {
            if (x < region.MinX || x > region.MaxX) continue;
            zLow = Math.Min(zLow, Math.Min(region.BaseHeight, region.TopHeight));
            zHigh = Math.Max(zHigh, Math.Max(region.BaseHeight, region.TopHeight));
        }
        double span = zHigh - zLow;
        if (span <= 0d)
        {
            return new GroundPick(x, projectedY, 0f, false);
        }

        tolerance = MathF.Max(tolerance, 1e-4f);
        var steps = (int)Math.Clamp(Math.Ceiling(span / tolerance), 1d, 4000d);
        var step = span / steps;
        double Projected(double y) => y - HeightAtCore(x, y, null);

        double lo = double.NaN;
        double hi = double.NaN;
        double previous = projectedY + zHigh;
        if (Projected(previous) <= projectedY)
        {
            lo = previous;
            hi = previous;
        }
        else
        {
            for (var i = 1; i <= steps; i++)
            {
                var y = projectedY + zHigh - i * step;
                if (Projected(y) <= projectedY)
                {
                    lo = y;
                    hi = previous;
                    break;
                }
                previous = y;
            }
        }

        if (double.IsNaN(lo))
        {
            return new GroundPick(x, projectedY, 0f, false);
        }

        for (var i = 0; i < 48 && hi - lo > 1e-6d; i++)
        {
            var mid = (lo + hi) * 0.5d;
            if (Projected(mid) <= projectedY) lo = mid;
            else hi = mid;
        }

        var z = HeightAtCore(x, lo, null);
        var onWall = projectedY - (lo - z) > tolerance;
        return new GroundPick(x, (float)lo, (float)z, onWall);
    }

    // Checks a whole set of elevation regions against the rules. Returns a message for the user,
    // or null when the set is valid.
    public static string? Validate(IReadOnlyList<RegionSpec> specs)
    {
        var regions = new List<Region>();
        foreach (var spec in specs)
        {
            if (spec.Points is null || spec.Points.Count < 3)
            {
                return "An elevation region needs at least three points.";
            }
            if (spec.Points.Count > ElevationRules.MaxPoints)
            {
                return $"An elevation region can have at most {ElevationRules.MaxPoints:#,0} points.";
            }
            var region = new Region(spec);
            if (region.Area < 0.01d)
            {
                return "That elevation region is too small.";
            }
            if (region.SelfIntersects())
            {
                return "An elevation region's outline can't cross itself.";
            }
            regions.Add(region);
        }

        for (var i = 0; i < regions.Count; i++)
        {
            for (var j = i + 1; j < regions.Count; j++)
            {
                var a = regions[i];
                var b = regions[j];
                if (!a.BoundsOverlap(b)) continue;
                if (a.OutlinesCross(b))
                {
                    return "Elevation regions can't partly overlap. Put one fully inside the other, or move them apart.";
                }
            }
        }

        BuildHierarchy(regions);
        foreach (var region in regions)
        {
            if (region.Depth > ElevationRules.MaxNestingDepth)
            {
                return $"Elevation regions can be nested at most {ElevationRules.MaxNestingDepth} deep.";
            }
            if (Math.Abs(region.TopHeight) > ElevationRules.MaxTotalHeightMeters + 0.01d)
            {
                return $"Nested regions can't add up to more than {MapScale.FormatDistance(ElevationRules.MaxTotalHeightMeters)} above or below the map.";
            }
            if (region.Parent is not null && !region.Parent.ContainsOnFlatTop(region))
            {
                return "A region inside another must sit on its flat top, clear of its slope. Make it smaller, move it inward, or make the outer slope steeper.";
            }
        }

        return null;
    }

    // Links each region to the smallest region that contains it. Returns the top-level regions.
    private static List<Region> BuildHierarchy(List<Region> regions)
    {
        foreach (var region in regions)
        {
            region.Parent = null;
            region.ChildList.Clear();
        }

        var byArea = regions.OrderByDescending(region => region.Area).ToList();
        var roots = new List<Region>();
        for (var i = 0; i < byArea.Count; i++)
        {
            var region = byArea[i];
            Region? parent = null;
            for (var j = i - 1; j >= 0; j--)
            {
                var candidate = byArea[j];
                if (candidate.Area <= region.Area) continue;
                if (!candidate.BoundsContain(region)) continue;
                if (!candidate.ContainsRegion(region)) continue;
                parent = candidate;
                break;
            }

            region.Parent = parent;
            if (parent is null) roots.Add(region);
            else parent.ChildList.Add(region);
        }

        foreach (var region in byArea)
        {
            region.Depth = region.Parent is null ? 1 : region.Parent.Depth + 1;
            region.BaseHeight = region.Parent?.TopHeight ?? 0d;
            region.TopHeight = region.BaseHeight + region.Height;
        }

        return roots;
    }

    public readonly record struct GroundPick(float X, float Y, float Z, bool OnWall);

    // One region as the model needs it (built from an elevation source of kind "region").
    public sealed record RegionSpec(
        Guid Id,
        IReadOnlyList<Document.MapPoint> Points,
        float HeightMeters,
        float SlopeAngle,
        IReadOnlyList<float?>? VertexSlopeAngles,
        // Points of the slope profile (Elevation/SlopeProfile.cs); null: the rounded curve.
        IReadOnlyList<float>? Profile = null);

    public sealed class Region
    {
        private readonly double[] _xs;
        private readonly double[] _ys;
        private readonly double[] _angles;
        internal readonly List<Region> ChildList = new();

        public Region(RegionSpec spec)
        {
            Spec = spec;
            Id = spec.Id;
            var count = spec.Points.Count;
            _xs = new double[count];
            _ys = new double[count];
            _angles = new double[count];
            Height = ElevationRules.ClampHeight(spec.HeightMeters);
            Shape = Elevation.SlopeProfile.From(spec.Profile);
            DefaultAngle = ElevationRules.ClampAngle(spec.SlopeAngle);
            MinX = MinY = double.MaxValue;
            MaxX = MaxY = double.MinValue;
            for (var i = 0; i < count; i++)
            {
                _xs[i] = spec.Points[i].X;
                _ys[i] = spec.Points[i].Y;
                var vertexAngle = spec.VertexSlopeAngles is not null && i < spec.VertexSlopeAngles.Count
                    ? spec.VertexSlopeAngles[i]
                    : null;
                _angles[i] = vertexAngle.HasValue ? ElevationRules.ClampAngle(vertexAngle.Value) : DefaultAngle;
                MinX = Math.Min(MinX, _xs[i]);
                MaxX = Math.Max(MaxX, _xs[i]);
                MinY = Math.Min(MinY, _ys[i]);
                MaxY = Math.Max(MaxY, _ys[i]);
            }

            double area = 0d;
            for (var i = 0; i < count; i++)
            {
                var j = (i + 1) % count;
                area += _xs[i] * _ys[j] - _xs[j] * _ys[i];
            }
            Area = Math.Abs(area) * 0.5d;
        }

        // What this region was built from.
        public RegionSpec Spec { get; }
        public Guid Id { get; }
        public double Height { get; }
        public double DefaultAngle { get; }
        public Elevation.SlopeProfile Shape { get; }
        public double Area { get; }
        public double MinX { get; }
        public double MaxX { get; }
        public double MinY { get; }
        public double MaxY { get; }
        public Region? Parent { get; internal set; }
        public IReadOnlyList<Region> Children => ChildList;
        public int Depth { get; internal set; } = 1;
        // Height of the ground the region sits on, and of its flat top.
        public double BaseHeight { get; internal set; }
        public double TopHeight { get; internal set; }
        public int PointCount => _xs.Length;

        public bool Contains(double x, double y)
        {
            if (x < MinX || x > MaxX || y < MinY || y > MaxY) return false;
            var inside = false;
            var count = _xs.Length;
            for (int i = 0, j = count - 1; i < count; j = i++)
            {
                var yi = _ys[i];
                var yj = _ys[j];
                if ((yi > y) != (yj > y))
                {
                    var crossX = (_xs[j] - _xs[i]) * (y - yi) / (yj - yi) + _xs[i];
                    if (x < crossX) inside = !inside;
                }
            }
            return inside;
        }

        // This region's own contribution to the height at a point inside it.
        public double LocalHeight(double x, double y)
        {
            Field(x, y, out var distance, out var width);
            if (width <= 1e-6d) return distance > 0d ? Height : 0d;
            return Height * Fraction(Math.Clamp(distance / width, 0d, 1d));
        }

        // Share of the height reached at slope progress t (0 at the outline, 1 on the flat top).
        public double Fraction(double t)
        {
            if (Shape.IsRounded || Height >= 0d) return Shape.Evaluate(t);
            return 1d - Shape.Evaluate(1d - t);
        }

        // 0 at the outline, 1 on the flat top.
        public double SlopeProgress(double x, double y)
        {
            Field(x, y, out var distance, out var width);
            if (width <= 1e-6d) return distance > 0d ? 1d : 0d;
            return Math.Clamp(distance / width, 0d, 1d);
        }

        public static double Profile(double distance, double width)
        {
            if (width <= 1e-6d) return distance > 0d ? 1d : 0d;
            var t = Math.Clamp(distance / width, 0d, 1d);
            return t * t * (3d - 2d * t);
        }

        // Distance to the outline, and the slope width there: each edge's width (from the angle
        // blended along it) weighted by inverse distance to the 4th power, so the width is
        // continuous everywhere and equals the edge's own width on the outline.
        public void Field(double x, double y, out double distance, out double width)
        {
            var count = _xs.Length;
            var best = double.MaxValue;
            double weightSum = 0d;
            double widthSum = 0d;
            for (var i = 0; i < count; i++)
            {
                var j = i + 1 == count ? 0 : i + 1;
                var ax = _xs[i];
                var ay = _ys[i];
                var dx = _xs[j] - ax;
                var dy = _ys[j] - ay;
                var lengthSquared = dx * dx + dy * dy;
                var u = lengthSquared > 0d ? ((x - ax) * dx + (y - ay) * dy) / lengthSquared : 0d;
                u = Math.Clamp(u, 0d, 1d);
                var px = ax + u * dx - x;
                var py = ay + u * dy - y;
                var distanceSquared = px * px + py * py;
                if (distanceSquared < best) best = distanceSquared;

                var angle = _angles[i] + (_angles[j] - _angles[i]) * u;
                var edgeWidth = ElevationRules.SlopeWidth(Height, angle, Shape.MaxSlope);
                var falloff = distanceSquared + 1e-6d;
                var weight = 1d / (falloff * falloff);
                weightSum += weight;
                widthSum += weight * edgeWidth;
            }

            distance = Math.Sqrt(best);
            width = weightSum > 0d ? widthSum / weightSum : 0d;
        }

        internal bool BoundsOverlap(Region other) =>
            MinX <= other.MaxX && other.MinX <= MaxX && MinY <= other.MaxY && other.MinY <= MaxY;

        internal bool BoundsContain(Region other) =>
            other.MinX >= MinX - 1e-3d && other.MaxX <= MaxX + 1e-3d && other.MinY >= MinY - 1e-3d && other.MaxY <= MaxY + 1e-3d;

        // True when the other region's outline lies inside this one (touching allowed).
        internal bool ContainsRegion(Region other)
        {
            var strictlyInside = 0;
            var count = other._xs.Length;
            for (var i = 0; i < count; i++)
            {
                var x = other._xs[i];
                var y = other._ys[i];
                var j = (i + 1) % count;
                var mx = (x + other._xs[j]) * 0.5d;
                var my = (y + other._ys[j]) * 0.5d;
                foreach (var (sx, sy) in new[] { (x, y), (mx, my) })
                {
                    if (DistanceToOutline(sx, sy) <= 1e-3d) continue;
                    if (!Contains(sx, sy)) return false;
                    strictlyInside++;
                }
            }
            return strictlyInside > 0;
        }

        // True when the other region's whole outline sits where this region is at full height.
        internal bool ContainsOnFlatTop(Region other)
        {
            var count = other._xs.Length;
            for (var i = 0; i < count; i++)
            {
                var j = (i + 1) % count;
                var ax = other._xs[i];
                var ay = other._ys[i];
                var bx = other._xs[j];
                var by = other._ys[j];
                var length = Math.Sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
                var samples = (int)Math.Clamp(Math.Ceiling(length / Math.Max(Math.Sqrt(Area) / 200d, 1e-3d)), 1d, 64d);
                for (var k = 0; k < samples; k++)
                {
                    var u = (double)k / samples;
                    var x = ax + (bx - ax) * u;
                    var y = ay + (by - ay) * u;
                    if (!Contains(x, y) && DistanceToOutline(x, y) > 1e-3d) return false;
                    if (SlopeProgress(x, y) < 0.999d) return false;
                }
            }
            return true;
        }

        internal double DistanceToOutline(double x, double y)
        {
            var count = _xs.Length;
            var best = double.MaxValue;
            for (var i = 0; i < count; i++)
            {
                var j = i + 1 == count ? 0 : i + 1;
                best = Math.Min(best, SegmentDistanceSquared(x, y, _xs[i], _ys[i], _xs[j], _ys[j]));
            }
            return Math.Sqrt(best);
        }

        internal bool SelfIntersects()
        {
            var count = _xs.Length;
            for (var i = 0; i < count; i++)
            {
                var i2 = (i + 1) % count;
                for (var j = i + 1; j < count; j++)
                {
                    var j2 = (j + 1) % count;
                    if (i == j2 || i2 == j) continue;
                    if (SegmentsCross(_xs[i], _ys[i], _xs[i2], _ys[i2], _xs[j], _ys[j], _xs[j2], _ys[j2])) return true;
                }
            }
            return false;
        }

        // True when the outlines properly cross, or one has points on both sides of the other.
        internal bool OutlinesCross(Region other)
        {
            var count = _xs.Length;
            var otherCount = other._xs.Length;
            for (var i = 0; i < count; i++)
            {
                var i2 = (i + 1) % count;
                for (var j = 0; j < otherCount; j++)
                {
                    var j2 = (j + 1) % otherCount;
                    if (SegmentsCross(_xs[i], _ys[i], _xs[i2], _ys[i2], other._xs[j], other._ys[j], other._xs[j2], other._ys[j2]))
                    {
                        return true;
                    }
                }
            }

            return HasPointsOnBothSides(other) || other.HasPointsOnBothSides(this);
        }

        private bool HasPointsOnBothSides(Region other)
        {
            var inside = false;
            var outside = false;
            var count = other._xs.Length;
            for (var i = 0; i < count; i++)
            {
                var j = (i + 1) % count;
                foreach (var (x, y) in new[] { (other._xs[i], other._ys[i]), ((other._xs[i] + other._xs[j]) * 0.5d, (other._ys[i] + other._ys[j]) * 0.5d) })
                {
                    if (DistanceToOutline(x, y) <= 1e-3d) continue;
                    if (Contains(x, y)) inside = true;
                    else outside = true;
                    if (inside && outside) return true;
                }
            }
            return false;
        }

        private static double SegmentDistanceSquared(double x, double y, double ax, double ay, double bx, double by)
        {
            var dx = bx - ax;
            var dy = by - ay;
            var lengthSquared = dx * dx + dy * dy;
            var u = lengthSquared > 0d ? Math.Clamp(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0d, 1d) : 0d;
            var px = ax + u * dx - x;
            var py = ay + u * dy - y;
            return px * px + py * py;
        }

        // Proper crossing only: segments that merely touch or run along each other don't count.
        private static bool SegmentsCross(double ax, double ay, double bx, double by, double cx, double cy, double dx, double dy)
        {
            var d1 = Cross(cx, cy, dx, dy, ax, ay);
            var d2 = Cross(cx, cy, dx, dy, bx, by);
            var d3 = Cross(ax, ay, bx, by, cx, cy);
            var d4 = Cross(ax, ay, bx, by, dx, dy);
            const double epsilon = 1e-9d;
            return ((d1 > epsilon && d2 < -epsilon) || (d1 < -epsilon && d2 > epsilon))
                && ((d3 > epsilon && d4 < -epsilon) || (d3 < -epsilon && d4 > epsilon));
        }

        private static double Cross(double ax, double ay, double bx, double by, double px, double py) =>
            (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    }
}
