using InkAndRealm.Server.Data;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

public enum ThumbnailOutcome
{
    Saved,
    NotFound,  // not this user's map, or not published
    Outdated,  // drawn from a revision that is no longer the current one
    Rejected   // not an image we accept
}

// Pictures of published maps, so the gallery doesn't have to download whole maps to show cards.
// The owner's browser draws them (the renderer is TypeScript) from the viewer snapshot, which has
// no hidden content.
//
// A picture belongs to one revision of its map and is only ever served while the map is still at
// that revision. That matters for more than looks: once an author hides a layer, a picture that
// still shows it must not be handed out.
public sealed class ThumbnailService
{
    public const int MaxBytes = 1_000_000;

    private readonly AppDbContext _db;

    public ThumbnailService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<ThumbnailOutcome> SaveAsync(int userId, Guid mapId, long revision, byte[] image, CancellationToken cancel = default)
    {
        var map = await _db.Maps.AsNoTracking()
            .Where(m => m.Id == mapId && m.OwnerId == userId && m.IsPublished)
            .Select(m => new { m.Revision })
            .FirstOrDefaultAsync(cancel);
        if (map is null)
        {
            return ThumbnailOutcome.NotFound;
        }

        if (map.Revision != revision)
        {
            return ThumbnailOutcome.Outdated;
        }

        if (image.Length is 0 or > MaxBytes || ContentTypeOf(image) is not { } contentType)
        {
            return ThumbnailOutcome.Rejected;
        }

        var row = await _db.MapThumbnails.FirstOrDefaultAsync(t => t.MapId == mapId, cancel);
        if (row is null)
        {
            row = new MapThumbnailRow { MapId = mapId };
            _db.MapThumbnails.Add(row);
        }

        row.Revision = revision;
        row.ContentType = contentType;
        row.Image = image;
        row.UpdatedUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync(cancel);
        return ThumbnailOutcome.Saved;
    }

    // Null unless the map is published and the picture shows its current revision.
    public async Task<MapThumbnailRow?> FindAsync(Guid mapId, CancellationToken cancel = default) =>
        await _db.MapThumbnails.AsNoTracking()
            .Where(t => t.MapId == mapId && t.Map!.IsPublished && t.Map.Revision == t.Revision)
            .FirstOrDefaultAsync(cancel);

    // The type comes from the bytes, never from what the uploader claims.
    public static string? ContentTypeOf(ReadOnlySpan<byte> image)
    {
        if (image.Length >= 12 && image[..4].SequenceEqual("RIFF"u8) && image.Slice(8, 4).SequenceEqual("WEBP"u8))
        {
            return "image/webp";
        }

        if (image.Length >= 3 && image[0] == 0xFF && image[1] == 0xD8 && image[2] == 0xFF)
        {
            return "image/jpeg";
        }

        return null;
    }
}
