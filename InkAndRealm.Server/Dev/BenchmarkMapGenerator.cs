using InkAndRealm.Shared;

namespace InkAndRealm.Server.Dev;

// Development-only: deterministic benchmark maps (refactor-plan.md, phase 0). The output is a
// neutral description (no entities), so the generator survives schema changes; DevController turns
// it into rows.
public static class BenchmarkMapGenerator
{
    public const float MapWidth = 4000f;
    public const float MapHeight = 2400f;
    public const int ElevationRegionCount = 20;

    public sealed record BenchObject(string AssetType, string Style, float X, float Y, float Size, int Seed);

    public sealed record BenchRegion(List<MapPointDto> Points, float HeightMeters, float SlopeAngle);

    public sealed record BenchMap(
        string Name,
        float Width,
        float Height,
        List<MapPointDto> Land,
        List<BenchRegion> Regions,
        List<BenchObject> Objects,
        List<BenchObject> Characters);

    private static readonly string[] TreeStyles = { "oak", "pine", "birch", "palm" };
    private static readonly string[] HouseStyles = { "cottage", "cabin", "manor" };
    private static readonly string[] CharacterStyles = { "villager", "peasant", "worker", "noble" };

    public static BenchMap Generate(int objectCount, int seed = 1234)
    {
        var rng = new Random(seed + objectCount);
        var land = Blob(MapWidth / 2f, MapHeight / 2f, MapWidth * 0.46f, MapHeight * 0.44f, 96, 0.06f, rng);
        var regions = BuildRegions(rng);
        var model = ElevationModel.Build(regions.Select(ToPolygon));

        var objects = new List<BenchObject>(objectCount);
        var characters = new List<BenchObject>();
        var characterCount = Math.Max(5, objectCount / 100);
        var attempts = 0;
        while (objects.Count + characters.Count < objectCount && attempts < objectCount * 20)
        {
            attempts += 1;
            var x = (float)(rng.NextDouble() * MapWidth);
            var y = (float)(rng.NextDouble() * MapHeight);
            if (!InsidePolygon(land, x, y) || model.IsCliff(x, y))
            {
                continue;
            }

            var objectSeed = rng.Next(1, int.MaxValue);
            if (characters.Count < characterCount && rng.NextDouble() < 0.02)
            {
                characters.Add(new BenchObject("character", Pick(CharacterStyles, rng), x, y, 1f, objectSeed));
                continue;
            }

            var isHouse = rng.NextDouble() < 0.15;
            objects.Add(isHouse
                ? new BenchObject("house", Pick(HouseStyles, rng), x, y, 0.8f + (float)rng.NextDouble() * 0.4f, objectSeed)
                : new BenchObject("tree", Pick(TreeStyles, rng), x, y, 0.7f + (float)rng.NextDouble() * 0.8f, objectSeed));
        }

        return new BenchMap($"Benchmark {objectCount:N0}", MapWidth, MapHeight, land, regions, objects, characters);
    }

    public static AreaPolygonDto ToPolygon(BenchRegion region) => new()
    {
        FeatureType = ElevationRules.FeatureType,
        Points = region.Points,
        Elevation = new ElevationDto
        {
            HeightMeters = region.HeightMeters,
            SlopeAngle = region.SlopeAngle,
            VertexSlopeAngles = region.Points.Select(_ => (float?)null).ToList()
        }
    };

    // 18 top-level regions on a 6×3 grid; two of them get a nested inner region (20 in all).
    private static List<BenchRegion> BuildRegions(Random rng)
    {
        var regions = new List<BenchRegion>();
        var candidates = new List<(float X, float Y, float Radius)>();
        const int columns = 6;
        const int rows = 3;
        var cellW = MapWidth * 0.84f / columns;
        var cellH = MapHeight * 0.8f / rows;
        var originX = MapWidth * 0.08f;
        var originY = MapHeight * 0.1f;
        for (var row = 0; row < rows; row += 1)
        {
            for (var column = 0; column < columns; column += 1)
            {
                var cx = originX + (column + 0.5f) * cellW;
                var cy = originY + (row + 0.5f) * cellH;
                var index = row * columns + column;
                var height = index % 5 == 4 ? -15f : 20f + (index * 37 % 100);
                var angle = 30f + (index * 13 % 40);
                // Keep the slope inside the cell so neighbors never overlap.
                var slope = (float)ElevationRules.SlopeWidth(height, angle);
                var rx = Math.Max(cellW * 0.38f - slope * 0.5f, 40f);
                var ry = Math.Max(cellH * 0.38f - slope * 0.5f, 40f);
                var outer = Blob(cx, cy, rx, ry, 48, 0.08f, rng);
                regions.Add(new BenchRegion(outer, height, angle));
                if (height > 0)
                {
                    candidates.Add((cx, cy, Math.Min(rx, ry)));
                }
            }
        }

        // Nested plateaus on the flat tops of some parents: shrink each until it fits.
        foreach (var (cx, cy, radius) in candidates)
        {
            if (regions.Count >= ElevationRegionCount)
            {
                break;
            }

            foreach (var factor in new[] { 0.4f, 0.3f, 0.2f, 0.12f, 0.07f })
            {
                var r = radius * factor;
                regions.Add(new BenchRegion(Blob(cx, cy, r, r, 32, 0.03f, rng), 12f, 60f));
                if (ElevationModel.Validate(regions.Select(ToPolygon).ToList()) is null)
                {
                    break;
                }

                regions.RemoveAt(regions.Count - 1);
            }
        }

        // 18 top-level regions plus up to 2 nested ones.
        var message = ElevationModel.Validate(regions.Select(ToPolygon).ToList());
        if (message is not null)
        {
            throw new InvalidOperationException($"Benchmark elevation regions are invalid: {message}");
        }

        return regions;
    }

    private static List<MapPointDto> Blob(float cx, float cy, float rx, float ry, int count, float wobble, Random rng)
    {
        var phase1 = rng.NextDouble() * Math.PI * 2;
        var phase2 = rng.NextDouble() * Math.PI * 2;
        var points = new List<MapPointDto>(count);
        for (var i = 0; i < count; i += 1)
        {
            var t = i / (double)count * Math.PI * 2;
            var r = 1 + wobble * (Math.Sin(3 * t + phase1) + 0.5 * Math.Sin(7 * t + phase2));
            points.Add(new MapPointDto
            {
                X = (float)(cx + Math.Cos(t) * rx * r),
                Y = (float)(cy + Math.Sin(t) * ry * r)
            });
        }

        return points;
    }

    private static bool InsidePolygon(List<MapPointDto> polygon, float x, float y)
    {
        var inside = false;
        for (int i = 0, j = polygon.Count - 1; i < polygon.Count; j = i++)
        {
            var a = polygon[i];
            var b = polygon[j];
            if ((a.Y > y) != (b.Y > y) && x < (b.X - a.X) * (y - a.Y) / (b.Y - a.Y) + a.X)
            {
                inside = !inside;
            }
        }

        return inside;
    }

    private static string Pick(string[] values, Random rng) => values[rng.Next(values.Length)];
}
