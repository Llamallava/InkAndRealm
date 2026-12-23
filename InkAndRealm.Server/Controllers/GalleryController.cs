using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Controllers;

// Published maps: public, no sign-in needed except to like one.
[ApiController]
[Route("api/gallery")]
public sealed class GalleryController : ControllerBase
{
    private const int PageSize = 60;

    private readonly AppDbContext _db;
    private readonly MapQueryService _query;
    private readonly ThumbnailService _thumbnails;
    private readonly LikeService _likes;

    public GalleryController(AppDbContext db, MapQueryService query, ThumbnailService thumbnails, LikeService likes)
    {
        _likes = likes;
        _db = db;
        _query = query;
        _thumbnails = thumbnails;
    }

    // sort: "recent" (default) or "popular".
    [HttpGet]
    public async Task<ActionResult<List<PublishedMapSummary>>> List([FromQuery] string? sort, CancellationToken cancel)
    {
        var maps = _db.Maps.AsNoTracking().Where(m => m.IsPublished);
        maps = sort == "popular"
            ? maps.OrderByDescending(m => m.LikeCount).ThenByDescending(m => m.ViewCount)
            : maps.OrderByDescending(m => m.PublishedUtc);
        return Ok(await maps.Take(PageSize).Select(m => new PublishedMapSummary
        {
            Id = m.Id,
            Name = m.Name,
            AuthorName = m.Owner!.Username,
            PublishedUtc = m.PublishedUtc ?? m.UpdatedUtc,
            ViewCount = m.ViewCount,
            LikeCount = m.LikeCount,
            Width = m.Width,
            Height = m.Height,
            ThumbnailRevision = _db.MapThumbnails
                .Where(t => t.MapId == m.Id && t.Revision == m.Revision)
                .Select(t => (long?)t.Revision)
                .FirstOrDefault()
        }).ToListAsync(cancel));
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<MapSnapshot>> Get(Guid id, CancellationToken cancel)
    {
        if (!await _db.Maps.AnyAsync(m => m.Id == id && m.IsPublished, cancel))
        {
            return NotFound();
        }

        var snapshot = await _query.LoadAsync(id, MapAccess.Viewer, cancel);
        return snapshot is null ? NotFound() : Ok(snapshot);
    }

    // Cards ask for ?v={ThumbnailRevision}, so an edited map gets a new address. Only the visitor's
    // own browser may keep a copy: a shared cache would go on serving an unpublished map.
    [HttpGet("{id:guid}/thumbnail")]
    public async Task<IActionResult> Thumbnail(Guid id, CancellationToken cancel)
    {
        if (await _thumbnails.FindAsync(id, cancel) is not { } thumbnail)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "private, max-age=86400";
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(thumbnail.Image, thumbnail.ContentType);
    }

    [HttpPost("{id:guid}/view")]
    [EnableRateLimiting(AuthRateLimits.Gallery)]
    public async Task<ActionResult<MapEngagement>> View(Guid id, CancellationToken cancel)
    {
        await _db.Maps.Where(m => m.Id == id && m.IsPublished)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.ViewCount, m => m.ViewCount + 1), cancel);
        return await EngagementAsync(id, cancel);
    }

    // One like per account.
    [Authorize]
    [HttpPost("{id:guid}/like")]
    [EnableRateLimiting(AuthRateLimits.Gallery)]
    public async Task<ActionResult<MapEngagement>> Like(Guid id, [FromBody] LikeRequest request, CancellationToken cancel)
    {
        await _likes.SetAsync(User.UserId(), id, request.Like, cancel);
        return await EngagementAsync(id, cancel);
    }

    // The published maps the signed-in user likes.
    [Authorize]
    [HttpGet("liked")]
    public async Task<ActionResult<List<Guid>>> Liked(CancellationToken cancel) =>
        Ok(await _likes.LikedMapsAsync(User.UserId(), cancel));

    [HttpGet("{id:guid}/engagement")]
    public async Task<ActionResult<MapEngagement>> Engagement(Guid id, CancellationToken cancel) =>
        await EngagementAsync(id, cancel);

    private async Task<ActionResult<MapEngagement>> EngagementAsync(Guid id, CancellationToken cancel)
    {
        var userId = User.UserIdOrNull();
        var engagement = await _db.Maps.AsNoTracking()
            .Where(m => m.Id == id && m.IsPublished)
            .Select(m => new MapEngagement
            {
                MapId = m.Id,
                ViewCount = m.ViewCount,
                LikeCount = m.LikeCount,
                Liked = userId != null && _db.MapLikes.Any(l => l.MapId == m.Id && l.UserId == userId)
            })
            .FirstOrDefaultAsync(cancel);
        return engagement is null ? NotFound() : Ok(engagement);
    }
}
