using InkAndRealm.Server.Data;
using InkAndRealm.Shared.Api;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

public enum InviteOutcome
{
    Invited,
    MapNotFound, // not this user's map
    NoSuchUser,
    IsOwner,
    Full
}

// Players a map's owner invited by username. An invited player finds the map on their My Maps page
// and sees what a player link shows, whether or not the link is on. Either side can end it.
public sealed class PlayerService
{
    public const int MaxPlayers = 50;

    private readonly AppDbContext _db;

    public PlayerService(AppDbContext db)
    {
        _db = db;
    }

    // Null if the map isn't this user's.
    public async Task<List<MapPlayer>?> ListAsync(int ownerId, Guid mapId, CancellationToken cancel = default)
    {
        if (!await OwnsAsync(ownerId, mapId, cancel))
        {
            return null;
        }

        return await _db.MapPlayers.AsNoTracking()
            .Where(p => p.MapId == mapId)
            .OrderBy(p => p.User!.Username)
            .Select(p => new MapPlayer { UserId = p.UserId, Username = p.User!.Username, InvitedUtc = p.InvitedUtc })
            .ToListAsync(cancel);
    }

    // By username only: usernames are public in the gallery, but whether an email address has an
    // account is nobody's business.
    public async Task<InviteOutcome> InviteAsync(int ownerId, Guid mapId, string? username, CancellationToken cancel = default)
    {
        if (!await OwnsAsync(ownerId, mapId, cancel))
        {
            return InviteOutcome.MapNotFound;
        }

        var normalized = (username ?? string.Empty).Trim().ToUpperInvariant();
        var userId = await _db.Users
            .Where(u => u.UsernameNormalized == normalized && u.EmailConfirmed)
            .Select(u => (int?)u.Id)
            .FirstOrDefaultAsync(cancel);
        if (userId is null)
        {
            return InviteOutcome.NoSuchUser;
        }

        if (userId == ownerId)
        {
            return InviteOutcome.IsOwner;
        }

        if (await IsInvitedAsync(userId.Value, mapId, cancel))
        {
            return InviteOutcome.Invited;
        }

        if (await _db.MapPlayers.CountAsync(p => p.MapId == mapId, cancel) >= MaxPlayers)
        {
            return InviteOutcome.Full;
        }

        var row = new MapPlayerRow { MapId = mapId, UserId = userId.Value, InvitedUtc = DateTime.UtcNow };
        _db.MapPlayers.Add(row);
        try
        {
            await _db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException)
        {
            // The same invitation twice at once is fine; anything else is a real failure.
            _db.Entry(row).State = EntityState.Detached;
            if (!await IsInvitedAsync(userId.Value, mapId, cancel)) throw;
        }

        return InviteOutcome.Invited;
    }

    public async Task RemoveAsync(int ownerId, Guid mapId, int playerId, CancellationToken cancel = default) =>
        await _db.MapPlayers.Where(p => p.MapId == mapId && p.UserId == playerId && p.Map!.OwnerId == ownerId).ExecuteDeleteAsync(cancel);

    public async Task<bool> IsInvitedAsync(int userId, Guid mapId, CancellationToken cancel = default) =>
        await _db.MapPlayers.AnyAsync(p => p.MapId == mapId && p.UserId == userId, cancel);

    public async Task<List<InvitedMapSummary>> InvitedMapsAsync(int userId, CancellationToken cancel = default) =>
        await _db.MapPlayers.AsNoTracking()
            .Where(p => p.UserId == userId)
            .OrderByDescending(p => p.InvitedUtc)
            .Select(p => new InvitedMapSummary { Id = p.MapId, Name = p.Map!.Name, OwnerName = p.Map.Owner!.Username, InvitedUtc = p.InvitedUtc })
            .ToListAsync(cancel);

    public async Task LeaveAsync(int userId, Guid mapId, CancellationToken cancel = default) =>
        await _db.MapPlayers.Where(p => p.MapId == mapId && p.UserId == userId).ExecuteDeleteAsync(cancel);

    private Task<bool> OwnsAsync(int userId, Guid mapId, CancellationToken cancel) =>
        _db.Maps.AnyAsync(m => m.Id == mapId && m.OwnerId == userId, cancel);
}
