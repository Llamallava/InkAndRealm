using System.Security.Cryptography;
using InkAndRealm.Server.Data;
using InkAndRealm.Shared.Api;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

// The player link (a private code anyone can open the map with) and publishing to the gallery.
public sealed class SharingService
{
    public const int ShareCodeLength = 12;
    private static readonly char[] Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".ToCharArray();

    private readonly AppDbContext _db;

    public SharingService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<ShareStatus?> StatusAsync(int userId, Guid mapId, CancellationToken cancel = default)
    {
        var map = await _db.Maps.AsNoTracking().FirstOrDefaultAsync(m => m.Id == mapId && m.OwnerId == userId, cancel);
        if (map is null)
        {
            return null;
        }

        var share = await _db.MapShares.AsNoTracking().FirstOrDefaultAsync(s => s.MapId == mapId, cancel);
        var open = share is { IsOpen: true } && (share.ExpiresUtc is null || share.ExpiresUtc > DateTime.UtcNow);
        return new ShareStatus
        {
            MapId = map.Id,
            MapName = map.Name,
            ShareCode = share?.ShareCode,
            IsOpen = open,
            ExpiresUtc = open ? share!.ExpiresUtc : null,
            IsPublished = map.IsPublished,
            PublishedUtc = map.PublishedUtc,
            ViewCount = map.ViewCount,
            LikeCount = map.LikeCount
        };
    }

    // Turns the player link on until it is turned off. The code stays the same, so a link already
    // posted to the players works again; newCode replaces it, for a link that got into the wrong hands.
    public async Task<ShareStatus?> OpenAsync(int userId, Guid mapId, bool newCode = false, CancellationToken cancel = default)
    {
        if (!await _db.Maps.AnyAsync(m => m.Id == mapId && m.OwnerId == userId, cancel))
        {
            return null;
        }

        var now = DateTime.UtcNow;
        var share = await _db.MapShares.FirstOrDefaultAsync(s => s.MapId == mapId, cancel);
        if (share is null)
        {
            share = new MapShareRow { MapId = mapId, ShareCode = await UniqueCodeAsync(cancel), CreatedUtc = now };
            _db.MapShares.Add(share);
        }
        else if (newCode)
        {
            share.ShareCode = await UniqueCodeAsync(cancel);
        }

        share.IsOpen = true;
        share.UpdatedUtc = now;
        share.ExpiresUtc = null;
        await _db.SaveChangesAsync(cancel);
        return await StatusAsync(userId, mapId, cancel);
    }

    public async Task<ShareStatus?> CloseAsync(int userId, Guid mapId, CancellationToken cancel = default)
    {
        if (!await _db.Maps.AnyAsync(m => m.Id == mapId && m.OwnerId == userId, cancel))
        {
            return null;
        }

        await _db.MapShares.Where(s => s.MapId == mapId)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.IsOpen, false).SetProperty(x => x.UpdatedUtc, DateTime.UtcNow), cancel);
        return await StatusAsync(userId, mapId, cancel);
    }

    public async Task<ShareStatus?> SetPublishedAsync(int userId, Guid mapId, bool published, CancellationToken cancel = default)
    {
        var count = await _db.Maps.Where(m => m.Id == mapId && m.OwnerId == userId)
            .ExecuteUpdateAsync(s => s
                .SetProperty(m => m.IsPublished, published)
                .SetProperty(m => m.PublishedUtc, m => published ? (m.PublishedUtc ?? DateTime.UtcNow) : m.PublishedUtc), cancel);
        return count == 0 ? null : await StatusAsync(userId, mapId, cancel);
    }

    // The map behind a player link that is on.
    public async Task<Guid?> ResolveCodeAsync(string? code, CancellationToken cancel = default)
    {
        var normalized = (code ?? string.Empty).Trim().ToUpperInvariant();
        if (normalized.Length != ShareCodeLength)
        {
            return null;
        }

        var now = DateTime.UtcNow;
        var share = await _db.MapShares.AsNoTracking()
            .FirstOrDefaultAsync(s => s.ShareCode == normalized && s.IsOpen && (s.ExpiresUtc == null || s.ExpiresUtc > now), cancel);
        return share?.MapId;
    }

    private async Task<string> UniqueCodeAsync(CancellationToken cancel)
    {
        for (var attempt = 0; attempt < 32; attempt += 1)
        {
            var chars = new char[ShareCodeLength];
            for (var i = 0; i < chars.Length; i += 1)
            {
                chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
            }

            var candidate = new string(chars);
            if (!await _db.MapShares.AnyAsync(s => s.ShareCode == candidate, cancel))
            {
                return candidate;
            }
        }

        throw new InvalidOperationException("Could not generate a unique share code.");
    }
}
