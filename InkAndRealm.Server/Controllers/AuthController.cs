using System.Net.Mail;
using System.Security.Claims;
using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Email;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace InkAndRealm.Server.Controllers;

// Accounts: email + password (confirmed by an emailed link), Google sign-in, password reset and
// change. Every successful sign-in returns a session token (see BearerSessionHandler).
//
// Error replies are plain sentences the client shows as-is. None of them is a 401 except a bad
// password on sign-in: the client treats a 401 on an authenticated request as "session over".
[ApiController]
[Route("api/auth")]
public sealed class AuthController : ControllerBase
{
    private const string CheckInboxForReset =
        "If an account uses that email, a link to reset its password is on its way. Check your inbox (and spam folder).";

    private readonly AppDbContext _db;
    private readonly IEmailSender _email;
    private readonly IGoogleTokenValidator _google;
    private readonly AuthOptions _options;
    private readonly ILogger<AuthController> _logger;

    public AuthController(
        AppDbContext db,
        IEmailSender email,
        IGoogleTokenValidator google,
        IOptions<AuthOptions> options,
        ILogger<AuthController> logger)
    {
        _db = db;
        _email = email;
        _google = google;
        _options = options.Value;
        _logger = logger;
    }

    [HttpGet("providers")]
    public ActionResult<AuthProviders> Providers() =>
        Ok(new AuthProviders { GoogleClientId = _google.IsConfigured ? _options.GoogleClientId : null });

    // Creates the account and emails a confirmation link; signing in waits for that link.
    [HttpPost("register")]
    [EnableRateLimiting(AuthRateLimits.SendsEmail)]
    public async Task<ActionResult<AuthMessage>> Register([FromBody] RegisterRequest request)
    {
        var email = (request.Email ?? string.Empty).Trim();
        var username = (request.Username ?? string.Empty).Trim();

        var problem = EmailProblem(email) ?? UsernameProblem(username) ?? Passwords.Problem(request.Password);
        if (problem is not null)
        {
            return BadRequest(problem);
        }

        var emailNormalized = NormalizeEmail(email);
        var usernameNormalized = username.ToUpperInvariant();

        var existing = await _db.Users.FirstOrDefaultAsync(u => u.EmailNormalized == emailNormalized);
        if (existing is not null)
        {
            if (existing.EmailConfirmed)
            {
                return Conflict("An account with this email already exists. Sign in, or use \"Forgot password?\" to get back into it.");
            }

            // Never confirmed, so never signed in: whoever controls the inbox gets to start over
            // (this also stops someone parking an account on another person's address).
            _db.Users.Remove(existing);
            await _db.SaveChangesAsync();
        }

        if (await _db.Users.AnyAsync(u => u.UsernameNormalized == usernameNormalized))
        {
            return Conflict("That username is taken. Try another.");
        }

        var user = new UserRow
        {
            Username = username,
            UsernameNormalized = usernameNormalized,
            Email = email,
            EmailNormalized = emailNormalized,
            PasswordHash = Passwords.Hash(request.Password),
            CreatedUtc = DateTime.UtcNow
        };
        _db.Users.Add(user);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            // Lost a race with another sign-up for the same email or username.
            return Conflict("That email or username was just taken. Try again.");
        }

