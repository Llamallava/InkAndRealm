using System.Security.Claims;
using System.Text.RegularExpressions;
using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Controllers;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Email;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace InkAndRealm.Tests.Server;

public sealed partial class AuthControllerTests : IDisposable
{
    private const string Password = "correct horse";
    private readonly TestDatabase _data = new();
    private readonly AppDbContext _db;
    private readonly FakeEmail _email = new();
    private readonly FakeGoogle _google = new();

    public AuthControllerTests()
    {
        _db = _data.Context;
    }

    public void Dispose() => _data.Dispose();

    // ── Sign-up and confirmation ────────────────────────────────────────────────

    [Fact]
    public async Task RegisterEmailsALinkAndSignInWaitsForIt()
    {
        var registered = await Controller().Register(new RegisterRequest { Email = "Ada@Example.com", Username = "Ada", Password = Password });
        Assert.IsType<OkObjectResult>(registered.Result);
        var mail = Assert.Single(_email.Sent);
        Assert.Equal("Ada@Example.com", mail.To);
        Assert.Contains("https://client.test/confirm-email?token=", mail.Text);

        var early = await Controller().Login(new LoginRequest { Login = "ada@example.com", Password = Password });
        Assert.Equal(StatusCodes.Status403Forbidden, Assert.IsType<ObjectResult>(early.Result).StatusCode);

        var confirmed = Value(await Controller().ConfirmEmail(new ConfirmEmailRequest { Token = TokenIn(mail) }));
        Assert.Equal("Ada", confirmed.Username);
        Assert.Equal("Ada@Example.com", confirmed.Email);
        Assert.NotEmpty(confirmed.SessionToken);

        Value(await Controller().Login(new LoginRequest { Login = "ADA@example.com", Password = Password }));
        Value(await Controller().Login(new LoginRequest { Login = "ada", Password = Password }));
    }

    [Fact]
    public async Task ConfirmationLinksWorkOnce()
    {
        await Register("ada@example.com", "Ada");
        var token = TokenIn(_email.Sent[^1]);
        Value(await Controller().ConfirmEmail(new ConfirmEmailRequest { Token = token }));
        Assert.IsType<BadRequestObjectResult>((await Controller().ConfirmEmail(new ConfirmEmailRequest { Token = token })).Result);
    }

    [Fact]
    public async Task ExpiredLinksAreRefused()
    {
        await Register("ada@example.com", "Ada");
        var token = TokenIn(_email.Sent[^1]);
        foreach (var row in _db.AccountTokens) row.ExpiresUtc = DateTime.UtcNow.AddMinutes(-1);
        await _db.SaveChangesAsync();

        Assert.IsType<BadRequestObjectResult>((await Controller().ConfirmEmail(new ConfirmEmailRequest { Token = token })).Result);
        Assert.False((await _db.Users.SingleAsync()).EmailConfirmed);
    }

    [Fact]
    public async Task AConfirmedEmailCannotRegisterAgain()
    {
        await RegisterConfirmed("ada@example.com", "Ada");
        var again = await Controller().Register(new RegisterRequest { Email = "ADA@example.com", Username = "Other", Password = Password });
        Assert.IsType<ConflictObjectResult>(again.Result);
    }

    [Fact]
    public async Task AnUnconfirmedRegistrationIsReplacedByANewOne()
    {
        // Someone parks an account on Ada's address; Ada can still sign up.
        await Register("ada@example.com", "Squatter");
        var again = await Controller().Register(new RegisterRequest { Email = "ada@example.com", Username = "Ada", Password = "another password" });
        Assert.IsType<OkObjectResult>(again.Result);
        Assert.Equal("Ada", (await _db.Users.SingleAsync()).Username);
    }

    [Fact]
    public async Task UsernamesStayUnique()
    {
        await RegisterConfirmed("ada@example.com", "Ada");
        var clash = await Controller().Register(new RegisterRequest { Email = "other@example.com", Username = "ADA", Password = Password });
        Assert.IsType<ConflictObjectResult>(clash.Result);
    }

