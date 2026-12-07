using System.Text.Json;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Assets;

// One asset: a registry type and style ("tree", "oak").
public sealed record AssetRef(string Type, string Style)
{
    public string Key => $"{Type}/{Style}".ToLowerInvariant();
}

// What the user keeps close at hand: for every asset group (trees, buildings, biomes...) the few
// assets shown in the editor's menus, chosen in the Asset library; and the assets they starred.
// Kept per user in this browser's localStorage, so it survives reloads and applies to every map.
// A group the user never changed shows its first SlotCount assets in registry order, so new art
// keeps appearing until the user curates that group.
public sealed class AssetShelf
{
    public const int SlotCount = 6;
    private const string StorageKeyPrefix = "inkAndRealm.assetShelf.";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly IJSRuntime _js;
    private readonly HashSet<string> _favorites = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, List<string>> _picks = new(StringComparer.OrdinalIgnoreCase);
    private string? _storageKey;

    public AssetShelf(IJSRuntime js) => _js = js;

    public event Action? Changed;

    // Loads the user's shelf; a different user (or none) starts from the defaults.
    public async Task LoadAsync(int userId)
    {
        var key = StorageKeyPrefix + userId;
        if (_storageKey == key) return;
        _storageKey = key;
        _favorites.Clear();
        _picks.Clear();
        try
        {
            var json = await _js.InvokeAsync<string?>("localStorage.getItem", key);
            if (string.IsNullOrWhiteSpace(json)) return;
            var stored = JsonSerializer.Deserialize<Stored>(json, JsonOptions);
            if (stored is null) return;
            foreach (var favorite in stored.Favorites ?? new()) _favorites.Add(favorite);
            foreach (var (group, keys) in stored.Picks ?? new())
            {
                _picks[group] = (keys ?? new()).Take(SlotCount).ToList();
            }
        }
        catch (Exception ex) when (ex is JSException or JsonException or InvalidOperationException)
        {
            // Storage unavailable or corrupt: start from the defaults.
        }
    }

    // ---- Favorites ----------------------------------------------------------------------

    public bool IsFavorite(AssetRef asset) => _favorites.Contains(asset.Key);

    public void ToggleFavorite(AssetRef asset)
    {
        if (!_favorites.Remove(asset.Key)) _favorites.Add(asset.Key);
        Save();
    }

    // ---- The group's chosen assets ------------------------------------------------------

    // The group's chosen assets in order, limited to those it still has. "items" is everything the
    // group offers, in registry order.
    public IReadOnlyList<AssetRef> Picks(string groupId, IReadOnlyList<AssetRef> items)
    {
        if (!_picks.TryGetValue(groupId, out var keys)) return items.Take(SlotCount).ToList();
        var byKey = items.GroupBy(i => i.Key).ToDictionary(g => g.Key, g => g.First());
        return keys.Select(k => byKey.GetValueOrDefault(k.ToLowerInvariant())).OfType<AssetRef>().Take(SlotCount).ToList();
    }

    public bool IsCustomized(string groupId) => _picks.ContainsKey(groupId);

    public void SetPicks(string groupId, IEnumerable<AssetRef> picks)
    {
        _picks[groupId] = picks.Select(p => p.Key).Distinct().Take(SlotCount).ToList();
        Save();
    }

    // Back to the group's defaults.
    public void ResetPicks(string groupId)
    {
        if (_picks.Remove(groupId)) Save();
    }

    private void Save()
    {
        Changed?.Invoke();
        if (_storageKey is null) return;
        var json = JsonSerializer.Serialize(new Stored { Favorites = _favorites.ToList(), Picks = _picks }, JsonOptions);
        _ = SaveAsync(_storageKey, json);
    }

    private async Task SaveAsync(string key, string json)
    {
        try
        {
            await _js.InvokeVoidAsync("localStorage.setItem", key, json);
        }
        catch (Exception ex) when (ex is JSException or InvalidOperationException)
        {
            // Storage unavailable or full: the choice lasts until the page closes.
        }
    }

    private sealed class Stored
    {
        public List<string>? Favorites { get; set; }
        public Dictionary<string, List<string>>? Picks { get; set; }
    }
}
