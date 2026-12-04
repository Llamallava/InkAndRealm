using System.Buffers.Binary;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Document;

// The browser packs a snapshot's objects (ts/src/shared/objectPack.ts) and C# reads them. This
// writes the shared fixture Fixtures/objectPack.json; ts/test/objectPack.test.ts packs the same
// objects and must produce the same bytes. Regenerate with INK_UPDATE_FIXTURES=1 dotnet test.
public sealed class ObjectPackTests
{
    private static string FixturePath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "..", "Fixtures", "objectPack.json");

    private static readonly Guid Layer = new("7d60a482-a29e-4057-bb8e-90c779f0ddaf");

    private static readonly PlacedObject[] Objects =
    {
        new(new Guid("00012c68-d742-447d-be5d-fec3d1d4e8bb"), Layer, "tree", "oak", "default", 0, 1892.7728f, 984.928f, 0.8195729f, 0f, true, 1646787186),
        new(new Guid("FFEEDDCC-BBAA-9988-7766-554433221100"), Layer, "house", "cottage", "default", 3, -12.5f, 0.1f, 2f, 45.25f, false, -7),
        new(new Guid("0006a813-54eb-4cbd-aa95-8f2197151f2c"), Guid.Empty, "tree", "pine", "snowy ❄", 0, 3329.713f, 994.89136f, 0.7406655f, -90f, false, int.MinValue)
    };

    [Fact]
    public void RoundTrips()
    {
        var read = ObjectPack.Read(ObjectPack.Write(Objects));
        Assert.Equal(Objects, read);
        Assert.Same(read[0].AssetType, read[2].AssetType);
    }

    [Fact]
    public void EmptyPackRoundTrips()
    {
        var bytes = ObjectPack.Write(Array.Empty<PlacedObject>());
        Assert.Equal(12, bytes.Length);
        Assert.Empty(ObjectPack.Read(bytes));
    }

    [Fact]
    public void RejectsWrongMagicAndLength()
    {
        var bytes = ObjectPack.Write(Objects);
        Assert.Throws<FormatException>(() => ObjectPack.Read(bytes.AsSpan(0, bytes.Length - 1)));
        bytes[0] = (byte)'X';
        Assert.Throws<FormatException>(() => ObjectPack.Read(bytes));
    }

    [Fact]
    public void ReadsTheBrowserSplitOfASnapshot()
    {
        var settings = TestMaps.Settings();
        var rest = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new MapSnapshot { Revision = 4, Settings = settings }, MapJson.Options));
        var pack = ObjectPack.Write(Objects);
        var envelope = new byte[4 + rest.Length + pack.Length];
        BinaryPrimitives.WriteUInt32LittleEndian(envelope, (uint)rest.Length);
        rest.CopyTo(envelope, 4);
        pack.CopyTo(envelope, 4 + rest.Length);

        var snapshot = ObjectPack.ReadSplitSnapshot(envelope)!;
        Assert.Equal(4, snapshot.Revision);
        Assert.Equal(settings, snapshot.Settings);
        Assert.Equal(Objects, snapshot.Objects);
        Assert.Throws<FormatException>(() => ObjectPack.ReadSplitSnapshot(envelope.AsSpan(0, 3)));
    }

    [Fact]
    public void MatchesTheSharedFixture()
    {
        var path = FixturePath();
        var built = new JsonObject
        {
            ["objects"] = JsonSerializer.SerializeToNode(Objects, MapJson.Options),
            ["pack"] = Convert.ToBase64String(ObjectPack.Write(Objects))
        };
        if (Environment.GetEnvironmentVariable("INK_UPDATE_FIXTURES") == "1" || !File.Exists(path))
        {
            File.WriteAllText(path, built.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        }

        var fixture = JsonNode.Parse(File.ReadAllText(path))!;
        Assert.Equal(built.ToJsonString(), fixture.ToJsonString());
        Assert.Equal(Objects, ObjectPack.Read(Convert.FromBase64String(fixture["pack"]!.GetValue<string>())));
    }
}
