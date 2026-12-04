using System.Net;
using System.Net.Http.Headers;

namespace InkAndRealm.Client.State;

// The session token of the signed-in user, kept apart from UserState so the HTTP handler can read
// it without a dependency cycle (UserState needs HttpClient, HttpClient needs the token).
public sealed class AuthTokenStore
{
    public string? Token { get; set; }

    // Raised when the server rejects the token (expired or revoked session).
    public event Action? Rejected;

    internal void RaiseRejected() => Rejected?.Invoke();
}

// Adds "Authorization: Bearer <token>" to every API request.
public sealed class AuthHeaderHandler : DelegatingHandler
{
    private readonly AuthTokenStore _store;

    public AuthHeaderHandler(AuthTokenStore store)
    {
        _store = store;
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var token = _store.Token;
        if (!string.IsNullOrEmpty(token) && request.Headers.Authorization is null)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        var response = await base.SendAsync(request, cancellationToken);
        if (response.StatusCode == HttpStatusCode.Unauthorized && !string.IsNullOrEmpty(token) && token == _store.Token)
        {
            _store.RaiseRejected();
        }
        return response;
    }
}
