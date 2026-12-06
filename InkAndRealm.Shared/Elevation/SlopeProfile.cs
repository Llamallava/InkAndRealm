namespace InkAndRealm.Shared.Elevation;

// The shape of a region's edge seen side-on: how its height is spread across the slope, from the
// low side (s = 0) to the high side (s = 1), as a fraction e of the full height. For a raised region
// the low side is the outline; for a lowered one it is the floor, so "steep at the top" means the
// same thing for a plateau and for a pit.
//
// Stored as the points between (0, 0) and (1, 1), flat [s, e, s, e, ...]. Between points the curve
// is a monotone cubic (Steffen's method: smooth, never overshoots, so it never rises above the top
// or dips below the foot). Two points with the same s make a sheer step. No points at all is a
// straight, even slope. A missing profile (null) is the rounded smoothstep curve every region had
// before profiles existed.
//
// The region's slope angle is the steepness of the steepest part that isn't a sheer step, so the
// slope width is |h| * MaxSlope / tan(angle). ts/src/shared/slopeProfile.ts is the same code;
// keep the two in step (Fixtures/heightfield.json checks parity).
public sealed class SlopeProfile
{
    public const int MaxPoints = 16;
    private const double StepEpsilon = 1e-6d;

    public static readonly SlopeProfile Rounded = new(null);

    private readonly double[] _s;
    private readonly double[] _e;
    private readonly double[] _m;

    private SlopeProfile(float[]? normalized)
    {
        IsRounded = normalized is null;
        var count = normalized is null ? 0 : normalized.Length / 2;
        _s = new double[count + 2];
        _e = new double[count + 2];
        _s[^1] = 1d;
        _e[^1] = 1d;
        for (var i = 0; i < count; i++)
        {
            _s[i + 1] = normalized![i * 2];
            _e[i + 1] = normalized[i * 2 + 1];
        }
        IsEven = !IsRounded && count == 0;
        _m = Tangents(_s, _e);
        MaxSlope = IsRounded ? 1.5d : FindMaxSlope();
    }

    // The smoothstep curve of regions saved before profiles.
    public bool IsRounded { get; }

    // A straight slope: the same steepness all the way.
    public bool IsEven { get; }

    // Steepest rise of the curve (de/ds) away from sheer steps; 1 for a straight slope.
    public double MaxSlope { get; }

    public static SlopeProfile From(IReadOnlyList<float>? points) =>
        points is null ? Rounded : new SlopeProfile(Normalize(points));

    // Points kept inside the unit square, ordered by s, never falling (e only rises), at most
    // MaxPoints of them, rounded to 1/10000.
    public static float[] Normalize(IReadOnlyList<float> points)
    {
        var pairs = new List<(float S, float E)>();
        for (var i = 0; i + 1 < points.Count && pairs.Count < MaxPoints; i += 2)
        {
            var s = points[i];
            var e = points[i + 1];
            if (!float.IsFinite(s) || !float.IsFinite(e)) continue;
            pairs.Add((Round(Math.Clamp(s, 0f, 1f)), Round(Math.Clamp(e, 0f, 1f))));
        }

        // Stable sort by s (equal s keep their order: a step goes up).
        var ordered = pairs.Select((p, index) => (p, index)).OrderBy(x => x.p.S).ThenBy(x => x.p.E).ThenBy(x => x.index).Select(x => x.p).ToList();
        var result = new float[ordered.Count * 2];
        var floor = 0f;
        for (var i = 0; i < ordered.Count; i++)
        {
            floor = MathF.Max(floor, ordered[i].E);
            result[i * 2] = ordered[i].S;
            result[i * 2 + 1] = floor;
        }
        return result;
    }

    private static float Round(float value) => MathF.Round(value * 10000f) / 10000f;

    // Height fraction at s (0 = foot of the slope, 1 = its top).
    public double Evaluate(double s)
    {
        if (IsRounded)
        {
            var t = Math.Clamp(s, 0d, 1d);
            return t * t * (3d - 2d * t);
        }
        if (s <= 0d) return 0d;
        if (s >= 1d) return 1d;
        var i = IntervalAt(s);
        if (i < 0) return 1d;
        var h = _s[i + 1] - _s[i];
        var u = (s - _s[i]) / h;
        var u2 = u * u;
        var u3 = u2 * u;
        return _e[i] * (2d * u3 - 3d * u2 + 1d)
            + h * _m[i] * (u3 - 2d * u2 + u)
            + _e[i + 1] * (-2d * u3 + 3d * u2)
            + h * _m[i + 1] * (u3 - u2);
    }

    // de/ds at s (finite even at a step: the renderer finds steps from the height jump).
    public double Derivative(double s)
    {
        if (IsRounded)
        {
            var t = Math.Clamp(s, 0d, 1d);
            return 6d * t * (1d - t);
        }
        if (s < 0d || s > 1d) return 0d;
        var i = IntervalAt(Math.Min(s, 1d - 1e-12d));
        if (i < 0) return 0d;
        var h = _s[i + 1] - _s[i];
        var u = (s - _s[i]) / h;
        return SegmentDerivative(i, h, u);
    }

