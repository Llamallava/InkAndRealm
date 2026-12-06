using Google.Apis.Auth;
using Microsoft.Extensions.Options;

namespace InkAndRealm.Server.Auth;

public sealed record GoogleIdentity(string Subject, string Email, bool EmailVerified, string? Name);

// Checks an ID token from Google Identity Services: signature (Google's published keys), issuer,
// expiry, and that it was minted for our client ID.
public interface IGoogleTokenValidator
{
    bool IsConfigured { get; }
    Task<GoogleIdentity?> ValidateAsync(string idToken);
}

public sealed class GoogleTokenValidator : IGoogleTokenValidator
{
    private readonly IOptions<AuthOptions> _options;
    private readonly ILogger<GoogleTokenValidator> _logger;

    public GoogleTokenValidator(IOptions<AuthOptions> options, ILogger<GoogleTokenValidator> logger)
    {
        _options = options;
        _logger = logger;
    }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(_options.Value.GoogleClientId);

    public async Task<GoogleIdentity?> ValidateAsync(string idToken)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(idToken))
        {
            return null;
        }

        try
        {
            var payload = await GoogleJsonWebSignature.ValidateAsync(idToken, new GoogleJsonWebSignature.ValidationSettings
            {
                Audience = new[] { _options.Value.GoogleClientId! }
            });
            if (string.IsNullOrEmpty(payload.Subject) || string.IsNullOrEmpty(payload.Email))
            {
                return null;
            }

            return new GoogleIdentity(payload.Subject, payload.Email, payload.EmailVerified, payload.Name);
        }
        catch (InvalidJwtException ex)
        {
            _logger.LogInformation("Rejected a Google ID token: {Reason}", ex.Message);
            return null;
        }
    }
}
