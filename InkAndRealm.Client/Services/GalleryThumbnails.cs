using InkAndRealm.Shared.Api;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Services;

// Draws the gallery picture of one of the user's published maps and uploads it, so Explore can show
// the card without downloading the map. Drawing a big map takes a moment on the main thread, so this
// runs when a map is published and on My Maps (MapSummary.NeedsThumbnail), never while editing.
// Until it has run, Explore draws the card from the map itself.
public sealed class GalleryThumbnails
{
    // The cards are 500 × 300 CSS px; twice that stays sharp on high-density screens.
    private const int Width = 1000;
    private const int Height = 600;

    private readonly MapsApi _api;
    private readonly IJSRuntime _js;

    public GalleryThumbnails(MapsApi api, IJSRuntime js)
    {
        _api = api;
        _js = js;
    }

    private sealed record DrawnThumbnail(long Revision, string Type, byte[] Data);

    // A missing picture is not worth an error message: true when it was stored.
    public async Task<bool> RefreshAsync(Guid mapId, CancellationToken cancel = default)
    {
        try
        {
            // The gallery's copy of the map, not the owner's: it has nothing from hidden or GM-only layers.
            var bytes = await _api.GetPublishedSnapshotBytesAsync(mapId, cancel);
            await using var module = await _js.InvokeAsync<IJSObjectReference>("import", cancel, "./js/dist/editor.js");
            var image = await module.InvokeAsync<DrawnThumbnail?>("drawGalleryThumbnail", cancel, bytes, Width, Height);
            if (image is null)
            {
                return false;
            }

            await _api.SaveThumbnailAsync(mapId, image.Revision, image.Type, image.Data, cancel);
            return true;
        }
        catch (Exception ex) when (ex is ApiException or HttpRequestException or JSException or OperationCanceledException)
        {
            return false;
        }
    }
}
