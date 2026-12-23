using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace InkAndRealm.Server.Controllers;

[ApiController]
public sealed class SharingController : ControllerBase
{
    private readonly SharingService _sharing;
    private readonly PlayerService _players;
    private readonly MapQueryService _query;

    public SharingController(SharingService sharing, PlayerService players, MapQueryService query)
    {
        _sharing = sharing;
        _players = players;
        _query = query;
    }

    [Authorize]
    [HttpGet("api/maps/{id:guid}/share")]
    public async Task<ActionResult<ShareStatus>> Status(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.StatusAsync(User.UserId(), id, cancel));

    [Authorize]
    [HttpPost("api/maps/{id:guid}/share/open")]
    public async Task<ActionResult<ShareStatus>> Open(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.OpenAsync(User.UserId(), id, cancel: cancel));

    // A new player link; the old one stops working.
    [Authorize]
    [HttpPost("api/maps/{id:guid}/share/reset")]
    public async Task<ActionResult<ShareStatus>> Reset(Guid id, CancellationToken cancel) =>
        OkOrNotFound(await _sharing.OpenAsync(User.UserId(), id, newCode: true, cancel));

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

    // ---- Players invited by username ----

    [Authorize]
    [HttpGet("api/maps/{id:guid}/players")]
    public async Task<ActionResult<List<MapPlayer>>> Players(Guid id, CancellationToken cancel) =>
        await _players.ListAsync(User.UserId(), id, cancel) is { } players ? Ok(players) : NotFound();

    [Authorize]
    [HttpPost("api/maps/{id:guid}/players")]
    [EnableRateLimiting(AuthRateLimits.Invite)]
    public async Task<ActionResult<List<MapPlayer>>> Invite(Guid id, [FromBody] InvitePlayerRequest request, CancellationToken cancel)
    {
        var outcome = await _players.InviteAsync(User.UserId(), id, request.Username, cancel);
        return outcome switch
        {
            InviteOutcome.Invited => await Players(id, cancel),
            InviteOutcome.MapNotFound => NotFound(),
            InviteOutcome.NoSuchUser => BadRequest("No account has that username."),
            InviteOutcome.IsOwner => BadRequest("That's you. This map is already yours."),
            _ => BadRequest($"A map can have up to {PlayerService.MaxPlayers} invited players. Use the player link for more.")
        };
    }

    [Authorize]
    [HttpDelete("api/maps/{id:guid}/players/{playerId:int}")]
    public async Task<ActionResult<List<MapPlayer>>> RemovePlayer(Guid id, int playerId, CancellationToken cancel)
    {
        await _players.RemoveAsync(User.UserId(), id, playerId, cancel);
        return await Players(id, cancel);
    }

    // The maps other people invited the signed-in user to.
    [Authorize]
    [HttpGet("api/invited")]
    public async Task<ActionResult<List<InvitedMapSummary>>> Invited(CancellationToken cancel) =>
        Ok(await _players.InvitedMapsAsync(User.UserId(), cancel));

    [Authorize]
    [HttpGet("api/invited/{id:guid}")]
    public async Task<ActionResult<MapSnapshot>> InvitedMap(Guid id, CancellationToken cancel)
    {
        if (!await _players.IsInvitedAsync(User.UserId(), id, cancel))
        {
            return NotFound();
        }

        var snapshot = await _query.LoadAsync(id, MapAccess.Viewer, cancel);
        return snapshot is null ? NotFound() : Ok(snapshot);
    }

    [Authorize]
    [HttpDelete("api/invited/{id:guid}")]
    public async Task<IActionResult> Leave(Guid id, CancellationToken cancel)
    {
        await _players.LeaveAsync(User.UserId(), id, cancel);
        return NoContent();
    }

    // Anyone with a player link that is on can view the map.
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
