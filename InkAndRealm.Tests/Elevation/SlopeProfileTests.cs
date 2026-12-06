using System.Collections.Immutable;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;

namespace InkAndRealm.Tests.Elevation;

public sealed class SlopeProfileTests
{
    [Fact]
    public void RoundedIsSmoothstep()
    {
        var p = SlopeProfile.Rounded;
        Assert.Equal(1.5d, p.MaxSlope);
        Assert.Equal(0.5d, p.Evaluate(0.5d), 9);
        Assert.Equal(0.104d, p.Evaluate(0.2d), 9);
    }

    [Fact]
    public void EvenIsStraight()
    {
        var p = SlopeProfile.From(Array.Empty<float>());
        Assert.True(p.IsEven);
        Assert.Equal(1d, p.MaxSlope, 9);
        foreach (var s in new[] { 0d, 0.1d, 0.37d, 0.9d, 1d }) Assert.Equal(s, p.Evaluate(s), 9);
        Assert.Equal(1d, p.Derivative(0.5d), 9);
    }

    [Fact]
    public void PresetsAreMonotoneAndEndAtTheTop()
    {
        foreach (var preset in SlopeProfile.Presets)
        {
            var p = SlopeProfile.From(preset.Points);
            var last = 0d;
            for (var i = 0; i <= 400; i++)
            {
                var e = p.Evaluate(i / 400d);
                Assert.True(e >= last - 1e-9, $"{preset.Id} falls at {i / 400d}");
                Assert.InRange(e, 0d, 1d);
                last = e;
            }
            Assert.Equal(1d, p.Evaluate(1d), 9);
            Assert.True(p.MaxSlope >= 1d - 1e-9, $"{preset.Id}: steepest {p.MaxSlope} is under the average");
        }
    }

    [Fact]
    public void EqualSMakesASheerStep()
    {
        var p = SlopeProfile.From(new[] { 0.5f, 0.2f, 0.5f, 0.8f });
        Assert.True(p.Evaluate(0.4999d) < 0.21d);
        Assert.True(p.Evaluate(0.5001d) > 0.79d);
        // The angle sets the steepest part that isn't the step.
        Assert.InRange(p.MaxSlope, 0.39d, 0.61d);
    }

    [Fact]
    public void NormalizeSortsClampsAndNeverFalls()
    {
        var points = SlopeProfile.Normalize(new[] { 0.8f, 0.5f, 0.2f, 0.6f, 1.4f, -1f, float.NaN, 0.5f });
        Assert.Equal(new[] { 0.2f, 0.6f, 0.8f, 0.6f, 1f, 0.6f }, points);
    }

    [Fact]
    public void LoweredRegionsKeepTheShapeTopSideUp()
    {
        // "Cliff on top": for a pit the steep part is at the rim (the outline), not at the floor.
        var preset = SlopeProfile.Presets.Single(p => p.Id == "cliff-top");
        var square = new[] { new MapPoint(0, 0), new MapPoint(400, 0), new MapPoint(400, 400), new MapPoint(0, 400) };
        RegionSource Make(float height) => RegionSource.Create(square, height, 40f) with { Profile = preset.Points!.ToImmutableArray() };
        var raised = new ElevationModel.Region(Make(30f).Normalize().ToSpec(Guid.NewGuid()));
        var lowered = new ElevationModel.Region(Make(-30f).Normalize().ToSpec(Guid.NewGuid()));
        // Raised: little height gained in the first fifth of the slope (the apron at the foot).
        Assert.True(raised.Fraction(0.2d) < 0.1d);
        // Lowered: most of the depth is lost in the first fifth (the cliff at the rim).
        Assert.True(lowered.Fraction(0.2d) > 0.5d);
    }

    [Fact]
    public void ProfileRoundTripsThroughJson()
    {
        var square = new[] { new MapPoint(0, 0), new MapPoint(10, 0), new MapPoint(10, 10) };
        var rounded = RegionSource.Create(square).Normalize();
        Assert.Null(RegionSource.FromJson(rounded.ToJson())!.Profile);
        Assert.DoesNotContain("profile", rounded.ToJson());

        var even = (rounded with { Profile = ImmutableArray<float>.Empty }).Normalize();
        var back = RegionSource.FromJson(even.ToJson())!;
        Assert.NotNull(back.Profile);
        Assert.Empty(back.Profile!.Value);

        var custom = (rounded with { Profile = ImmutableArray.Create(0.3f, 0.5f) }).Normalize();
        Assert.Equal(new[] { 0.3f, 0.5f }, RegionSource.FromJson(custom.ToJson())!.Profile!.Value.ToArray());
    }

    [Fact]
    public void WidthUsesTheProfilesSteepestPart()
    {
        Assert.Equal(1.5d * 10d, ElevationRules.SlopeWidth(10d, 45d), 6);
        Assert.Equal(10d, ElevationRules.SlopeWidth(10d, 45d, 1d), 6);
        Assert.Equal(0d, ElevationRules.SlopeWidth(10d, 90d, 1d));
    }
}
