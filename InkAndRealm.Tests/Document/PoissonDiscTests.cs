using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// The scatter brush's sampler: even spacing, filling the circle, growing from what is there.
public class PoissonDiscTests
{
    private static float MinDistance(IReadOnlyList<(float X, float Y)> points)
    {
        var best = float.PositiveInfinity;
        for (var i = 0; i < points.Count; i += 1)
        for (var j = i + 1; j < points.Count; j += 1)
        {
            best = MathF.Min(best, MathF.Sqrt(MathF.Pow(points[i].X - points[j].X, 2) + MathF.Pow(points[i].Y - points[j].Y, 2)));
        }
        return best;
    }

    [Fact]
    public void FillsTheCircleEvenly()
    {
        var points = PoissonDisc.FillCircle(0, 0, 20, 2, Array.Empty<(float, float)>(), (_, _) => false, new Random(1), 10_000);
        Assert.True(MinDistance(points) >= 2f - 1e-4f);
        Assert.All(points, p => Assert.True(p.X * p.X + p.Y * p.Y <= 400f + 1e-3f));
        // Area 1257 m² at 2 m: a maximal pattern holds about 0.6-0.7 points per spacing² (here ~190-220).
        Assert.InRange(points.Count, 160, 330);
    }

    [Fact]
    public void KeepsClearOfSeedsAndBlockedGround()
    {
        var seeds = new List<(float X, float Y)> { (0, 0), (3, 0), (0, 3) };
        var points = PoissonDisc.FillCircle(0, 0, 10, 2, seeds, (x, _) => x > 5, new Random(2), 10_000);
        Assert.NotEmpty(points);
        Assert.DoesNotContain(points, p => seeds.Contains(p));
        Assert.All(points, p => Assert.True(p.X <= 5));
        Assert.True(MinDistance(points.Concat(seeds).ToList()) >= 2f - 1e-4f);
    }

    [Fact]
    public void RepeatingAStampOverFilledGroundAddsNothing()
    {
        var first = PoissonDisc.FillCircle(0, 0, 8, 2, Array.Empty<(float, float)>(), (_, _) => false, new Random(3), 10_000);
        bool Near(float x, float y) => first.Any(p => (p.X - x) * (p.X - x) + (p.Y - y) * (p.Y - y) < 4f);
        var again = PoissonDisc.FillCircle(0, 0, 8, 2, first, Near, new Random(4), 10_000);
        // A maximal pattern leaves at most a stray gap or two.
        Assert.True(again.Count <= 3, $"{again.Count} added");
    }

    [Fact]
    public void StopsAtTheLimit()
    {
        var points = PoissonDisc.FillCircle(0, 0, 50, 1, Array.Empty<(float, float)>(), (_, _) => false, new Random(5), 25);
        Assert.Equal(25, points.Count);
    }
}
