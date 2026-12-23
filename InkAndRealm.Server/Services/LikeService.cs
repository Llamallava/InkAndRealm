using InkAndRealm.Server.Data;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

// Likes on published maps: one per account. MapRow.LikeCount moves with the rows (it can be higher
// than their number: likes given before they needed an account were only ever a count).
public sealed class LikeService
{
    private readonly AppDbContext _db;

    public LikeService(AppDbContext db)
    {
        _db = db;
    }

    // Liking twice, or taking back a like that isn't there, changes nothing.
    public async Task SetAsync(int userId, Guid mapId, bool like, CancellationToken cancel = default)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync(cancel);
        if (like)
        {
            if (!await _db.Maps.AnyAsync(m => m.Id == mapId && m.IsPublished, cancel)
                || await _db.MapLikes.AnyAsync(l => l.MapId == mapId && l.UserId == userId, cancel))
            {
                return;
            }

            var row = new MapLikeRow { MapId = mapId, UserId = userId, CreatedUtc = DateTime.UtcNow };
            _db.MapLikes.Add(row);
            try
            {
                await _db.SaveChangesAsync(cancel);
            }
            catch (DbUpdateException)
            {
                // The same like arrived twice at once (the other one counts), or the map was just deleted.
                _db.Entry(row).State = EntityState.Detached;
                return;
            }

            await _db.Maps.Where(m => m.Id == mapId)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.LikeCount, m => m.LikeCount + 1), cancel);
        }
        else
        {
            var removed = await _db.MapLikes.Where(l => l.MapId == mapId && l.UserId == userId).ExecuteDeleteAsync(cancel);
            if (removed > 0)
            {
                await _db.Maps.Where(m => m.Id == mapId && m.LikeCount > 0)
                    .ExecuteUpdateAsync(s => s.SetProperty(m => m.LikeCount, m => m.LikeCount - 1), cancel);
            }
        }

        await transaction.CommitAsync(cancel);
    }

    public async Task<List<Guid>> LikedMapsAsync(int userId, CancellationToken cancel = default) =>
        await _db.MapLikes.AsNoTracking()
            .Where(l => l.UserId == userId && l.Map!.IsPublished)
            .Select(l => l.MapId)
            .ToListAsync(cancel);

    // For deleting an account; run it in the caller's transaction.
    public static async Task RemoveAllAsync(AppDbContext db, int userId, CancellationToken cancel = default)
    {
        await db.Maps.Where(m => m.LikeCount > 0 && db.MapLikes.Any(l => l.MapId == m.Id && l.UserId == userId))
            .ExecuteUpdateAsync(s => s.SetProperty(m => m.LikeCount, m => m.LikeCount - 1), cancel);
        await db.MapLikes.Where(l => l.UserId == userId).ExecuteDeleteAsync(cancel);
    }
}
