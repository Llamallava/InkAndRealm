using System.Net;

namespace InkAndRealm.Client.State;

public static class ApiErrors
{
    // The server's account endpoints reply to failures with a plain sentence meant for the user.
    // Anything else (an empty body, a JSON problem report) becomes the fallback.
    public static async Task<string> MessageAsync(HttpResponseMessage response, string fallback)
    {
        if (response.StatusCode == HttpStatusCode.TooManyRequests)
        {
            return "Too many attempts. Please wait a few minutes and try again.";
        }

        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (mediaType is not null && !mediaType.StartsWith("text/plain", StringComparison.OrdinalIgnoreCase))
        {
            return fallback;
        }

        var text = (await response.Content.ReadAsStringAsync()).Trim();
        return string.IsNullOrWhiteSpace(text) || text.Length > 300 ? fallback : text;
    }

    public const string Unreachable = "Couldn't reach the server. Please try again.";
}