    private double SegmentDerivative(int i, double h, double u)
    {
        var u2 = u * u;
        return (_e[i] * (6d * u2 - 6d * u)
            + h * _m[i] * (3d * u2 - 4d * u + 1d)
            + _e[i + 1] * (-6d * u2 + 6d * u)
            + h * _m[i + 1] * (3d * u2 - 2d * u)) / h;
    }

    // The interval holding s, skipping steps (an s exactly at a step takes the upper side).
    private int IntervalAt(double s)
    {
        var last = -1;
        for (var i = 0; i + 1 < _s.Length; i++)
        {
            if (_s[i + 1] - _s[i] <= StepEpsilon) continue;
            last = i;
            if (s < _s[i + 1]) return i;
        }
        return last;
    }

    // Steffen's tangents; ends and points beside a step take their one neighbouring secant.
    private static double[] Tangents(double[] s, double[] e)
    {
        var n = s.Length;
        var m = new double[n];
        for (var i = 0; i < n; i++)
        {
            var hasLeft = i > 0 && s[i] - s[i - 1] > StepEpsilon;
            var hasRight = i + 1 < n && s[i + 1] - s[i] > StepEpsilon;
            var h0 = hasLeft ? s[i] - s[i - 1] : 0d;
            var h1 = hasRight ? s[i + 1] - s[i] : 0d;
            var d0 = hasLeft ? (e[i] - e[i - 1]) / h0 : 0d;
            var d1 = hasRight ? (e[i + 1] - e[i]) / h1 : 0d;
            if (hasLeft && hasRight)
            {
                m[i] = d0 > 0d && d1 > 0d ? Math.Min(Math.Min(2d * d0, 2d * d1), (d0 * h1 + d1 * h0) / (h0 + h1)) : 0d;
            }
            else if (hasLeft) m[i] = d0;
            else if (hasRight) m[i] = d1;
        }
        return m;
    }

    private double FindMaxSlope()
    {
        var best = 0d;
        for (var i = 0; i + 1 < _s.Length; i++)
        {
            var h = _s[i + 1] - _s[i];
            if (h <= StepEpsilon) continue;
            best = Math.Max(best, Math.Max(SegmentDerivative(i, h, 0d), SegmentDerivative(i, h, 1d)));
            // The derivative is a quadratic in u: check its turning point too.
            var a = (6d * _e[i] + 3d * h * _m[i] - 6d * _e[i + 1] + 3d * h * _m[i + 1]) / h;
            var b = (-6d * _e[i] - 4d * h * _m[i] + 6d * _e[i + 1] - 2d * h * _m[i + 1]) / h;
            if (Math.Abs(a) > 1e-12d)
            {
                var u = -b / (2d * a);
                if (u > 0d && u < 1d) best = Math.Max(best, SegmentDerivative(i, h, u));
            }
        }
        // Only flats and sheer steps: the angle then sets the width as for a straight slope.
        return best > 1e-6d ? best : 1d;
    }

    // Named starting shapes for the profile editor (null: the rounded curve).
    public sealed record Preset(string Id, string Label, string Description, float[]? Points);

    public static readonly IReadOnlyList<Preset> Presets = new Preset[]
    {
        new("even", "Even", "The same steepness from foot to top.", Array.Empty<float>()),
        new("rounded", "Rounded", "Eases in at the foot and out at the top, steepest halfway, like a natural hill.", null),
        new("cliff-top", "Cliff on top", "A gentle apron of scree below a steep top edge.", new[] { 0.6f, 0.15f, 0.8f, 0.32f }),
        new("cliff-foot", "Cliff at the foot", "A steep face at the bottom that rounds over into the top.", new[] { 0.2f, 0.68f, 0.4f, 0.85f }),
        new("ledge", "Ledge", "Two steep faces with a gentler shelf between them.", new[] { 0.3f, 0.45f, 0.7f, 0.55f }),
        new("terraces", "Terraces", "Three steps with flat shelves between them.", new[] { 0.15f, 0.32f, 0.35f, 0.35f, 0.5f, 0.65f, 0.7f, 0.68f, 0.85f, 1f }),
    };

    // The preset a stored profile is exactly equal to, or null for a custom shape.
    public static Preset? PresetFor(IReadOnlyList<float>? points)
    {
        foreach (var preset in Presets)
        {
            if (preset.Points is null || points is null)
            {
                if (preset.Points is null && points is null) return preset;
                continue;
            }
            var normalized = Normalize(preset.Points);
            if (normalized.Length == points.Count && normalized.Zip(points).All(p => MathF.Abs(p.First - p.Second) < 1e-4f)) return preset;
        }
        return null;
    }
}