    [Theory]
    [InlineData("not-an-email", "Ada", Password)]
    [InlineData("ada@localhost", "Ada", Password)]
    [InlineData("ada@example.com", "A", Password)]
    [InlineData("ada@example.com", "a@b", Password)]
    [InlineData("ada@example.com", "Ada", "short")]
    public async Task RegistrationValidatesInput(string email, string username, string password)
    {
        var result = await Controller().Register(new RegisterRequest { Email = email, Username = username, Password = password });
        Assert.IsType<BadRequestObjectResult>(result.Result);
        Assert.Empty(_email.Sent);
    }

    [Fact]
    public async Task ResendOnlyMailsUnconfirmedAccountsAndRepliesTheSameEitherWay()
    {
        await Register("ada@example.com", "Ada");
        await RegisterConfirmed("bob@example.com", "Bob");
        _email.Sent.Clear();
        foreach (var row in _db.AccountTokens) row.CreatedUtc = DateTime.UtcNow.AddMinutes(-5); // past the cooldown
        await _db.SaveChangesAsync();

        var unknown = Value(await Controller().ResendConfirmation(new ResendConfirmationRequest { Login = "nobody@example.com" }));
        var confirmed = Value(await Controller().ResendConfirmation(new ResendConfirmationRequest { Login = "bob" }));
        var pending = Value(await Controller().ResendConfirmation(new ResendConfirmationRequest { Login = "Ada" }));

        Assert.Equal(unknown.Message, confirmed.Message);
        Assert.Equal(unknown.Message, pending.Message);
        Assert.Equal("ada@example.com", Assert.Single(_email.Sent).To);

        // Only the newest link works.
        Assert.Single(_db.AccountTokens.Where(t => t.Purpose == AccountTokenPurpose.ConfirmEmail));
    }

    [Fact]
    public async Task ResendIsThrottled()
    {
        await Register("ada@example.com", "Ada");
        await Controller().ResendConfirmation(new ResendConfirmationRequest { Login = "ada@example.com" });
        Assert.Single(_email.Sent);
    }

    // ── Sign-in ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task WrongPasswordsAndUnknownAccountsGetTheSameAnswer()
    {
        await RegisterConfirmed("ada@example.com", "Ada");
        var wrong = Assert.IsType<UnauthorizedObjectResult>((await Controller().Login(new LoginRequest { Login = "ada", Password = "nope nope" })).Result);
        var unknown = Assert.IsType<UnauthorizedObjectResult>((await Controller().Login(new LoginRequest { Login = "zed@example.com", Password = Password })).Result);
        Assert.Equal(wrong.Value, unknown.Value);
    }

    // ── Password reset ──────────────────────────────────────────────────────────

    [Fact]
    public async Task ResetSetsANewPasswordAndEndsOtherSessions()
    {
        var first = await RegisterConfirmed("ada@example.com", "Ada");
        _email.Sent.Clear();

        var reply = Value(await Controller().ForgotPassword(new EmailRequest { Email = "ADA@example.com" }));
        var mail = Assert.Single(_email.Sent);
        Assert.Contains("https://client.test/reset-password?token=", mail.Text);
        var token = TokenIn(mail);

        var weak = await Controller().ResetPassword(new ResetPasswordRequest { Token = token, NewPassword = "short" });
        Assert.IsType<BadRequestObjectResult>(weak.Result);

        var reset = Value(await Controller().ResetPassword(new ResetPasswordRequest { Token = token, NewPassword = "brand new password" }));
        Assert.NotEqual(first.SessionToken, reset.SessionToken);
        Assert.False(await _db.Sessions.AnyAsync(s => s.TokenHash == SessionTokens.Hash(first.SessionToken)));
        Assert.Contains(_email.Sent, m => m.Subject.Contains("changed"));

        Assert.IsType<UnauthorizedObjectResult>((await Controller().Login(new LoginRequest { Login = "ada", Password = Password })).Result);
        Value(await Controller().Login(new LoginRequest { Login = "ada", Password = "brand new password" }));

        var reused = await Controller().ResetPassword(new ResetPasswordRequest { Token = token, NewPassword = "another password" });
        Assert.IsType<BadRequestObjectResult>(reused.Result);
        Assert.NotEmpty(reply.Message);
    }

