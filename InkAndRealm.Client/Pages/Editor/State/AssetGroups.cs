using InkAndRealm.Client.Assets;
using InkAndRealm.Client.Pages.Editor.Tools;

namespace InkAndRealm.Client.Pages.Editor.State;

// A kind of asset the editor lets you choose from: each placeable object type (Trees, Buildings,
// Characters, and any generic type), the biomes, and cliff wall styles. Each is one tab of the
// Asset library, and its chosen assets (AssetShelf) are what the editor's menus show.
public sealed record AssetGroup(string Id, string Name, string Icon, IReadOnlyList<AssetRef> Items);

public static class AssetGroups
{
    public const string BiomeGroup = "biome";
    public const string WallGroup = "cliff";

    // Object types shown first, in this order (the rest follow by name). Shared with the Library panel.
    public static readonly string[] PreferredOrder = { "tree", "vegetation", "house", "prop", "character" };

    // Placeable types whose natural tool is the scatter brush (trees, shrubs, grass...).
    public static bool PrefersScatter(string typeId) => typeId is "tree" or "vegetation";

    // Every group with at least one asset, in tab order: objects (built-in types first), then
    // biomes, then cliff walls.
    public static IReadOnlyList<AssetGroup> All(EditorContext ctx)
    {
        var groups = new List<AssetGroup>();
        var objectTypes = (ctx.Assets.Registry?.Types ?? new())
            .Where(t => t.Value.Kind == "object" && t.Value.StyleOrder.Count > 0)
            .OrderBy(t => Array.IndexOf(PreferredOrder, t.Key) is var i && i >= 0 ? i : PreferredOrder.Length)
            .ThenBy(t => t.Value.DisplayName, StringComparer.OrdinalIgnoreCase);
        foreach (var (typeId, type) in objectTypes)
        {
            groups.Add(new AssetGroup(typeId, type.DisplayName, ObjectIcon(typeId),
                type.StyleOrder.Select(s => new AssetRef(typeId, s)).ToList()));
        }

        groups.Add(Biomes(ctx));
        var walls = Walls(ctx);
        if (walls.Items.Count > 0) groups.Add(walls);
        return groups;
    }

    public static AssetGroup? Find(EditorContext ctx, string? id) =>
        id is null ? null : All(ctx).FirstOrDefault(g => string.Equals(g.Id, id, StringComparison.OrdinalIgnoreCase));

    // Land biomes, then the ones painted on water (swamp, deep ocean).
    public static AssetGroup Biomes(EditorContext ctx)
    {
        var land = ctx.Assets.GetStyleIds(RegionPaintTool.BiomeType);
        var landStyles = land.Count > 0 ? land : new[] { "forest", "plains", "desert" };
        var items = landStyles.Select(s => new AssetRef(RegionPaintTool.BiomeType, s))
            .Concat(RegionPaintTool.WaterStyles(ctx).Select(s => new AssetRef(RegionPaintTool.WaterType, s)))
            .ToList();
        return new AssetGroup(BiomeGroup, "Biomes", "palette", items);
    }

    // Registry cliff wall styles (the built-in inked cliff is not an asset and is always offered).
    public static AssetGroup Walls(EditorContext ctx) =>
        new(WallGroup, "Cliff walls", "elevation", ctx.Assets.GetStyleIds("cliff").Select(s => new AssetRef("cliff", s)).ToList());

    // The group's chosen assets.
    public static IReadOnlyList<AssetRef> Picks(EditorContext ctx, AssetGroup group) => ctx.Shelf.Picks(group.Id, group.Items);

    // The chosen assets of the group a registry type belongs to (empty if it has none).
    public static IReadOnlyList<AssetRef> PicksFor(EditorContext ctx, string typeId)
    {
        var group = typeId switch
        {
            "cliff" => Walls(ctx),
            RegionPaintTool.BiomeType or RegionPaintTool.WaterType => Biomes(ctx),
            _ => All(ctx).FirstOrDefault(g => string.Equals(g.Id, typeId, StringComparison.OrdinalIgnoreCase))
        };
        return group is null ? Array.Empty<AssetRef>() : Picks(ctx, group);
    }

    public static string Label(EditorContext ctx, AssetRef asset) =>
        ctx.Assets.GetStyleDisplayName(asset.Type, asset.Style) ?? asset.Style;

    public static string ObjectIcon(string typeId) => typeId switch
    {
        "tree" => "tree",
        "vegetation" => "sprout",
        "house" => "home",
        "character" => "user",
        "prop" => "package",
        _ => "mountain"
    };

    // Opens the Asset library on a group (null: the first one).
    public static void OpenBrowser(EditorContext ctx, string? groupId)
    {
        ctx.Session.AssetBrowserGroup = groupId ?? All(ctx).FirstOrDefault()?.Id ?? BiomeGroup;
        ctx.RequestUi();
    }
}
