using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using InkAndRealm.Server.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InkAndRealm.Server.Auth;

// "Authorization: Bearer <session token>". Sessions are rows in Sessions keyed by the SHA-256 of
// the token, so a leaked database does not leak usable tokens.
public sealed class BearerSessionHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string SchemeName = "Session";

    private readonly AppDbContext _db;

    public BearerSessionHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        AppDbContext db)
        : base(options, logger, encoder)
    {
        _db = db;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = SessionTokens.FromHeader(Request.Headers.Authorization.ToString());
        if (token is null)
        {
            return AuthenticateResult.NoResult();
        }

        var hash = SessionTokens.Hash(token);
        var now = DateTime.UtcNow;
        var session = await _db.Sessions.AsNoTracking()
            .Where(s => s.TokenHash == hash && s.ExpiresUtc > now)
            .Select(s => new { s.UserId, s.User!.Username, s.User.Email })
            .FirstOrDefaultAsync(Context.RequestAborted);
        if (session is null)
        {
            return AuthenticateResult.Fail("Invalid or expired session.");
        }

        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, session.UserId.ToString()),
            new Claim(ClaimTypes.Name, session.Username),
            new Claim(ClaimTypes.Email, session.Email)
        }, SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }
}

public static class SessionTokens
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(14);

    public static string NewToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    public static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    public static string? FromHeader(string? header)
    {
        if (string.IsNullOrWhiteSpace(header) || !header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var token = header["Bearer ".Length..].Trim();
        return token.Length is > 0 and <= 256 ? token : null;
    }

    public static async Task<string> CreateSessionAsync(AppDbContext db, int userId)
    {
        var token = NewToken();
        var now = DateTime.UtcNow;
        db.Sessions.Add(new SessionRow
        {
            UserId = userId,
            TokenHash = Hash(token),
            CreatedUtc = now,
            ExpiresUtc = now + Lifetime
        });
        await db.SaveChangesAsync();
        return token;
    }
}

public static class ClaimsPrincipalExtensions
{
    public static int UserId(this ClaimsPrincipal user) =>
        int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier) ?? throw new InvalidOperationException("Not signed in."));

    public static int? UserIdOrNull(this ClaimsPrincipal user) =>
        int.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;
}