    [Fact]
    public async Task ForgotPasswordRevealsNothingAboutUnknownEmails()
    {
        await RegisterConfirmed("ada@example.com", "Ada");
        _email.Sent.Clear();
        var known = Value(await Controller().ForgotPassword(new EmailRequest { Email = "ada@example.com" }));
        var unknown = Value(await Controller().ForgotPassword(new EmailRequest { Email = "zed@example.com" }));
        Assert.Equal(known.Message, unknown.Message);
        Assert.Single(_email.Sent);
    }

    [Fact]
    public async Task AResetLinkAlsoConfirmsTheEmail()
    {
        await Register("ada@example.com", "Ada");
        await Controller().ForgotPassword(new EmailRequest { Email = "ada@example.com" });
        var resetMail = _email.Sent.Single(m => m.Text.Contains("reset-password"));
        Value(await Controller().ResetPassword(new ResetPasswordRequest { Token = TokenIn(resetMail), NewPassword = "brand new password" }));
        Assert.True((await _db.Users.SingleAsync()).EmailConfirmed);
    }

    // ── Change password ─────────────────────────────────────────────────────────

    [Fact]
    public async Task ChangePasswordNeedsTheCurrentOneAndKeepsThisSession()
    {
        var here = await RegisterConfirmed("ada@example.com", "Ada");
        var elsewhere = Value(await Controller().Login(new LoginRequest { Login = "ada", Password = Password }));

        var wrong = await Controller(here).ChangePassword(new ChangePasswordRequest { CurrentPassword = "nope nope", NewPassword = "brand new password" });
        // 400, not 401: the client treats a 401 as "signed out".
        Assert.IsType<BadRequestObjectResult>(wrong.Result);

        Value(await Controller(here).ChangePassword(new ChangePasswordRequest { CurrentPassword = Password, NewPassword = "brand new password" }));
        Assert.True(await _db.Sessions.AnyAsync(s => s.TokenHash == SessionTokens.Hash(here.SessionToken)));
        Assert.False(await _db.Sessions.AnyAsync(s => s.TokenHash == SessionTokens.Hash(elsewhere.SessionToken)));
        Value(await Controller().Login(new LoginRequest { Login = "ada", Password = "brand new password" }));
    }

    // ── Google ──────────────────────────────────────────────────────────────────

    [Fact]
    public async Task GoogleSignUpAsksForAUsernameBeforeCreatingAnything()
    {
        _google.Identity = new GoogleIdentity("g-123", "ada@gmail.com", true, "Ada Lovelace");
        var first = Value(await Controller().Google(new GoogleSignInRequest { Credential = "jwt" }));
        Assert.True(first.NeedsUsername);
        Assert.Null(first.Session);
        Assert.Equal("ada@gmail.com", first.Email);
        Assert.Empty(_db.Users);

        var signedIn = Value(await Controller().Google(new GoogleSignInRequest { Credential = "jwt", Username = "  Inkwell " })).Session!;
        Assert.Equal("Inkwell", signedIn.Username);

        var user = await _db.Users.SingleAsync();
        Assert.True(user.EmailConfirmed);
        Assert.Null(user.PasswordHash);
        Assert.Equal("g-123", user.GoogleSubject);

        // Second time: same account, no question asked, and a username sent along is ignored.
        var again = Value(await Controller().Google(new GoogleSignInRequest { Credential = "jwt", Username = "Other" }));
        Assert.False(again.NeedsUsername);
        Assert.Equal(signedIn.UserId, again.Session!.UserId);
        Assert.Equal("Inkwell", again.Session.Username);

        // No password yet, so none is asked for when setting one.
        Value(await Controller(again.Session).ChangePassword(new ChangePasswordRequest { NewPassword = "brand new password" }));
        Value(await Controller().Login(new LoginRequest { Login = "ada@gmail.com", Password = "brand new password" }));
    }

