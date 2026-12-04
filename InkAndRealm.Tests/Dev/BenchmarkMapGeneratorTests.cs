using InkAndRealm.Server.Dev;
using InkAndRealm.Shared;

namespace InkAndRealm.Tests.Dev;

public sealed class BenchmarkMapGeneratorTests
{
    [Theory]
    [InlineData(1_000)]
    [InlineData(20_000)]
    public void GeneratesRequestedObjectsAndValidRegions(int objects)
    {
        var map = BenchmarkMapGenerator.Generate(objects);

        Assert.Equal(objects, map.Objects.Count + map.Characters.Count);
        Assert.Equal(BenchmarkMapGenerator.ElevationRegionCount, map.Regions.Count);
        Assert.Null(ElevationModel.Validate(map.Regions.Select(BenchmarkMapGenerator.ToPolygon).ToList()));

        var model = ElevationModel.Build(map.Regions.Select(BenchmarkMapGenerator.ToPolygon));
        Assert.All(map.Objects.Take(500), o => Assert.False(model.IsCliff(o.X, o.Y)));
    }

    [Fact]
    public void IsDeterministic()
    {
        var a = BenchmarkMapGenerator.Generate(1_000);
        var b = BenchmarkMapGenerator.Generate(1_000);
        Assert.Equal(a.Objects, b.Objects);
    }
}
