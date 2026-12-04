using InkAndRealm.Client.Assets;
using InkAndRealm.Shared;

namespace InkAndRealm.Client.Pages.Editor.Components;

public static class ElevationText
{
    // "Edge 14 m wide", "Sheer cliff".
    public static string DescribeSlope(float height, float angle)
    {
        if (angle >= ElevationRules.MaxSlopeAngle - 0.01f) return "Sheer cliff";
        var width = ElevationRules.SlopeWidth(MathF.Abs(height), angle);
        var text = width >= 1000 ? $"{width / 1000:0.#} km" : width >= 10 ? $"{width:0} m" : $"{width:0.#} m";
        return angle >= ElevationRules.CliffAngle ? $"Cliff, edge {text} wide" : $"Edge {text} wide";
    }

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

    public static string TriState(bool? value) => value switch { true => "on", false => "off", _ => "default" };

    public static bool? FromTriState(string? value) => value switch { "on" => true, "off" => false, _ => null };
}
