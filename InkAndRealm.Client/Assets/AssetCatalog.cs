using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Components;

namespace InkAndRealm.Client.Assets;

// Reads wwwroot/assets/registry.json (built by tools/assets) so menus, previews and sizes come from
// the asset registry instead of hard-coded lists. The canvas renderer reads the same file in
// ts/src/shared/assets.ts. If the file can't be loaded, every lookup returns null/empty and the
// callers fall back to their built-in defaults.
public sealed class AssetCatalog
{
    private readonly HttpClient _http;
    private Task? _loading;

    public AssetCatalog(NavigationManager navigation)
    {
        // The app's HttpClient points at the API server; registry.json is served by the client itself.
        _http = new HttpClient { BaseAddress = new Uri(navigation.BaseUri) };
    }

    public AssetRegistry? Registry { get; private set; }

    public bool IsLoaded => Registry is not null;

    public Task EnsureLoadedAsync() => _loading ??= LoadAsync();

    private async Task LoadAsync()
    {
        try
        {
            Registry = await _http.GetFromJsonAsync<AssetRegistry>("assets/registry.json", JsonOptions);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or NotSupportedException)
        {
            Console.WriteLine($"Asset registry could not be loaded: {ex.Message}");
            Registry = null;
        }
    }

    // Stored style values are registry ids ("oak"). Older rows hold "Oak"; ids compare case-insensitively.
    public static string NormalizeId(string? value)
        => string.Join('-', (value ?? string.Empty).Trim().ToLowerInvariant()
            .Split(new[] { ' ', '_', '-' }, StringSplitOptions.RemoveEmptyEntries));

    public AssetTypeInfo? GetType(string typeId)
        => Registry?.Types.TryGetValue(typeId, out var type) == true ? type : null;

    // Style ids of a type, in menu order.
    public IReadOnlyList<string> GetStyleIds(string typeId)
        => GetType(typeId)?.StyleOrder ?? (IReadOnlyList<string>)Array.Empty<string>();

    public string? GetStyleDisplayName(string typeId, string? styleId)
    {
        var type = GetType(typeId);
        return type is not null && type.Styles.TryGetValue(NormalizeId(styleId), out var style)
            ? style.DisplayName
            : null;
    }

    // Exact version when it exists, else the style's latest; unknown styles fall back to the type's first style.
    public AssetVersionInfo? Resolve(string typeId, string? styleId, string? variantId = null, int version = 0)
    {
        var type = GetType(typeId);
        if (type is null || type.StyleOrder.Count == 0)
        {
            return null;
        }

        if (!type.Styles.TryGetValue(NormalizeId(styleId), out var style))
        {
            style = type.Styles[type.StyleOrder[0]];
        }

        if (!style.Variants.TryGetValue(NormalizeId(variantId ?? "default"), out var variant)
            && !style.Variants.TryGetValue("default", out variant))
        {
            variant = style.Variants.Values.FirstOrDefault();
        }

        if (variant is null)
        {
            return null;
        }

        if (version > 0 && variant.Versions.TryGetValue(version.ToString(), out var exact))
        {
            return exact;
        }

        return variant.Versions.TryGetValue(variant.Latest.ToString(), out var latest) ? latest : null;
    }

    // The version number new placements are stamped with (0 = only a placeholder exists).
    public int GetLatestVersion(string typeId, string? styleId, string? variantId = null)
        => Resolve(typeId, styleId, variantId)?.Version ?? 0;

    // An image for menus and inspector portraits: the LOD meant for preview sizes, or the texture tile.
    public string? GetPreviewUrl(string typeId, string? styleId)
    {
        var entry = Resolve(typeId, styleId);
        return entry?.PreviewLodUrl ?? entry?.Texture?.Url;
    }

    // Asset types that have no built-in feature of their own; they are placed as generic assets.
    public IReadOnlyList<KeyValuePair<string, AssetTypeInfo>> GetGenericObjectTypes()
        => Registry?.Types
            .Where(pair => pair.Value.LegacyFeature is null && pair.Value.Kind == "object" && pair.Value.StyleOrder.Count > 0)
            .OrderBy(pair => pair.Value.DisplayName, StringComparer.OrdinalIgnoreCase)
            .ToList()
            ?? new List<KeyValuePair<string, AssetTypeInfo>>();

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };
}

public sealed class AssetRegistry
{
    public int Schema { get; set; }
    public string Units { get; set; } = "meters";
    public bool IncludesDrafts { get; set; }
    public Dictionary<string, AssetTypeInfo> Types { get; set; } = new();
}

public sealed class AssetTypeInfo
{
    public string DisplayName { get; set; } = string.Empty;
    public string Kind { get; set; } = "object";
    public List<string> Tools { get; set; } = new();
    public string? LegacyFeature { get; set; }
    public bool FixedSize { get; set; }
    public List<string> StyleOrder { get; set; } = new();
    public Dictionary<string, AssetStyleInfo> Styles { get; set; } = new();
}

public sealed class AssetStyleInfo
{
    public string DisplayName { get; set; } = string.Empty;
    public Dictionary<string, AssetVariantInfo> Variants { get; set; } = new();
}

public sealed class AssetVariantInfo
{
    public int Latest { get; set; }
    public Dictionary<string, AssetVersionInfo> Versions { get; set; } = new();
}

public sealed class AssetVersionInfo
{
    public string Id { get; set; } = string.Empty;
    public int Version { get; set; }
    public string Status { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public AssetSize? Size { get; set; }
    public AssetImage? Image { get; set; }
    public List<AssetLod> Lods { get; set; } = new();
    public string? ShadowUrl { get; set; }
    public AssetGenerator? Generator { get; set; }
    public AssetTexture? Texture { get; set; }

    // Largest natural dimension in meters: what LOD choice, hit testing and spacing scale from.
    [JsonIgnore]
    public float ObjectMeters => Size is null ? 1f : MathF.Max(Size.Width, Size.Height);

    // The most detailed LOD meant for objects of preview size (menus, portraits, thumbnails), so a large
    // close-up LOD (used only when zoomed right in) is never loaded just to draw a small picture.
    public const float PreviewPx = 128f;
    [JsonIgnore]
    public string? PreviewLodUrl => (Lods.FirstOrDefault(l => l.MinScreenPx <= PreviewPx) ?? Lods.LastOrDefault())?.Url;
}

public sealed class AssetSize
{
    public float Width { get; set; }
    public float Depth { get; set; }
    public float Height { get; set; }
}

public sealed class AssetImage
{
    public float Width { get; set; }
    public float Height { get; set; }
    public float UnitsPerMeter { get; set; }
    public float[] Anchor { get; set; } = new float[2];
    public float[]? Crop { get; set; }
    public bool PixelArt { get; set; }
}

public sealed class AssetLod
{
    public string Url { get; set; } = string.Empty;
    public float MinScreenPx { get; set; }
}

public sealed class AssetGenerator
{
    public string Id { get; set; } = string.Empty;
    public int Version { get; set; }
}

public sealed class AssetTexture
{
    public string Url { get; set; } = string.Empty;
    public float TileMeters { get; set; }
}
