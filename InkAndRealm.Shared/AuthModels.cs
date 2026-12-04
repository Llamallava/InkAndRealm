namespace InkAndRealm.Shared;

public sealed class RegisterRequest
{
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
}

public sealed class LoginRequest
{
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
}

public sealed class AuthResponse
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    // Sent as "Authorization: Bearer <token>" on every request.
    public string SessionToken { get; set; } = string.Empty;
}
