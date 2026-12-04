using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Controllers;

// Published maps: public, no sign-in needed.
[ApiController]
[Route("api/gallery")]
public sealed class GalleryController : ControllerBase
{
    private const int PageSize = 60;

    private readonly AppDbContext _db;
    private readonly MapQueryService _query;

    public GalleryController(AppDbContext db, MapQueryService query)
    {
        _db = db;
        _query = query;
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
            Height = m.Height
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

    [HttpPost("{id:guid}/view")]
    public async Task<ActionResult<MapEngagement>> View(Guid id, CancellationToken cancel)
    {
        await _db.Maps.Where(m => m.Id == id && m.IsPublished)
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.ViewCount, m => m.ViewCount + 1), cancel);
        return await EngagementAsync(id, cancel);
    }

    [HttpPost("{id:guid}/like")]
    public async Task<ActionResult<MapEngagement>> Like(Guid id, [FromBody] LikeRequest request, CancellationToken cancel)
    {
        var delta = request.Like ? 1 : -1;
        await _db.Maps.Where(m => m.Id == id && m.IsPublished && (delta > 0 || m.LikeCount > 0))
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.LikeCount, m => m.LikeCount + delta), cancel);
        return await EngagementAsync(id, cancel);
    }

    [HttpGet("{id:guid}/engagement")]
    public async Task<ActionResult<MapEngagement>> Engagement(Guid id, CancellationToken cancel) =>
        await EngagementAsync(id, cancel);

    private async Task<ActionResult<MapEngagement>> EngagementAsync(Guid id, CancellationToken cancel)
    {
        var engagement = await _db.Maps.AsNoTracking()
            .Where(m => m.Id == id && m.IsPublished)
            .Select(m => new MapEngagement { MapId = m.Id, ViewCount = m.ViewCount, LikeCount = m.LikeCount })
            .FirstOrDefaultAsync(cancel);
        return engagement is null ? NotFound() : Ok(engagement);
    }
}
