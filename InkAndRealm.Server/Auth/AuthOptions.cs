namespace InkAndRealm.Server.Auth;

// "Auth" section of configuration.
public sealed class AuthOptions
{
    public const string Section = "Auth";

    // Where the Blazor client is served; emailed links point here (…/confirm-email?token=…).
    public string ClientBaseUrl { get; set; } = "http://localhost:5216";

    // The OAuth 2.0 Web client ID from Google Cloud Console. Empty disables "Sign in with Google".
    // Not a secret (it is sent to every browser), but keep it in user secrets / environment
    // variables alongside the rest of the deployment config.
    public string? GoogleClientId { get; set; }

    public static readonly TimeSpan ConfirmEmailLifetime = TimeSpan.FromHours(24);
    public static readonly TimeSpan ResetPasswordLifetime = TimeSpan.FromHours(1);
    // A new link is not emailed again within this window, so one address can't be flooded.
    public static readonly TimeSpan ResendCooldown = TimeSpan.FromMinutes(1);

    public string Link(string path, string token) =>
        $"{ClientBaseUrl.TrimEnd('/')}/{path}?token={Uri.EscapeDataString(token)}";
}