    [Fact]
    public async Task GoogleSignUpUsernamesAreCheckedLikeAnyOther()
    {
        await RegisterConfirmed("ada@example.com", "Inkwell");
        _google.Identity = new GoogleIdentity("g-123", "ada@gmail.com", true, "Ada Lovelace");

        Assert.IsType<ConflictObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "jwt", Username = "INKWELL" })).Result);
        Assert.IsType<BadRequestObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "jwt", Username = "a@b" })).Result);
        Assert.IsType<BadRequestObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "jwt", Username = "x" })).Result);
        Assert.Single(_db.Users);
    }

    [Fact]
    public async Task GoogleLinksToAConfirmedAccountWithTheSameEmail()
    {
        var existing = await RegisterConfirmed("ada@gmail.com", "Ada");
        _google.Identity = new GoogleIdentity("g-123", "Ada@Gmail.com", true, "Someone Else");
        var signedIn = Value(await Controller().Google(new GoogleSignInRequest { Credential = "jwt" })).Session!;

        // Linked, not created: the existing username stays and no username is asked for.
        Assert.Equal(existing.UserId, signedIn.UserId);
        Assert.Equal("Ada", signedIn.Username);
        Value(await Controller().Login(new LoginRequest { Login = "ada", Password = Password }));
    }

    [Fact]
    public async Task GoogleTakesOverAnUnconfirmedAccountAndDropsItsPassword()
    {
        await Register("ada@gmail.com", "Squatter");
        _google.Identity = new GoogleIdentity("g-123", "ada@gmail.com", true, "Ada");
        Assert.NotNull(Value(await Controller().Google(new GoogleSignInRequest { Credential = "jwt" })).Session);

        var user = await _db.Users.SingleAsync();
        Assert.True(user.EmailConfirmed);
        Assert.Null(user.PasswordHash);
        Assert.IsType<UnauthorizedObjectResult>((await Controller().Login(new LoginRequest { Login = "Squatter", Password = Password })).Result);
    }

    [Fact]
    public async Task GoogleRefusesBadTokensAndUnverifiedEmails()
    {
        _google.Identity = null;
        Assert.IsType<BadRequestObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "bad" })).Result);

        _google.Identity = new GoogleIdentity("g-123", "ada@gmail.com", false, "Ada");
        Assert.IsType<BadRequestObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "jwt" })).Result);
        Assert.Empty(_db.Users);
    }

    [Fact]
    public async Task GoogleIsHiddenUntilConfigured()
    {
        _google.Configured = false;
        Assert.Null(Value(Controller().Providers()).GoogleClientId);
        Assert.IsType<NotFoundObjectResult>((await Controller().Google(new GoogleSignInRequest { Credential = "jwt" })).Result);

        _google.Configured = true;
        Assert.Equal("client-id.apps.googleusercontent.com", Value(Controller().Providers()).GoogleClientId);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────────

    // ── Deleting the account ────────────────────────────────────────────────────

    [Fact]
    public async Task DeletingAnAccountNeedsItsUsernameAndPassword()
    {
        var ada = await RegisterConfirmed("ada@example.com", "Ada");

        foreach (var request in new[]
        {
            new DeleteAccountRequest { ConfirmUsername = "", Password = Password },
            new DeleteAccountRequest { ConfirmUsername = "Bob", Password = Password },
            new DeleteAccountRequest { ConfirmUsername = "Ada" },
            new DeleteAccountRequest { ConfirmUsername = "Ada", Password = "not the password" }
        })
        {
            Assert.IsType<BadRequestObjectResult>(await Controller(ada).DeleteAccount(request));
        }

        Assert.Equal(1, await _db.Users.CountAsync());
    }

    [Fact]
    public async Task DeletingAnAccountRemovesOnlyThatAccount()
    {
        var ada = await RegisterConfirmed("ada@example.com", "Ada");
        await RegisterConfirmed("bob@example.com", "Bob");

        Assert.IsType<NoContentResult>(await Controller(ada).DeleteAccount(new DeleteAccountRequest { ConfirmUsername = "Ada", Password = Password }));

        Assert.Equal("Bob", (await _db.Users.SingleAsync()).Username);
        Assert.Equal("ada@example.com", _email.Sent[^1].To);
        Assert.Contains("deleted", _email.Sent[^1].Subject);
        // The address and username are free again.
        await RegisterConfirmed("ada@example.com", "Ada");
    }

    [Fact]
    public async Task DeletingAnAccountTakesItsLikesAndInvitationsWithIt()
    {
        var ada = await RegisterConfirmed("ada@example.com", "Ada");
        var adaRow = await _db.Users.SingleAsync(u => u.Id == ada.UserId);
        var carol = _data.AddUser("Carol");
        var theirs = _data.AddMap(carol, published: true);
        var own = _data.AddMap(adaRow, published: true);
        var likes = new LikeService(_db);
        await likes.SetAsync(ada.UserId, theirs.Id, like: true);
        await likes.SetAsync(carol.Id, theirs.Id, like: true);
        await likes.SetAsync(carol.Id, own.Id, like: true);
        var players = new PlayerService(_db);
        await players.InviteAsync(carol.Id, theirs.Id, "Ada");
        await players.InviteAsync(ada.UserId, own.Id, "Carol");
        _db.ChangeTracker.Clear(); // a request starts with nothing loaded

        Assert.IsType<NoContentResult>(await Controller(ada).DeleteAccount(new DeleteAccountRequest { ConfirmUsername = "Ada", Password = Password }));

        await using var db = _data.NewContext();
        var left = await db.Maps.SingleAsync();
        Assert.Equal((theirs.Id, 1), (left.Id, left.LikeCount));
        Assert.Equal(carol.Id, (await db.MapLikes.SingleAsync()).UserId);
        Assert.Empty(await db.MapPlayers.ToListAsync());
    }

    [Fact]
    public async Task AGoogleOnlyAccountIsDeletedWithoutAPassword()
    {
        _google.Identity = new GoogleIdentity("google-1", "ada@gmail.com", true, null);
        var ada = Value(await Controller().Google(new GoogleSignInRequest { Credential = "token", Username = "Ada" })).Session!;

        Assert.IsType<NoContentResult>(await Controller(ada).DeleteAccount(new DeleteAccountRequest { ConfirmUsername = "Ada" }));
        Assert.Empty(await _db.Users.ToListAsync());
    }

    private AuthController Controller(AuthResponse? signedInAs = null)
    {
        var context = new DefaultHttpContext();
        if (signedInAs is not null)
        {
            context.Request.Headers.Authorization = $"Bearer {signedInAs.SessionToken}";
            context.User = new ClaimsPrincipal(new ClaimsIdentity(new[]
            {
                new Claim(ClaimTypes.NameIdentifier, signedInAs.UserId.ToString()),
                new Claim(ClaimTypes.Name, signedInAs.Username)
            }, BearerSessionHandler.SchemeName));
        }

        var options = Options.Create(new AuthOptions { ClientBaseUrl = "https://client.test/", GoogleClientId = "client-id.apps.googleusercontent.com" });
        return new AuthController(_db, _email, _google, options, NullLogger<AuthController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = context }
        };
    }

    private async Task Register(string email, string username) =>
        Assert.IsType<OkObjectResult>((await Controller().Register(new RegisterRequest { Email = email, Username = username, Password = Password })).Result);

    private async Task<AuthResponse> RegisterConfirmed(string email, string username)
    {
        await Register(email, username);
        return Value(await Controller().ConfirmEmail(new ConfirmEmailRequest { Token = TokenIn(_email.Sent[^1]) }));
    }

    private static T Value<T>(ActionResult<T> result) =>
        Assert.IsType<T>(Assert.IsType<OkObjectResult>(result.Result).Value);

    private static string TokenIn(EmailMessage mail) =>
        Uri.UnescapeDataString(TokenPattern().Match(mail.Text).Groups[1].Value);

    [GeneratedRegex(@"\?token=([^\s]+)")]
    private static partial Regex TokenPattern();

    private sealed class FakeEmail : IEmailSender
    {
        public List<EmailMessage> Sent { get; } = new();

        public Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeGoogle : IGoogleTokenValidator
    {
        public bool Configured { get; set; } = true;
        public GoogleIdentity? Identity { get; set; }
        public bool IsConfigured => Configured;
        public Task<GoogleIdentity?> ValidateAsync(string idToken) => Task.FromResult(Identity);
    }
}
