using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Components.WebAssembly.Http;
using InkAndRealm.Shared.Api;

namespace InkAndRealm.Client.Services;

public sealed class ApiException : Exception
{
    public ApiException(HttpStatusCode status, string message) : base(message)
    {
        Status = status;
    }

    public HttpStatusCode Status { get; }
}

// Typed calls to the server (InkAndRealm.Server/Controllers). Authentication is added by
// AuthHeaderHandler. JSON uses MapJson.Options on both sides.
public sealed class MapsApi
{
    private readonly HttpClient _http;

    public MapsApi(HttpClient http)
    {
        _http = http;
    }

    public Uri? BaseAddress => _http.BaseAddress;

    private static async Task<T> Read<T>(HttpResponseMessage response)
    {
        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                var text = await SafeText(response);
                throw new ApiException(response.StatusCode, string.IsNullOrWhiteSpace(text) ? response.ReasonPhrase ?? "Request failed." : text);
            }
            return (await response.Content.ReadFromJsonAsync<T>(MapJson.Options))!;
        }
    }

    private static async Task Ensure(HttpResponseMessage response)
    {
        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                var text = await SafeText(response);
                throw new ApiException(response.StatusCode, string.IsNullOrWhiteSpace(text) ? response.ReasonPhrase ?? "Request failed." : text);
            }
        }
    }

    private static async Task<string> SafeText(HttpResponseMessage response)
    {
        try
        {
            var text = await response.Content.ReadAsStringAsync();
            return text.Length > 400 ? text[..400] : text.Trim('"');
        }
        catch
        {
            return string.Empty;
        }
    }

    // ---- My maps ----

    public async Task<List<MapSummary>> ListAsync() => await Read<List<MapSummary>>(await _http.GetAsync("api/maps"));

    public async Task<MapSummary> CreateAsync(CreateMapRequest request) =>
        await Read<MapSummary>(await _http.PostAsJsonAsync("api/maps", request, MapJson.Options));

    // The map as raw JSON bytes: C# deserializes them and TypeScript parses the same bytes.
    public Task<byte[]> GetSnapshotBytesAsync(Guid id, CancellationToken cancel = default) => GetBytesAsync($"api/maps/{id}", cancel);

    // Snapshots are megabytes on big maps. With browser response streaming (the default) the body
    // reaches .NET in many small chunks, which took ~7 s for 12 MB; buffered, the browser reads it
    // whole and hands it over once.
    private async Task<byte[]> GetBytesAsync(string url, CancellationToken cancel)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.SetBrowserResponseStreamingEnabled(false);
        using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseContentRead, cancel);
        if (!response.IsSuccessStatusCode)
        {
            throw new ApiException(response.StatusCode, await SafeText(response));
        }
        return await response.Content.ReadAsByteArrayAsync(cancel);
    }

    public async Task RenameAsync(Guid id, string name) =>
        await Ensure(await _http.PostAsJsonAsync($"api/maps/{id}/rename", new RenameMapRequest { Name = name }, MapJson.Options));

    public async Task DeleteAsync(Guid id, string confirmName) =>
        await Ensure(await _http.PostAsJsonAsync($"api/maps/{id}/delete", new DeleteMapRequest { ConfirmName = confirmName }, MapJson.Options));

    // ---- Saving ----

    public sealed record SaveResult(HttpStatusCode Status, long Revision, IReadOnlyList<string> Errors)
    {
        public bool Ok => Status == HttpStatusCode.OK;
    }

    public async Task<SaveResult> SaveChangesAsync(Guid id, MapChangesRequest request, CancellationToken cancel = default)
    {
        using var message = new HttpRequestMessage(HttpMethod.Patch, $"api/maps/{id}/changes")
        {
            Content = JsonContent.Create(request, options: MapJson.Options)
        };
        using var response = await _http.SendAsync(message, cancel);
        if (response.IsSuccessStatusCode)
        {
            var ok = await response.Content.ReadFromJsonAsync<MapChangesResponse>(MapJson.Options, cancel);
            return new SaveResult(HttpStatusCode.OK, ok?.Revision ?? request.BaseRevision, Array.Empty<string>());
        }

        if (response.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.BadRequest)
        {
            try
            {
                var problem = await response.Content.ReadFromJsonAsync<MapChangesProblem>(MapJson.Options, cancel);
                return new SaveResult(response.StatusCode, problem?.Revision ?? 0, problem?.Errors ?? new List<string>());
            }
            catch (System.Text.Json.JsonException)
            {
                return new SaveResult(response.StatusCode, 0, new[] { await SafeText(response) });
            }
        }

        return new SaveResult(response.StatusCode, 0, new[] { await SafeText(response) });
    }

    // ---- Sharing and publishing ----

    public async Task<ShareStatus> ShareStatusAsync(Guid id) => await Read<ShareStatus>(await _http.GetAsync($"api/maps/{id}/share"));
    public async Task<ShareStatus> OpenShareAsync(Guid id) => await Read<ShareStatus>(await _http.PostAsync($"api/maps/{id}/share/open", null));
    // Replaces the player link; the old one stops working.
    public async Task<ShareStatus> ResetShareAsync(Guid id) => await Read<ShareStatus>(await _http.PostAsync($"api/maps/{id}/share/reset", null));
    public async Task<ShareStatus> CloseShareAsync(Guid id) => await Read<ShareStatus>(await _http.PostAsync($"api/maps/{id}/share/close", null));
    public async Task<ShareStatus> PublishAsync(Guid id) => await Read<ShareStatus>(await _http.PostAsync($"api/maps/{id}/publish", null));
    public async Task<ShareStatus> UnpublishAsync(Guid id) => await Read<ShareStatus>(await _http.PostAsync($"api/maps/{id}/unpublish", null));

    public Task<byte[]> GetSharedSnapshotBytesAsync(string code, CancellationToken cancel = default) =>
        GetBytesAsync($"api/shared/{Uri.EscapeDataString(code)}", cancel);

    // ---- Invited players ----

    public async Task<List<MapPlayer>> PlayersAsync(Guid id) => await Read<List<MapPlayer>>(await _http.GetAsync($"api/maps/{id}/players"));

    public async Task<List<MapPlayer>> InvitePlayerAsync(Guid id, string username) =>
        await Read<List<MapPlayer>>(await _http.PostAsJsonAsync($"api/maps/{id}/players", new InvitePlayerRequest { Username = username }, MapJson.Options));

    public async Task<List<MapPlayer>> RemovePlayerAsync(Guid id, int userId) =>
        await Read<List<MapPlayer>>(await _http.DeleteAsync($"api/maps/{id}/players/{userId}"));

    // Maps other people invited the signed-in user to.
    public async Task<List<InvitedMapSummary>> InvitedAsync() => await Read<List<InvitedMapSummary>>(await _http.GetAsync("api/invited"));

    public Task<byte[]> GetInvitedSnapshotBytesAsync(Guid id, CancellationToken cancel = default) => GetBytesAsync($"api/invited/{id}", cancel);

    public async Task LeaveAsync(Guid id) => await Ensure(await _http.DeleteAsync($"api/invited/{id}"));

    // ---- Gallery ----

    public async Task<List<PublishedMapSummary>> GalleryAsync(string sort = "recent") =>
        await Read<List<PublishedMapSummary>>(await _http.GetAsync($"api/gallery?sort={Uri.EscapeDataString(sort)}"));

    public Task<byte[]> GetPublishedSnapshotBytesAsync(Guid id, CancellationToken cancel = default) => GetBytesAsync($"api/gallery/{id}", cancel);

    // For an <img>. The revision makes the address change when the picture does.
    public string ThumbnailUrl(Guid id, long revision) => new Uri(_http.BaseAddress!, $"api/gallery/{id}/thumbnail?v={revision}").ToString();

    public async Task SaveThumbnailAsync(Guid id, long revision, string contentType, byte[] image, CancellationToken cancel = default)
    {
        using var content = new ByteArrayContent(image);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(contentType);
        await Ensure(await _http.PutAsync($"api/maps/{id}/thumbnail?revision={revision}", content, cancel));
    }

    public async Task<MapEngagement> RecordViewAsync(Guid id) => await Read<MapEngagement>(await _http.PostAsync($"api/gallery/{id}/view", null));

    public async Task<MapEngagement> LikeAsync(Guid id, bool like) =>
        await Read<MapEngagement>(await _http.PostAsJsonAsync($"api/gallery/{id}/like", new LikeRequest { Like = like }, MapJson.Options));

    // The published maps the signed-in user likes.
    public async Task<List<Guid>> LikedAsync() => await Read<List<Guid>>(await _http.GetAsync("api/gallery/liked"));

    public async Task<MapEngagement> EngagementAsync(Guid id) => await Read<MapEngagement>(await _http.GetAsync($"api/gallery/{id}/engagement"));
}
