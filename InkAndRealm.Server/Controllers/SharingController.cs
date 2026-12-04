using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace InkAndRealm.Server.Controllers;

[ApiController]
public sealed class SharingController : ControllerBase
{
    private readonly SharingService _sharing;
    private readonly MapQueryService _query;

    public SharingController(SharingService sharing, MapQueryService query)
    {
        _sharing = sharing;
        _query = query;
    }

    [Authorize]
    [HttpGet("api/maps/{id:guid}/share")]
    public async Task<ActionResult<ShareStatus>> Status(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.StatusAsync(User.UserId(), id, cancel));

    [Authorize]
    [HttpPost("api/maps/{id:guid}/share/open")]
    public async Task<ActionResult<ShareStatus>> Open(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.OpenAsync(User.UserId(), id, cancel));

    [Authorize]
    [HttpPost("api/maps/{id:guid}/share/close")]
    public async Task<ActionResult<ShareStatus>> Close(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.CloseAsync(User.UserId(), id, cancel));

    [Authorize]
    [HttpPost("api/maps/{id:guid}/publish")]
    public async Task<ActionResult<ShareStatus>> Publish(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.SetPublishedAsync(User.UserId(), id, true, cancel));

    [Authorize]
    [HttpPost("api/maps/{id:guid}/unpublish")]
    public async Task<ActionResult<ShareStatus>> Unpublish(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.SetPublishedAsync(User.UserId(), id, false, cancel));

    // Anyone with an open share code can view the map.
    [HttpGet("api/shared/{code}")]
    public async Task<ActionResult<MapSnapshot>> Shared(string code, CancellationToken cancel)
    {
        var mapId = await _sharing.ResolveCodeAsync(code, cancel);
        if (mapId is null)
        {
            return NotFound();
        }

        var snapshot = await _query.LoadAsync(mapId.Value, MapAccess.Viewer, cancel);
        return snapshot is null ? NotFound() : Ok(snapshot);
    }

    private ActionResult<ShareStatus> OkOrNotFound(ShareStatus? status) => status is null ? NotFound() : Ok(status);
}
