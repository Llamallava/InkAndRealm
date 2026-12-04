using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// Geometry crosses the wire as base64 GeometryBlob bytes inside entity JSON. This writes the shared
// fixture Fixtures/geometry.json; ts/test/geometryBlob.test.ts decodes it and re-encodes it byte
// for byte. Regenerate with INK_UPDATE_FIXTURES=1 dotnet test.
public sealed class GeometryFixtureTests
{
    private static string FixturePath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "..", "Fixtures", "geometry.json");

    private static readonly float[][] AreaRings =
    {
        new float[] { 0f, 0f, 120.5f, 0f, 120.5f, 80.25f, 0.1f, 80.25f },
        new float[] { 10f, 10f, 20f, 10f, 15f, 30.3f }
    };

    private static readonly float[][] PathRings = { new float[] { 5f, 5f, 2f, 60f, 40f, 3.5f, 200.75f, 90f, 8f } };

    private static JsonObject Build()
    {
        var owner = new Guid("0d000000-0000-0000-0000-000000000001");
        var chunk = new RegionChunk(RegionChunk.MakeId(owner, 2, 3), owner, 2, 3, new GeometryBlob(GeometryBlob.Encode(AreaRings, 2)));
        var river = new River(new Guid("0d000000-0000-0000-0000-000000000002"), new Guid("0d000000-0000-0000-0000-000000000003"),
            new GeometryBlob(GeometryBlob.Encode(PathRings, 3)), "river", 5, null);
        return new JsonObject
        {
            ["chunk"] = JsonSerializer.SerializeToNode<IMapEntity>(chunk, MapJson.Options),
            ["river"] = JsonSerializer.SerializeToNode<IMapEntity>(river, MapJson.Options),
            ["chunkRings"] = JsonSerializer.SerializeToNode(AreaRings),
            ["riverRings"] = JsonSerializer.SerializeToNode(PathRings)
        };
    }

    [Fact]
    public void EntitiesRoundTripThroughTheSharedFixture()
    {
        var path = FixturePath();
        var built = Build();
        if (Environment.GetEnvironmentVariable("INK_UPDATE_FIXTURES") == "1" || !File.Exists(path))
        {
            File.WriteAllText(path, built.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        }

        var fixture = JsonNode.Parse(File.ReadAllText(path))!;
        var chunk = Assert.IsType<RegionChunk>(fixture["chunk"].Deserialize<IMapEntity>(MapJson.Options));
        var river = Assert.IsType<River>(fixture["river"].Deserialize<IMapEntity>(MapJson.Options));
        Assert.Equal(AreaRings, chunk.Geometry.DecodeRings());
        Assert.Equal(PathRings, river.Path.DecodeRings());
        Assert.Equal(3, river.Path.Stride);
        Assert.Equal("chunk", fixture["chunk"]!["$t"]!.GetValue<string>());
        Assert.Equal(built.ToJsonString(), fixture.ToJsonString());
    }
}
