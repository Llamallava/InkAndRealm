using InkAndRealm.Client.Assets;
using InkAndRealm.Client.Pages.Editor.State;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Elevation;

namespace InkAndRealm.Client.Pages.Editor.Components;

public static class ElevationText
{
    // "Edge 14 m wide", "Sheer cliff". maxSlope: the profile's (SlopeProfile.MaxSlope).
    public static string DescribeSlope(float height, float angle, double maxSlope = ElevationRules.ProfileMaxSlope, string? units = null)
    {
        if (angle >= ElevationRules.MaxSlopeAngle - 0.01f) return "Sheer cliff";
        var width = ElevationRules.SlopeWidth(MathF.Abs(height), angle, maxSlope);
        var text = MapScale.IsImperial(units) ? MapScale.FormatDistance((float)width, units)
            : width >= 1000 ? $"{width / 1000:0.#} km" : width >= 10 ? $"{width:0} m" : $"{width:0.#} m";
        return angle >= ElevationRules.CliffAngle ? $"Cliff, edge {text} wide" : $"Edge {text} wide";
    }

    // SVG path of a profile for a w × h preview box: from the outline (left) inward (right).
    public static string ProfilePath(IReadOnlyList<float>? points, bool lowered, float w = 36f, float h = 18f)
    {
        var shape = SlopeProfile.From(points);
        var sb = new System.Text.StringBuilder();
        const int samples = 48;
        for (var i = 0; i <= samples; i++)
        {
            var x = i / (double)samples;
            var e = shape.Evaluate(lowered ? 1d - x : x);
            sb.Append(i == 0 ? "M" : " L").Append(FormattableString.Invariant($"{x * w:0.##} {(1d - e) * (h - 2) + 1:0.##}"));
        }
        return sb.ToString();
    }

    // The preset name of a stored profile, or "Custom".
    public static string ProfileName(IReadOnlyList<float>? points) => SlopeProfile.PresetFor(points)?.Label ?? "Custom";

    // Registry wall styles (type "cliff"); the built-in inked cliff is the empty value.
    public static IReadOnlyList<(string Id, string Label)> WallStyles(AssetCatalog assets)
    {
        var options = new List<(string, string)> { (string.Empty, "Inked cliff") };
        foreach (var style in assets.GetStyleIds("cliff"))
        {
            options.Add((style, assets.GetStyleDisplayName("cliff", style) ?? style));
        }
        return options;
    }

    // The wall styles the menus offer: the inked cliff, the ones the user keeps in their Library
    // (chosen in the Asset library), and "current" if it isn't among them.
    public static IReadOnlyList<(string Id, string Label)> WallChoices(EditorContext ctx, string? current)
    {
        var options = new List<(string Id, string Label)> { (string.Empty, "Inked cliff") };
        foreach (var asset in AssetGroups.Picks(ctx, AssetGroups.Walls(ctx)))
        {
            options.Add((asset.Style, AssetGroups.Label(ctx, asset)));
        }
        if (!string.IsNullOrEmpty(current) && !options.Any(o => string.Equals(o.Id, current, StringComparison.OrdinalIgnoreCase)))
        {
            options.Add((current, ctx.Assets.GetStyleDisplayName("cliff", current) ?? current));
        }
        return options;
    }

    // The menu entry that opens the Asset library on wall styles instead of choosing one.
    public const string BrowseWalls = "__browse";

    public static bool HasWallAssets(EditorContext ctx) => AssetGroups.Walls(ctx).Items.Count > 0;

    public static string TriState(bool? value) => value switch { true => "on", false => "off", _ => "default" };

    public static bool? FromTriState(string? value) => value switch { "on" => true, "off" => false, _ => null };
}