        await SendConfirmationAsync(user);
        return Ok(new AuthMessage { Message = $"Almost there! We sent a confirmation link to {email}. Open it to finish creating your account." });
    }

    [HttpPost("login")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<ActionResult<AuthResponse>> Login([FromBody] LoginRequest request)
    {
        var login = (request.Login ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(login) || string.IsNullOrEmpty(request.Password))
        {
            return BadRequest("Enter your email (or username) and password.");
        }

        var user = await FindByLoginAsync(login);
        if (!Passwords.Verify(request.Password, user?.PasswordHash))
        {
            return Unauthorized("Wrong email, username or password.");
        }

        if (!user!.EmailConfirmed)
        {
            // Only reached with the right password, so this reveals nothing to a guesser.
            return StatusCode(StatusCodes.Status403Forbidden,
                "Confirm your email before signing in: open the link we sent you, or send a new one.");
        }

        return Ok(await SignInAsync(user));
    }

    [HttpPost("confirm-email")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<ActionResult<AuthResponse>> ConfirmEmail([FromBody] ConfirmEmailRequest request)
    {
        var user = await AccountTokens.ConsumeAsync(_db, request.Token, AccountTokenPurpose.ConfirmEmail);
        if (user is null)
        {
            return BadRequest("This confirmation link is invalid, already used, or expired. Sign in to have a new one sent.");
        }

        user.EmailConfirmed = true;
        await _db.SaveChangesAsync();
        return Ok(await SignInAsync(user));
    }

    [HttpPost("resend-confirmation")]
    [EnableRateLimiting(AuthRateLimits.SendsEmail)]
    public async Task<ActionResult<AuthMessage>> ResendConfirmation([FromBody] ResendConfirmationRequest request)
    {
        var user = await FindByLoginAsync(request.Login);
        if (user is { EmailConfirmed: false }
            && !await AccountTokens.RecentlyIssuedAsync(_db, user.Id, AccountTokenPurpose.ConfirmEmail, AuthOptions.ResendCooldown))
        {
            await SendConfirmationAsync(user);
        }

        // The same reply whether or not the address has an account.
        return Ok(new AuthMessage { Message = "If that account still needs confirming, a new link is on its way to its email address." });
    }

    [HttpPost("forgot-password")]
    [EnableRateLimiting(AuthRateLimits.SendsEmail)]
    public async Task<ActionResult<AuthMessage>> ForgotPassword([FromBody] EmailRequest request)
    {
        var user = await FindByEmailAsync(request.Email);
        if (user is not null
            && !await AccountTokens.RecentlyIssuedAsync(_db, user.Id, AccountTokenPurpose.ResetPassword, AuthOptions.ResendCooldown))
        {
            var token = await AccountTokens.IssueAsync(_db, user.Id, AccountTokenPurpose.ResetPassword, AuthOptions.ResetPasswordLifetime);
            await TrySendAsync(AccountEmails.ResetPassword(user.Email, user.Username, _options.Link("reset-password", token)));
        }

        return Ok(new AuthMessage { Message = CheckInboxForReset });
    }

    // Sets a new password from an emailed link, signs out everywhere else, and signs in here.
    [HttpPost("reset-password")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<ActionResult<AuthResponse>> ResetPassword([FromBody] ResetPasswordRequest request)
    {
        var problem = Passwords.Problem(request.NewPassword);
        if (problem is not null)
        {
            return BadRequest(problem);
        }

        var user = await AccountTokens.ConsumeAsync(_db, request.Token, AccountTokenPurpose.ResetPassword);
        if (user is null)
        {
            return BadRequest("This reset link is invalid, already used, or expired. Ask for a new one from the sign-in screen.");
        }

        user.PasswordHash = Passwords.Hash(request.NewPassword);
        // The link arrived by email, which proves the address.
        user.EmailConfirmed = true;
        await AccountTokens.RemoveAllAsync(_db, user.Id, AccountTokenPurpose.ConfirmEmail);
        _db.Sessions.RemoveRange(await _db.Sessions.Where(s => s.UserId == user.Id).ToListAsync());
        await _db.SaveChangesAsync();

        await TrySendAsync(AccountEmails.PasswordChanged(user.Email, user.Username));
        return Ok(await SignInAsync(user));
    }

    // Changes (or, for a Google-only account, sets) the password. Other devices are signed out;
    // this one stays signed in.
    [Authorize]
    [HttpPost("change-password")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<ActionResult<AuthMessage>> ChangePassword([FromBody] ChangePasswordRequest request)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == User.UserId());
        if (user is null)
        {
            return NotFound("Account not found.");
        }

        if (user.PasswordHash is not null && !Passwords.Verify(request.CurrentPassword ?? string.Empty, user.PasswordHash))
        {
            return BadRequest("Your current password is incorrect.");
        }

        var problem = Passwords.Problem(request.NewPassword);
        if (problem is not null)
        {
            return BadRequest(problem);
        }

        var hadPassword = user.PasswordHash is not null;
        user.PasswordHash = Passwords.Hash(request.NewPassword);
        var currentHash = SessionTokens.Hash(SessionTokens.FromHeader(Request.Headers.Authorization.ToString()) ?? string.Empty);
        var others = await _db.Sessions.Where(s => s.UserId == user.Id).ToListAsync();
        _db.Sessions.RemoveRange(others.Where(s => !s.TokenHash.AsSpan().SequenceEqual(currentHash)));
        await _db.SaveChangesAsync();

        await TrySendAsync(AccountEmails.PasswordChanged(user.Email, user.Username));
        return Ok(new AuthMessage
        {
            Message = hadPassword
                ? "Password changed. Other devices have been signed out."
                : "Password set. You can now sign in with your email and password as well as Google."
        });
    }

    // Deletes the account for good. Its sessions, emailed links and maps (with their content, shares
    // and gallery entries) go with it, by cascade in the database.
    [Authorize]
    [HttpPost("delete-account")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<IActionResult> DeleteAccount([FromBody] DeleteAccountRequest request)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == User.UserId());
        if (user is null)
        {
            return NotFound("Account not found.");
        }

        if (!string.Equals(user.Username, (request.ConfirmUsername ?? string.Empty).Trim(), StringComparison.Ordinal))
        {
            return BadRequest("Type your username exactly to delete your account.");
        }

        if (user.PasswordHash is not null && !Passwords.Verify(request.Password ?? string.Empty, user.PasswordHash))
        {
            return BadRequest("Your password is incorrect.");
        }

        await using (var transaction = await _db.Database.BeginTransactionAsync())
        {
            // The user's likes and invitations on other people's maps; the rest goes with the user.
            await LikeService.RemoveAllAsync(_db, user.Id);
            await _db.MapPlayers.Where(p => p.UserId == user.Id).ExecuteDeleteAsync();
            _db.Users.Remove(user);
            await _db.SaveChangesAsync();
            await transaction.CommitAsync();
        }

        await TrySendAsync(AccountEmails.AccountDeleted(user.Email, user.Username));
        return NoContent();
    }

    // Signs in (or signs up) with a Google ID token. An existing account with the same address is
    // linked to the Google account, since Google has verified the address.
    //
    // A new account needs a username, and the Google profile name is never used for it (it's
    // usually the person's real name, and usernames are public). So the first call creates nothing
    // and answers NeedsUsername; the client asks for one and sends the same credential again with
    // it. Google's ID tokens stay valid for about an hour, which covers that.
    [HttpPost("google")]
    [EnableRateLimiting(AuthRateLimits.Default)]
    public async Task<ActionResult<GoogleSignInResult>> Google([FromBody] GoogleSignInRequest request)
    {
        if (!_google.IsConfigured)
        {
            return NotFound("Google sign-in isn't set up on this server.");
        }

        var identity = await _google.ValidateAsync(request.Credential);
        if (identity is null)
        {
            return BadRequest("Google sign-in failed. Please try again.");
        }

        if (!identity.EmailVerified)
        {
            return BadRequest("Your Google account's email address isn't verified with Google, so it can't be used here.");
        }

        var user = await _db.Users.FirstOrDefaultAsync(u => u.GoogleSubject == identity.Subject);
        if (user is null)
        {
            var emailNormalized = NormalizeEmail(identity.Email);
            user = await _db.Users.FirstOrDefaultAsync(u => u.EmailNormalized == emailNormalized);
            if (user is not null)
            {
                if (!user.EmailConfirmed)
                {
                    // Whoever registered this address never proved they own it, so their password
                    // goes; the Google account holder does own it.
                    user.PasswordHash = null;
                    user.EmailConfirmed = true;
                    await AccountTokens.RemoveAllAsync(_db, user.Id, AccountTokenPurpose.ConfirmEmail);
                }
                user.GoogleSubject = identity.Subject;
            }
            else
            {
                var username = (request.Username ?? string.Empty).Trim();
                if (username.Length == 0)
                {
                    return Ok(new GoogleSignInResult { NeedsUsername = true, Email = identity.Email });
                }

                var problem = UsernameProblem(username);
                if (problem is not null)
                {
                    return BadRequest(problem);
                }

                var usernameNormalized = username.ToUpperInvariant();
                if (await _db.Users.AnyAsync(u => u.UsernameNormalized == usernameNormalized))
                {
                    return Conflict("That username is taken. Try another.");
                }

                user = new UserRow
                {
                    Username = username,
                    UsernameNormalized = usernameNormalized,
                    Email = identity.Email,
                    EmailNormalized = emailNormalized,
                    EmailConfirmed = true,
                    GoogleSubject = identity.Subject,
                    CreatedUtc = DateTime.UtcNow
                };
                _db.Users.Add(user);
            }

            try
            {
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                return Conflict("That username or account was just taken by another request. Please try again.");
            }
        }

        return Ok(new GoogleSignInResult { Email = user.Email, Session = await SignInAsync(user) });
    }

    [Authorize]
    [HttpGet("account")]
    public async Task<ActionResult<AccountInfo>> Account()
    {
        var userId = User.UserId();
        var info = await _db.Users.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new AccountInfo
            {
                Username = u.Username,
                Email = u.Email,
                EmailConfirmed = u.EmailConfirmed,
                HasPassword = u.PasswordHash != null,
                HasGoogle = u.GoogleSubject != null,
                CreatedUtc = u.CreatedUtc
            })
            .FirstOrDefaultAsync();
        return info is null ? NotFound("Account not found.") : Ok(info);
    }

    // Validates the bearer token and returns who it belongs to.
    [Authorize]
    [HttpGet("session")]
    public ActionResult<AuthResponse> Session()
    {
        var token = SessionTokens.FromHeader(Request.Headers.Authorization.ToString()) ?? string.Empty;
        return Ok(new AuthResponse
        {
            UserId = User.UserId(),
            Username = User.Identity?.Name ?? string.Empty,
            Email = User.FindFirstValue(ClaimTypes.Email) ?? string.Empty,
            SessionToken = token
        });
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

    private async Task<AuthResponse> SignInAsync(UserRow user)
    {
        var token = await SessionTokens.CreateSessionAsync(_db, user.Id);
        return new AuthResponse { UserId = user.Id, Username = user.Username, Email = user.Email, SessionToken = token };
    }

    private async Task SendConfirmationAsync(UserRow user)
    {
        var token = await AccountTokens.IssueAsync(_db, user.Id, AccountTokenPurpose.ConfirmEmail, AuthOptions.ConfirmEmailLifetime);
        await TrySendAsync(AccountEmails.ConfirmEmail(user.Email, user.Username, _options.Link("confirm-email", token)));
    }

    // A mail outage shouldn't turn into an error page; the user can ask for the email again.
    private async Task TrySendAsync(EmailMessage message)
    {
        try
        {
            await _email.SendAsync(message, HttpContext?.RequestAborted ?? default);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "Failed to send \"{Subject}\" email.", message.Subject);
        }
    }

    private Task<UserRow?> FindByEmailAsync(string? email)
    {
        var normalized = NormalizeEmail(email ?? string.Empty);
        return string.IsNullOrEmpty(normalized)
            ? Task.FromResult<UserRow?>(null)
            : _db.Users.FirstOrDefaultAsync(u => u.EmailNormalized == normalized);
    }

    // An email address (contains @; usernames can't) or a username.
    private Task<UserRow?> FindByLoginAsync(string? login)
    {
        login = (login ?? string.Empty).Trim();
        if (login.Contains('@'))
        {
            return FindByEmailAsync(login);
        }

        var normalized = login.ToUpperInvariant();
        return string.IsNullOrEmpty(normalized)
            ? Task.FromResult<UserRow?>(null)
            : _db.Users.FirstOrDefaultAsync(u => u.UsernameNormalized == normalized);
    }

    internal static string NormalizeEmail(string email) => email.Trim().ToUpperInvariant();

    internal static string? EmailProblem(string email)
    {
        if (string.IsNullOrWhiteSpace(email))
        {
            return "Enter your email address.";
        }

        if (email.Length > AuthRules.EmailMaxLength
            || !MailAddress.TryCreate(email, out var parsed)
            || parsed.Address != email
            || !parsed.Host.Contains('.'))
        {
            return "That doesn't look like an email address.";
        }

        return null;
    }

    internal static string? UsernameProblem(string username)
    {
        if (username.Length < 2)
        {
            return "Username must be at least 2 characters.";
        }

        if (username.Length > AuthRules.UsernameMaxLength)
        {
            return $"Username can be at most {AuthRules.UsernameMaxLength} characters.";
        }

        if (username.Contains('@'))
        {
            return "Username can't contain @.";
        }

        return null;
    }
}
