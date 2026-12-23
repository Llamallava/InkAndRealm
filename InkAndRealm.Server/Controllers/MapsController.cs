using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace InkAndRealm.Server.Controllers;

// The signed-in user's own maps.
[ApiController]
[Authorize]
[Route("api/maps")]
public sealed class MapsController : ControllerBase
{
    private readonly MapCatalogService _catalog;
    private readonly MapQueryService _query;
    private readonly MapChangeService _changes;
    private readonly ThumbnailService _thumbnails;

    public MapsController(MapCatalogService catalog, MapQueryService query, MapChangeService changes, ThumbnailService thumbnails)
    {
        _catalog = catalog;
        _query = query;
        _changes = changes;
        _thumbnails = thumbnails;
    }

    [HttpGet]
    public async Task<ActionResult<List<MapSummary>>> List(CancellationToken cancel) =>
        Ok(await _catalog.ListAsync(User.UserId(), cancel));

    [HttpPost]
    public async Task<ActionResult<MapSummary>> Create([FromBody] CreateMapRequest request, CancellationToken cancel) =>
        Ok(await _catalog.CreateAsync(User.UserId(), request, cancel));

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<MapSnapshot>> Get(Guid id, CancellationToken cancel)
    {
        if (!await _catalog.OwnsAsync(User.UserId(), id, cancel))
        {
            return NotFound();
        }

        var snapshot = await _query.LoadAsync(id, MapAccess.Owner, cancel);
        return snapshot is null ? NotFound() : Ok(snapshot);
    }

    [HttpPatch("{id:guid}/changes")]
    public async Task<ActionResult<MapChangesResponse>> Changes(Guid id, [FromBody] MapChangesRequest request, CancellationToken cancel)
    {
        var result = await _changes.ApplyAsync(id, User.UserId(), request, cancel);
        return result.Outcome switch
        {
            ChangeOutcome.Saved => Ok(new MapChangesResponse { Revision = result.Revision }),
            ChangeOutcome.NotFound => NotFound(),
            ChangeOutcome.Conflict => Conflict(new MapChangesProblem { Revision = result.Revision, Errors = result.Errors.ToList() }),
            _ => BadRequest(new MapChangesProblem { Errors = result.Errors.ToList() })
        };
    }

    // The gallery picture of a published map: the image as the request body, and the revision it shows.
    [HttpPut("{id:guid}/thumbnail")]
    [RequestSizeLimit(ThumbnailService.MaxBytes)]
    public async Task<IActionResult> Thumbnail(Guid id, [FromQuery] long revision, CancellationToken cancel)
    {
        using var body = new MemoryStream();
        await Request.Body.CopyToAsync(body, cancel);
        return await _thumbnails.SaveAsync(User.UserId(), id, revision, body.ToArray(), cancel) switch
        {
            ThumbnailOutcome.Saved => NoContent(),
            ThumbnailOutcome.NotFound => NotFound(),
            ThumbnailOutcome.Outdated => Conflict("The map has changed since this picture was drawn."),
            _ => BadRequest("Send a WebP or JPEG image.")
        };
    }

    [HttpPost("{id:guid}/rename")]
    public async Task<IActionResult> Rename(Guid id, [FromBody] RenameMapRequest request, CancellationToken cancel) =>
        await _catalog.RenameAsync(User.UserId(), id, request.Name, cancel) ? NoContent() : NotFound();

    [HttpPost("{id:guid}/delete")]
    public async Task<IActionResult> Delete(Guid id, [FromBody] DeleteMapRequest request, CancellationToken cancel)
    {
        var error = await _catalog.DeleteAsync(User.UserId(), id, request.ConfirmName, cancel);
        return error switch
        {
            null => NoContent(),
            "not-found" => NotFound(),
            _ => BadRequest(error)
        };
    }
}
