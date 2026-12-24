using System.Security.Cryptography;
using InkAndRealm.Server.Data;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

// Creating, listing, renaming and deleting a user's maps.
public sealed class MapCatalogService
{
    public static readonly string[] DefaultLayerNames = { "Terrain", "Rivers", "Settlements", "Characters", "Labels" };

    private readonly AppDbContext _db;

    public MapCatalogService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<List<MapSummary>> ListAsync(int userId, CancellationToken cancel = default) =>
        await _db.Maps.AsNoTracking()
            .Where(m => m.OwnerId == userId)
            .OrderByDescending(m => m.UpdatedUtc)
            .Select(m => new MapSummary
            {
                Id = m.Id,
                Name = m.Name,
                Width = m.Width,
                Height = m.Height,
                IsPublished = m.IsPublished,
                NeedsThumbnail = m.IsPublished && !_db.MapThumbnails.Any(t => t.MapId == m.Id && t.Revision == m.Revision),
                UpdatedUtc = m.UpdatedUtc
            })
            .ToListAsync(cancel);

    public async Task<MapSummary> CreateAsync(int userId, CreateMapRequest request, CancellationToken cancel = default)
    {
        var now = DateTime.UtcNow;
        var width = MapScale.ClampMapSize(request.Width is > 0 ? request.Width.Value : MapScale.DefaultMapWidthMeters);
        var height = MapScale.ClampMapSize(request.Height is > 0 ? request.Height.Value : MapScale.DefaultMapHeightMeters);
        var settings = new MapSettings(
            Guid.NewGuid(),
            MapValidation.NormalizeMapName(request.Name),
            width,
            height,
            request.BaseIsLand ? "#b8d4e8" : "#7fa7c4",
            ShowGrid: true,
            MapSettings.FullColor,
            request.BaseIsLand,
            MapSettings.DefaultCoastRoughness,
            RandomNumberGenerator.GetInt32(1, int.MaxValue),
            Guid.NewGuid(),
            RegionGrid.ChunkSizeFor(width, height),
            // Contour lines every 20 feet, to go with feet.
            ElevationDisplay.Default with { ContourIntervalMeters = 20f * MapScale.MetersPerFoot })
        {
            Units = MapSettings.Imperial
        };

        var map = new MapRow { Id = settings.Id, OwnerId = userId, CreatedUtc = now, UpdatedUtc = now, Revision = 1 };
        map.CopyFrom(settings);
        _db.Maps.Add(map);

        for (var i = 0; i < DefaultLayerNames.Length; i += 1)
        {
            _db.Layers.Add(new LayerRow
            {
                Id = Guid.NewGuid(),
                MapId = map.Id,
                Name = DefaultLayerNames[i],
                SortOrder = i + 1,
                Visible = true
            });
        }

        await _db.SaveChangesAsync(cancel);
        return new MapSummary { Id = map.Id, Name = map.Name, Width = width, Height = height, UpdatedUtc = now };
    }

    public async Task<bool> OwnsAsync(int userId, Guid mapId, CancellationToken cancel = default) =>
        await _db.Maps.AnyAsync(m => m.Id == mapId && m.OwnerId == userId, cancel);

    // Renaming bumps the revision (the name is part of the map settings an open editor holds).
    public async Task<bool> RenameAsync(int userId, Guid mapId, string name, CancellationToken cancel = default)
    {
        var normalized = MapValidation.NormalizeMapName(name);
        var count = await _db.Maps
            .Where(m => m.Id == mapId && m.OwnerId == userId)
            .ExecuteUpdateAsync(s => s
                .SetProperty(m => m.Name, normalized)
                .SetProperty(m => m.Revision, m => m.Revision + 1)
                .SetProperty(m => m.UpdatedUtc, DateTime.UtcNow), cancel);
        return count > 0;
    }

    public async Task<string?> DeleteAsync(int userId, Guid mapId, string confirmName, CancellationToken cancel = default)
    {
        var map = await _db.Maps.FirstOrDefaultAsync(m => m.Id == mapId && m.OwnerId == userId, cancel);
        if (map is null)
        {
            return "not-found";
        }

        if (!string.Equals(map.Name.Trim(), (confirmName ?? string.Empty).Trim(), StringComparison.Ordinal))
        {
            return "Type the map's name exactly to delete it.";
        }

        // Content rows, the share, likes and invitations cascade with the map.
        _db.Maps.Remove(map);
        await _db.SaveChangesAsync(cancel);
        return null;
    }
}
