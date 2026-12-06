using System.Collections.Immutable;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text.Json;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;

namespace InkAndRealm.Tests.Elevation;

// The C# height field (ElevationModel) and the TypeScript one (ts/src/shared/heightField.ts) must
// agree: tools decide in C# what the canvas shows in TS. Both are checked against the same fixture,
// Fixtures/heightfield.json (the TS side in ts/test/heightField.test.ts). Regenerate it after an
// intended change with INK_UPDATE_FIXTURES=1 dotnet test.
public sealed class HeightFieldParityTests
{
    private const double Tolerance = 1e-3;

    private static string FixturePath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "..", "Fixtures", "heightfield.json");

    public sealed record SourceJson(string Id, string LayerId, string SourceKind, int KindVersion, string Data);
    public sealed record SampleJson(float X, float Y, double Height, string? Region);
    public sealed record PickJson(float X, float ProjectedY, float Tolerance, double Y, double Z);
    public sealed record FixtureJson(List<SourceJson> Sources, List<SampleJson> Samples, List<PickJson> Picks);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = false };

    // Overlapping, nested, lowered, sheer and per-vertex-slope regions.
    private static List<ElevationSource> Sources()
    {
        var layer = new Guid("0f000000-0000-0000-0000-000000000001");
        RegionSource Region(float height, float angle, params float[] xy)
        {
            var points = Enumerable.Range(0, xy.Length / 2).Select(i => new MapPoint(xy[i * 2], xy[i * 2 + 1]));
            return RegionSource.Create(points, height, angle);
        }

        var plateau = Region(40, 30, 100, 100, 600, 120, 650, 500, 120, 480);
        var hill = Region(25, 60, 250, 220, 420, 230, 400, 380, 260, 360) with
        {
            VertexSlopeAngles = ImmutableArray.Create<float?>(null, 90f, null, 20f)
        };
        var basin = Region(-15, 45, 700, 600, 900, 620, 880, 780, 720, 760);
        var mesa = Region(30, 90, 700, 100, 850, 100, 850, 250, 700, 250);
        var star = Region(12, 25, 300, 600, 340, 680, 420, 690, 360, 740, 380, 820, 300, 770, 220, 820, 240, 740, 180, 690, 260, 680);
        // Slope profiles: an even slope, and a lowered region with a sheer step and a shelf.
        var even = Region(20, 50, 470, 580, 670, 600, 660, 850, 480, 830) with { Profile = ImmutableArray<float>.Empty };
        var stepped = Region(-18, 70, 890, 290, 990, 300, 985, 560, 895, 550) with
        {
            Profile = ImmutableArray.Create(0.3f, 0.2f, 0.3f, 0.6f, 0.7f, 0.7f),
            VertexSlopeAngles = ImmutableArray.Create<float?>(null, 30f, null, null)
        };
        return new[] { plateau, hill, basin, mesa, star, even, stepped }
            .Select((r, i) => r.Normalize().ToEntity(new Guid($"0e000000-0000-0000-0000-00000000000{i + 1}"), layer))
            .ToList();
    }

    private static ElevationModel Model(IEnumerable<ElevationSource> sources) =>
        ElevationModel.Build(sources.Select(s => RegionSource.FromEntity(s)!.ToSpec(s.Id)));

    private static FixtureJson Compute(List<ElevationSource> sources)
    {
        var model = Model(sources);
        var samples = new List<SampleJson>();
        for (var i = 0; i < 44; i++)
        {
            for (var j = 0; j < 38; j++)
            {
                // Off-grid so no sample lies exactly on an edge.
                var x = 12.37f + i * 23.11f;
                var y = 7.91f + j * 23.53f;
                samples.Add(new SampleJson(x, y, Math.Round(model.HeightAt(x, y), 5), model.RegionAt(x, y)?.Id.ToString()));
            }
        }

        var picks = new List<PickJson>();
        foreach (var (x, py) in new (float, float)[] { (330, 280), (330, 260), (200, 80), (775, 150), (775, 90), (800, 700), (310, 700), (50, 50) })
        {
            var pick = model.Pick(x, py, 0.05f);
            picks.Add(new PickJson(x, py, 0.05f, Math.Round(pick.Y, 4), Math.Round(pick.Z, 4)));
        }

        return new FixtureJson(
            sources.Select(s => new SourceJson(s.Id.ToString(), s.LayerId.ToString(), s.SourceKind, s.KindVersion, s.Data)).ToList(),
            samples, picks);
    }

    [Fact]
    public void MatchesTheSharedFixture()
    {
        var sources = Sources();
        Assert.Null(ElevationModel.Validate(sources.Select(s => RegionSource.FromEntity(s)!.ToSpec(s.Id)).ToList()));
        var computed = Compute(sources);
        var path = FixturePath();
        if (Environment.GetEnvironmentVariable("INK_UPDATE_FIXTURES") == "1" || !File.Exists(path))
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(computed, Json));
        }

        var fixture = JsonSerializer.Deserialize<FixtureJson>(File.ReadAllText(path), Json)!;
        // The fixture's sources are what the model is built from (both sides read the same JSON).
        var model = Model(fixture.Sources.Select(s => new ElevationSource(Guid.Parse(s.Id), Guid.Parse(s.LayerId), s.SourceKind, s.KindVersion, s.Data)));

        Assert.Contains(fixture.Samples, s => s.Height > 50); // nested hill on the plateau
        Assert.Contains(fixture.Samples, s => s.Height < -1); // basin
        foreach (var sample in fixture.Samples)
        {
            var height = model.HeightAt(sample.X, sample.Y);
            Assert.True(Math.Abs(height - sample.Height) <= Tolerance,
                string.Create(CultureInfo.InvariantCulture, $"height at ({sample.X}, {sample.Y}): {height} vs fixture {sample.Height}"));
            Assert.Equal(sample.Region, model.RegionAt(sample.X, sample.Y)?.Id.ToString());
        }
        foreach (var pick in fixture.Picks)
        {
            var result = model.Pick(pick.X, pick.ProjectedY, pick.Tolerance);
            Assert.True(Math.Abs(result.Y - pick.Y) <= 0.01 && Math.Abs(result.Z - pick.Z) <= 0.01,
                $"pick ({pick.X}, {pick.ProjectedY}): ({result.Y}, {result.Z}) vs fixture ({pick.Y}, {pick.Z})");
        }
    }
}
