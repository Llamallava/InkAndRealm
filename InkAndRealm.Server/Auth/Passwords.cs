using InkAndRealm.Shared;

namespace InkAndRealm.Server.Auth;

public static class Passwords
{
    // Verified against when no account matches, so a wrong email takes as long as a wrong password.
    private static readonly string DummyHash = BCrypt.Net.BCrypt.EnhancedHashPassword("not-a-real-password");

    // EnhancedHashPassword pre-hashes with SHA-384, so passwords longer than BCrypt's 72-byte limit
    // still count in full.
    public static string Hash(string password) => BCrypt.Net.BCrypt.EnhancedHashPassword(password);

    public static bool Verify(string password, string? hash)
    {
        if (string.IsNullOrEmpty(hash))
        {
            BCrypt.Net.BCrypt.EnhancedVerify(password, DummyHash);
            return false;
        }

        try
        {
            return BCrypt.Net.BCrypt.EnhancedVerify(password, hash);
        }
        catch (BCrypt.Net.SaltParseException)
        {
            return false;
        }
    }

    // Null when acceptable, otherwise the reason to show the user.
    public static string? Problem(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < AuthRules.PasswordMinLength)
        {
            return $"Password must be at least {AuthRules.PasswordMinLength} characters.";
        }

        if (password.Length > AuthRules.PasswordMaxLength)
        {
            return $"Password can be at most {AuthRules.PasswordMaxLength} characters.";
        }

        if (string.IsNullOrWhiteSpace(password))
        {
            return "Password can't be only spaces.";
        }

        return null;
    }
}
