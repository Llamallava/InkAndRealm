using InkAndRealm.Shared;
using Microsoft.JSInterop;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace InkAndRealm.Client.State;

// The signed-in user. The session token is stored in localStorage and sent as a bearer token by
// AuthHeaderHandler; it never appears in URLs or request bodies.
public sealed class UserState
{
    private const string StorageKey = "inkAndRealm.auth";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly IJSRuntime _js;
    private readonly HttpClient _http;
    private readonly AuthTokenStore _tokens;
    private Task? _initializing;

    public UserState(IJSRuntime js, HttpClient http, AuthTokenStore tokens)
    {
        _js = js;
        _http = http;
        _tokens = tokens;
        _tokens.Rejected += () => _ = SetUserAsync(null);
    }

    public AuthResponse? CurrentUser { get; private set; }
    public event Action? Changed;

    // Opens the sign-in panel in the header, with a line saying what it is for.
    public event Action<string>? SignInRequested;
    public void RequestSignIn(string reason) => SignInRequested?.Invoke(reason);

    public Task InitializeAsync() => _initializing ??= InitializeCoreAsync();

    private async Task InitializeCoreAsync()
    {
        try
        {
            var json = await _js.InvokeAsync<string?>("localStorage.getItem", StorageKey);
            if (string.IsNullOrWhiteSpace(json))
            {
                return;
            }

            var user = JsonSerializer.Deserialize<AuthResponse>(json, JsonOptions);
            if (user is null || string.IsNullOrWhiteSpace(user.SessionToken))
            {
                return;
            }

            _tokens.Token = user.SessionToken;
            HttpResponseMessage? response = null;
            try
            {
                response = await _http.GetAsync("api/auth/session");
            }
            catch (HttpRequestException)
            {
                // Server unreachable: keep the cached user rather than signing them out.
            }

            using (response)
            {
                if (response is null || response.IsSuccessStatusCode)
                {
                    var validated = response is null ? null : await response.Content.ReadFromJsonAsync<AuthResponse>(JsonOptions);
                    CurrentUser = validated is { SessionToken.Length: > 0 } ? validated : user;
                    _tokens.Token = CurrentUser.SessionToken;
                    Changed?.Invoke();
                    return;
                }

                if (response.StatusCode == HttpStatusCode.Unauthorized)
                {
                    _tokens.Token = null;
                    await _js.InvokeVoidAsync("localStorage.removeItem", StorageKey);
                    return;
                }

                CurrentUser = user;
                Changed?.Invoke();
            }
        }
        catch (Exception ex) when (ex is JSException or JsonException or InvalidOperationException)
        {
            // Storage unavailable or corrupt: continue signed out.
        }
    }

    public async Task SetUserAsync(AuthResponse? user)
    {
        CurrentUser = user;
        _tokens.Token = user?.SessionToken;
        try
        {
            if (user is null)
            {
                await _js.InvokeVoidAsync("localStorage.removeItem", StorageKey);
            }
            else
            {
                await _js.InvokeVoidAsync("localStorage.setItem", StorageKey, JsonSerializer.Serialize(user, JsonOptions));
            }
        }
        catch (JSException)
        {
            // Storage unavailable: the session lasts until the tab closes.
        }
        Changed?.Invoke();
    }

    // Which sign-in methods the server offers (Google is optional). Fetched once; null if the
    // server can't be reached, in which case the next call tries again.
    public Task<AuthProviders?> GetProvidersAsync() => _providers ??= LoadProvidersAsync();

    private Task<AuthProviders?>? _providers;

    private async Task<AuthProviders?> LoadProvidersAsync()
    {
        try
        {
            return await _http.GetFromJsonAsync<AuthProviders>("api/auth/providers", JsonOptions);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or NotSupportedException)
        {
            _providers = null;
            return null;
        }
    }

    public async Task SignOutAsync()
    {
        if (CurrentUser is not null)
        {
            try
            {
                using var _ = await _http.PostAsync("api/auth/logout", null);
            }
            catch (HttpRequestException)
            {
            }
        }
        await SetUserAsync(null);
    }
}
