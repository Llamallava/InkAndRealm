using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Data;
using InkAndRealm.Shared;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController : ControllerBase
{
    private readonly AppDbContext _db;

    public AuthController(AppDbContext db)
    {
        _db = db;
    }

    [HttpPost("register")]
    public async Task<ActionResult<AuthResponse>> Register([FromBody] RegisterRequest request)
    {
        var username = (request.Username ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(request.Password))
        {
            return BadRequest("Username and password are required.");
        }

        if (username.Length > 64)
        {
            return BadRequest("Username can be at most 64 characters.");
        }

        if (request.Password.Length < 6)
        {
            return BadRequest("Password must be at least 6 characters.");
        }

        var normalized = username.ToUpperInvariant();
        if (await _db.Users.AnyAsync(u => u.UsernameNormalized == normalized))
        {
            return Conflict("Username is already taken.");
        }

        var user = new UserRow
        {
            Username = username,
            UsernameNormalized = normalized,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            CreatedUtc = DateTime.UtcNow
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        var token = await SessionTokens.CreateSessionAsync(_db, user.Id);
        return Ok(new AuthResponse { UserId = user.Id, Username = user.Username, SessionToken = token });
    }

    [HttpPost("login")]
    public async Task<ActionResult<AuthResponse>> Login([FromBody] LoginRequest request)
    {
        var normalized = (request.Username ?? string.Empty).Trim().ToUpperInvariant();
        if (string.IsNullOrWhiteSpace(normalized) || string.IsNullOrWhiteSpace(request.Password))
        {
            return BadRequest("Username and password are required.");
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.UsernameNormalized == normalized);
        if (user is null || !BCrypt.Net.BCrypt.Verify(request.Password, user.PasswordHash))
        {
            return Unauthorized("Invalid username or password.");
        }

        var token = await SessionTokens.CreateSessionAsync(_db, user.Id);
        return Ok(new AuthResponse { UserId = user.Id, Username = user.Username, SessionToken = token });
    }

    // Validates the bearer token and returns who it belongs to.
    [Authorize]
    [HttpGet("session")]
    public ActionResult<AuthResponse> Session()
    {
        var token = SessionTokens.FromHeader(Request.Headers.Authorization.ToString()) ?? string.Empty;
        return Ok(new AuthResponse { UserId = User.UserId(), Username = User.Identity?.Name ?? string.Empty, SessionToken = token });
    }

    [Authorize]
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        var token = SessionTokens.FromHeader(Request.Headers.Authorization.ToString());
        if (token is not null)
        {
            var hash = SessionTokens.Hash(token);
            await _db.Sessions.Where(s => s.TokenHash == hash).ExecuteDeleteAsync();
        }
        return NoContent();
    }
}
