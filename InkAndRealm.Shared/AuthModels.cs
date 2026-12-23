namespace InkAndRealm.Shared;

public static class AuthRules
{
    public const int PasswordMinLength = 8;
    // BCrypt reads at most 72 bytes; the server pre-hashes (EnhancedHashPassword), so this cap only
    // keeps requests sane.
    public const int PasswordMaxLength = 128;
    public const int UsernameMaxLength = 64;
    public const int EmailMaxLength = 254;
}

public sealed class RegisterRequest
{
    public string Email { get; set; } = string.Empty;
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
}

public sealed class LoginRequest
{
    // An email address or a username.
    public string Login { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
}

public sealed class AuthResponse
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    // Sent as "Authorization: Bearer <token>" on every request.
    public string SessionToken { get; set; } = string.Empty;
}

// A sentence for the user, for endpoints that succeed without signing in (e.g. "check your inbox").
public sealed class AuthMessage
{
    public string Message { get; set; } = string.Empty;
}

// Forgot password.
public sealed class EmailRequest
{
    public string Email { get; set; } = string.Empty;
}

public sealed class ResendConfirmationRequest
{
    // An email address or a username (whatever was typed into the sign-in form).
    public string Login { get; set; } = string.Empty;
}

// The token from an emailed confirmation link.
public sealed class ConfirmEmailRequest
{
    public string Token { get; set; } = string.Empty;
}

public sealed class ResetPasswordRequest
{
    public string Token { get; set; } = string.Empty;
    public string NewPassword { get; set; } = string.Empty;
}

public sealed class ChangePasswordRequest
{
    // Required when the account already has a password; ignored for Google-only accounts setting
    // their first one.
    public string? CurrentPassword { get; set; }
    public string NewPassword { get; set; } = string.Empty;
}

public sealed class DeleteAccountRequest
{
    // Must match the account's username.
    public string ConfirmUsername { get; set; } = string.Empty;
    // Required when the account has a password; ignored for Google-only accounts.
    public string? Password { get; set; }
}

public sealed class GoogleSignInRequest
{
    // The ID token (JWT) that Google Identity Services hands the page.
    public string Credential { get; set; } = string.Empty;
    // Only for a new account: the username the person chose (sent after NeedsUsername).
    public string? Username { get; set; }
}

public sealed class GoogleSignInResult
{
    // Set when signed in.
    public AuthResponse? Session { get; set; }
    // No account yet: ask for a username, then send the same credential again with it.
    public bool NeedsUsername { get; set; }
    // The Google account's address, to show while asking.
    public string Email { get; set; } = string.Empty;
}

public sealed class AccountInfo
{
    public string Username { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public bool EmailConfirmed { get; set; }
    public bool HasPassword { get; set; }
    public bool HasGoogle { get; set; }
    public DateTime CreatedUtc { get; set; }
}

// Which sign-in methods the server offers. GoogleClientId is null until Google is configured.
public sealed class AuthProviders
{
    public string? GoogleClientId { get; set; }
}
