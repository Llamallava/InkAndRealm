using System.Text.Json;

namespace InkAndRealm.Shared.Structures;

public readonly record struct StyleRange(float Default, float Min, float Max)
{
    public float Clamp(float value) => float.IsFinite(value) ? Math.Clamp(value, Min, Max) : Default;
}

// One kind of node a style offers at a corner or along the line (tower, gatehouse, gate). Its sizes
// are expressions of the wall's h and t (StructureExpr); a node on a map may override each.
public sealed record StructureNodeKind(
    string Kind,
    string Name,
    string? R,
    string? W,
    string? D,
    string? H,
    string? Gw,
    string? Gh,
    string? Roof,
    bool Cut)
{
    public bool IsTower => Kind is StructureNodeKinds.RoundTower or StructureNodeKinds.SquareTower;
    public bool IsGate => Kind is StructureNodeKinds.Gate or StructureNodeKinds.Gatehouse;
}

// The node primitives the renderer knows (ts/src/shared/structures.ts draws each).
public static class StructureNodeKinds
{
    public const string RoundTower = "tower-round";
    public const string SquareTower = "tower-square";
    public const string Gatehouse = "gatehouse";
    public const string Gate = "gate";

    public static bool IsKnown(string? kind) => kind is RoundTower or SquareTower or Gatehouse or Gate;
}

// What a wall or fence is made of (Structures/structure-styles.json). C# reads the parts it needs
// for the tool and the inspector; the renderer reads the whole style.
public sealed record StructureStyle(
    string Id,
    int Version,
    string Family,
    string Name,
    string Description,
    StyleRange Height,
    StyleRange Thickness,
    IReadOnlyList<StructureNodeKind> Nodes,
    IReadOnlyDictionary<string, string>? Textures = null)
{
    public StructureNodeKind? Node(string? kind) => Nodes.FirstOrDefault(n => n.Kind == kind);

    // The registry texture type a material can wear as a surface asset ("masonry"), or null.
    public string? TextureOf(string material) => Textures is not null && Textures.TryGetValue(material, out var type) ? type : null;

    // Materials that can wear a surface asset, in file order, with their texture type.
    public IEnumerable<(string Material, string Type)> SkinnableMaterials =>
        Textures is null ? Enumerable.Empty<(string, string)>() : Textures.Select(p => (p.Key, p.Value));

    public StructureNodeKind? FirstTower => Nodes.FirstOrDefault(n => n.IsTower);
}

public static class StructureStyles
{
    public const string WallFamily = "wall";
    public const string FenceFamily = "fence";

    private static readonly Lazy<IReadOnlyList<StructureStyle>> Loaded = new(Load);

    // Every built-in style, latest version of each first in file order.
    public static IReadOnlyList<StructureStyle> All => Loaded.Value;

    public static IEnumerable<StructureStyle> Latest =>
        All.GroupBy(s => s.Id).Select(g => g.OrderByDescending(s => s.Version).First());

    public static StructureStyle Default => Latest.First();

    // The style (latest version when version is null or unknown), or null for an unknown id.
    public static StructureStyle? Find(string? id, int? version = null)
    {
        if (string.IsNullOrEmpty(id)) return null;
        StructureStyle? latest = null;
        foreach (var style in All)
        {
            if (style.Id != id) continue;
            if (version is { } v && style.Version == v) return style;
            if (latest is null || style.Version > latest.Version) latest = style;
        }
        return latest;
    }

    public static string FamilyName(string family) => family switch
    {
        WallFamily => "Walls",
        FenceFamily => "Fences",
        _ => family
    };

    private static IReadOnlyList<StructureStyle> Load()
    {
        using var stream = typeof(StructureStyles).Assembly.GetManifestResourceStream("InkAndRealm.Shared.Structures.structure-styles.json")
            ?? throw new InvalidOperationException("structure-styles.json is not embedded in InkAndRealm.Shared.");
        using var doc = JsonDocument.Parse(stream);
        return Parse(doc.RootElement);
    }

    public static IReadOnlyList<StructureStyle> Parse(JsonElement root)
    {
        var result = new List<StructureStyle>();
        foreach (var s in root.GetProperty("styles").EnumerateArray())
        {
            var nodes = new List<StructureNodeKind>();
            if (s.TryGetProperty("nodes", out var nodeList))
            {
                foreach (var n in nodeList.EnumerateArray())
                {
                    nodes.Add(new StructureNodeKind(
                        n.GetProperty("kind").GetString()!,
                        n.GetProperty("name").GetString()!,
                        Text(n, "r"), Text(n, "w"), Text(n, "d"), Text(n, "h"), Text(n, "gw"), Text(n, "gh"),
                        n.TryGetProperty("roof", out var roof) ? roof.GetString() : null,
                        n.TryGetProperty("cut", out var cut) && cut.ValueKind == JsonValueKind.True));
                }
            }
            var textures = new Dictionary<string, string>();
            if (s.TryGetProperty("materials", out var materials))
            {
                foreach (var m in materials.EnumerateObject())
                {
                    if (m.Value.TryGetProperty("texture", out var tex) && tex.GetString() is { Length: > 0 } type) textures[m.Name] = type;
                }
            }
            result.Add(new StructureStyle(
                s.GetProperty("id").GetString()!,
                s.GetProperty("version").GetInt32(),
                s.GetProperty("family").GetString()!,
                s.GetProperty("name").GetString()!,
                s.TryGetProperty("description", out var d) ? d.GetString() ?? "" : "",
                Range(s.GetProperty("height")),
                Range(s.GetProperty("thickness")),
                nodes,
                textures));
        }
        return result;
    }

    private static string? Text(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) ? StructureExpr.Text(v) : null;

    private static StyleRange Range(JsonElement e) =>
        new(e.GetProperty("default").GetSingle(), e.GetProperty("min").GetSingle(), e.GetProperty("max").GetSingle());
}
