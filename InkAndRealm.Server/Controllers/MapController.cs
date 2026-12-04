using InkAndRealm.Server.Data;
using InkAndRealm.Shared;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System;
using System.Security.Cryptography;
using System.Text.Json;

namespace InkAndRealm.Server.Controllers;

[ApiController]
[Route("api/map")]
public sealed class MapController : ControllerBase
{
    private const string DefaultMapName = "Untitled Map";
    private const int TitleNameMaxLength = 128;
    private const int CharacterFieldMaxLength = 512;
    private const float TitleSizeMin = 0.5f;
    private const float TitleSizeMax = 3f;
    private const int ShareLifetimeDays = 7;
    private const int ShareCodeLength = 12;
    private static readonly char[] ShareCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".ToCharArray();
    private readonly AppDbContext _context;

    public MapController(AppDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<MapSummaryDto>>> GetMaps([FromQuery] int? userId, [FromQuery] string? sessionToken)
    {
        if (userId is null && string.IsNullOrWhiteSpace(sessionToken))
        {
            return Ok(Array.Empty<MapSummaryDto>());
        }

        var user = await ResolveUserAsync(sessionToken, userId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var maps = await _context.Maps
            .Where(map => map.UserId == user.Id)
            .OrderBy(map => map.Id)
            .Select(map => new MapSummaryDto
            {
                Id = map.Id,
                Name = map.Name,
                IsPublished = map.IsPublished
            })
            .ToListAsync();

        return Ok(maps);
    }

    [HttpGet("{mapId:int}")]
    public async Task<ActionResult<MapDto>> GetMap([FromRoute] int mapId, [FromQuery] int? userId, [FromQuery] string? sessionToken)
    {
        if (userId is null && string.IsNullOrWhiteSpace(sessionToken))
        {
            return Unauthorized("Log in to load maps.");
        }

        var user = await ResolveUserAsync(sessionToken, userId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var map = await _context.Maps
            .Include(m => m.Features)
            .ThenInclude(feature => feature.Points)
            .Include(m => m.Layers)
            .FirstOrDefaultAsync(m => m.Id == mapId && m.UserId == user.Id);

        if (map is null)
        {
            return NotFound("Map not found.");
        }

        var relationships = await LoadRelationshipsAsync(map);
        var treePositions = await LoadTreeNodePositionsAsync(map.Id);
        return Ok(ToDto(map, relationships, treePositions));
    }

    [HttpGet("shared")]
    public async Task<ActionResult<MapDto>> GetSharedMap([FromQuery] string? code)
    {
        var normalizedCode = NormalizeShareCode(code);
        if (string.IsNullOrWhiteSpace(normalizedCode))
        {
            return BadRequest("Share code is required.");
        }

        var now = DateTime.UtcNow;
        var share = await _context.MapShares
            .Include(entry => entry.Map)
            .ThenInclude(map => map!.Features)
            .ThenInclude(feature => feature.Points)
            .Include(entry => entry.Map)
            .ThenInclude(map => map!.Layers)
            .FirstOrDefaultAsync(entry => entry.ShareCode == normalizedCode);

        if (share?.Map is null)
        {
            return NotFound("Share code not found.");
        }

        if (!share.IsOpen)
        {
            return NotFound("This share code is closed or expired.");
        }

        if (share.ExpiresUtc <= now)
        {
            share.IsOpen = false;
            share.UpdatedUtc = now;
            await _context.SaveChangesAsync();
            return NotFound("This share code is closed or expired.");
        }

        var relationships = await LoadRelationshipsAsync(share.Map);
        return Ok(ToDto(share.Map, relationships));
    }

    [HttpGet("share")]
    public async Task<ActionResult<IReadOnlyList<MapShareStatusDto>>> GetShareStatuses([FromQuery] int? userId, [FromQuery] string? sessionToken)
    {
        if (userId is null && string.IsNullOrWhiteSpace(sessionToken))
        {
            return Unauthorized("Log in to manage map sharing.");
        }

        var user = await ResolveUserAsync(sessionToken, userId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var now = DateTime.UtcNow;
        var shares = await _context.Maps
            .Where(map => map.UserId == user.Id)
            .OrderBy(map => map.Id)
            .Select(map => new MapShareStatusDto
            {
                MapId = map.Id,
                MapName = map.Name,
                ShareCode = map.Share != null ? map.Share.ShareCode : null,
                IsOpen = map.Share != null && map.Share.IsOpen && map.Share.ExpiresUtc > now,
                ExpiresUtc = map.Share != null ? map.Share.ExpiresUtc : null
            })
            .ToListAsync();

        return Ok(shares);
    }

    [HttpPost("share/open")]
    public async Task<ActionResult<MapShareStatusDto>> OpenShare([FromBody] MapShareAccessRequest request)
    {
        if (request is null)
        {
            return BadRequest("Share request is required.");
        }

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to manage map sharing.");
        }

        if (request.MapId <= 0)
        {
            return BadRequest("Map id is required.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var map = await _context.Maps
            .Include(entry => entry.Share)
            .FirstOrDefaultAsync(entry => entry.Id == request.MapId && entry.UserId == user.Id);
        if (map is null)
        {
            return NotFound("Map not found.");
        }

        var now = DateTime.UtcNow;
        var share = map.Share;
        if (share is null)
        {
            share = new MapShareEntity
            {
                MapId = map.Id,
                ShareCode = await GenerateUniqueShareCodeAsync(),
                IsOpen = true,
                CreatedUtc = now,
                UpdatedUtc = now,
                ExpiresUtc = now.AddDays(ShareLifetimeDays)
            };

            _context.MapShares.Add(share);
        }
        else
        {
            if (string.IsNullOrWhiteSpace(share.ShareCode))
            {
                share.ShareCode = await GenerateUniqueShareCodeAsync();
            }

            share.IsOpen = true;
            share.UpdatedUtc = now;
            share.ExpiresUtc = now.AddDays(ShareLifetimeDays);
        }

        await _context.SaveChangesAsync();
        return Ok(ToShareStatus(map, share));
    }

    [HttpPost("share/close")]
    public async Task<ActionResult<MapShareStatusDto>> CloseShare([FromBody] MapShareAccessRequest request)
    {
        if (request is null)
        {
            return BadRequest("Share request is required.");
        }

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to manage map sharing.");
        }

        if (request.MapId <= 0)
        {
            return BadRequest("Map id is required.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var map = await _context.Maps
            .Include(entry => entry.Share)
            .FirstOrDefaultAsync(entry => entry.Id == request.MapId && entry.UserId == user.Id);
        if (map is null)
        {
            return NotFound("Map not found.");
        }

        var share = map.Share;
        if (share is not null && share.IsOpen)
        {
            share.IsOpen = false;
            share.UpdatedUtc = DateTime.UtcNow;
            await _context.SaveChangesAsync();
        }

        return Ok(ToShareStatus(map, share));
    }

    [HttpPost("new")]
    public async Task<ActionResult<MapDto>> CreateMap([FromBody] CreateMapRequest request)
    {
        if (request is null)
        {
            return BadRequest("Map request is required.");
        }

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to create a new map.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var mapName = string.IsNullOrWhiteSpace(request.Name)
            ? DefaultMapName
            : request.Name.Trim();

        var map = new MapEntity
        {
            Name = mapName,
            UserId = user.Id
        };

        _context.Maps.Add(map);
        await _context.SaveChangesAsync();

        return Ok(ToDto(map, Array.Empty<FeatureRelationshipEntity>()));
    }

    [HttpGet("explore")]
    public async Task<ActionResult<IReadOnlyList<PublishedMapSummaryDto>>> GetExplore()
    {
        var maps = await _context.Maps
            .Where(map => map.IsPublished)
            .OrderByDescending(map => map.PublishedUtc)
            .Select(map => new PublishedMapSummaryDto
            {
                Id = map.Id,
                Name = map.Name,
                AuthorName = map.User != null ? map.User.Username : "Unknown",
                PublishedUtc = map.PublishedUtc!.Value,
                ViewCount = map.ViewCount,
                LikeCount = map.LikeCount
            })
            .ToListAsync();

        return Ok(maps);
    }

    [HttpGet("published/{mapId:int}")]
    public async Task<ActionResult<MapDto>> GetPublishedMap([FromRoute] int mapId)
    {
        var map = await _context.Maps
            .Include(m => m.Features)
            .ThenInclude(feature => feature.Points)
            .Include(m => m.Layers)
            .FirstOrDefaultAsync(m => m.Id == mapId && m.IsPublished);

        if (map is null)
            return NotFound("Map not found.");

        var relationships = await LoadRelationshipsAsync(map);
        return Ok(ToDto(map, relationships));
    }

    [HttpPost("view")]
    public async Task<ActionResult> RecordView([FromBody] LikeMapRequest request)
    {
        if (request is null || request.MapId <= 0)
            return BadRequest("Map id is required.");

        var map = await _context.Maps.FirstOrDefaultAsync(m => m.Id == request.MapId && m.IsPublished);
        if (map is null)
            return NotFound("Map not found.");

        map.ViewCount++;
        await _context.SaveChangesAsync();
        return Ok();
    }

    [HttpPost("like")]
    public async Task<ActionResult<MapEngagementDto>> LikeMap([FromBody] LikeMapRequest request)
    {
        if (request is null || request.MapId <= 0)
            return BadRequest("Map id is required.");

        var map = await _context.Maps.FirstOrDefaultAsync(m => m.Id == request.MapId && m.IsPublished);
        if (map is null)
            return NotFound("Map not found.");

        map.LikeCount++;
        await _context.SaveChangesAsync();

        return Ok(new MapEngagementDto { MapId = map.Id, ViewCount = map.ViewCount, LikeCount = map.LikeCount });
    }

    [HttpGet("engagement/{mapId:int}")]
    public async Task<ActionResult<MapEngagementDto>> GetEngagement([FromRoute] int mapId, [FromQuery] int? userId, [FromQuery] string? sessionToken)
    {
        if (userId is null && string.IsNullOrWhiteSpace(sessionToken))
            return Unauthorized("Log in to view engagement stats.");

        var user = await ResolveUserAsync(sessionToken, userId);
        if (user is null)
            return Unauthorized("Invalid user.");

        var map = await _context.Maps
            .Where(m => m.Id == mapId && m.UserId == user.Id)
            .Select(m => new MapEngagementDto { MapId = m.Id, ViewCount = m.ViewCount, LikeCount = m.LikeCount })
            .FirstOrDefaultAsync();

        if (map is null)
            return NotFound("Map not found.");

        return Ok(map);
    }

    [HttpPost("publish")]
    public async Task<ActionResult<MapSummaryDto>> PublishMap([FromBody] PublishMapRequest request)
    {
        if (request is null)
            return BadRequest("Publish request is required.");

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
            return Unauthorized("Log in to publish maps.");

        if (request.MapId <= 0)
            return BadRequest("Map id is required.");

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
            return Unauthorized("Invalid user.");

        var map = await _context.Maps.FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);
        if (map is null)
            return NotFound("Map not found.");

        map.IsPublished = true;
        map.PublishedUtc = DateTime.UtcNow;
        await _context.SaveChangesAsync();

        return Ok(new MapSummaryDto { Id = map.Id, Name = map.Name, IsPublished = true });
    }

    [HttpPost("unpublish")]
    public async Task<ActionResult<MapSummaryDto>> UnpublishMap([FromBody] PublishMapRequest request)
    {
        if (request is null)
            return BadRequest("Unpublish request is required.");

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
            return Unauthorized("Log in to unpublish maps.");

        if (request.MapId <= 0)
            return BadRequest("Map id is required.");

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
            return Unauthorized("Invalid user.");

        var map = await _context.Maps.FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);
        if (map is null)
            return NotFound("Map not found.");

        map.IsPublished = false;
        await _context.SaveChangesAsync();

        return Ok(new MapSummaryDto { Id = map.Id, Name = map.Name, IsPublished = false });
    }

    [HttpPost("rename")]
    public async Task<ActionResult<MapSummaryDto>> RenameMap([FromBody] RenameMapRequest request)
    {
        if (request is null)
            return BadRequest("Rename request is required.");

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
            return Unauthorized("Log in to rename maps.");

        if (request.MapId <= 0)
            return BadRequest("Map id is required.");

        var trimmed = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(trimmed))
            return BadRequest("Map name cannot be empty.");

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
            return Unauthorized("Invalid user.");

        var map = await _context.Maps.FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);
        if (map is null)
            return NotFound("Map not found.");

        map.Name = trimmed;
        await _context.SaveChangesAsync();

        return Ok(new MapSummaryDto { Id = map.Id, Name = map.Name });
    }

    [HttpPost("delete")]
    public async Task<ActionResult> DeleteMap([FromBody] DeleteMapRequest request)
    {
        if (request is null)
            return BadRequest("Delete request is required.");

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
            return Unauthorized("Log in to delete maps.");

        if (request.MapId <= 0)
            return BadRequest("Map id is required.");

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
            return Unauthorized("Invalid user.");

        var map = await _context.Maps
            .FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);
        if (map is null)
            return NotFound("Map not found.");

        if (!string.Equals(map.Name, request.ConfirmName?.Trim(), StringComparison.OrdinalIgnoreCase))
            return BadRequest("Map name does not match.");

        // TargetFeatureId uses DeleteBehavior.Restrict, so remove those relationships
        // before the map cascade-deletes its features.
        var featureIdQuery = _context.Features
            .Where(f => f.MapId == map.Id)
            .Select(f => f.Id);
        await _context.FeatureRelationships
            .Where(r => featureIdQuery.Contains(r.TargetFeatureId))
            .ExecuteDeleteAsync();

        _context.Maps.Remove(map);
        await _context.SaveChangesAsync();

        return Ok();
    }

    [HttpPost("edits")]
    public async Task<ActionResult<MapDto>> ApplyEdits([FromBody] MapEditsRequest request)
    {
        if (request is null)
        {
            return BadRequest("Edit payload is required.");
        }

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to save map changes.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var map = await _context.Maps
            .Include(m => m.Features)
            .ThenInclude(feature => feature.Points)
            .Include(m => m.Layers)
            .FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);

        if (map is null)
        {
            return NotFound("Map not found.");
        }

        var originalFeatureIds = map.Features
            .Select(feature => feature.Id)
            .Where(id => id > 0)
            .ToHashSet();

        var deletedTargetIds = new HashSet<int>();
        CollectDeletedIds(request.DeletedTreeIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedHouseIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedCharacterIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedAssetIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedTitleIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedWaterPolygonIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedLandPolygonIds, deletedTargetIds);
        CollectDeletedIds(request.DeletedElevationPolygonIds, deletedTargetIds);

        var hasChanges = false;
        if (request.AreaLayers is not null)
        {
            var normalizedLayers = request.AreaLayers
                .Where(layer => layer is not null)
                .OrderBy(layer => layer.LayerIndex)
                .GroupBy(layer => layer.LayerIndex)
                .Select(group => group.First())
                .ToList();

            map.Layers.Clear();
            foreach (var layer in normalizedLayers)
            {
                map.Layers.Add(new MapLayerEntity
                {
                    LayerKey = layer.LayerKey ?? string.Empty,
                    LayerIndex = layer.LayerIndex,
                    FeatureType = layer.FeatureType ?? string.Empty
                });
            }

            hasChanges = true;
        }
        if (request.AddedTrees is not null && request.AddedTrees.Count > 0)
        {
            foreach (var tree in request.AddedTrees)
            {
                map.Features.Add(CreateTreeFeature(tree));
            }

            hasChanges = true;
        }

        if (request.AddedHouses is not null && request.AddedHouses.Count > 0)
        {
            foreach (var house in request.AddedHouses)
            {
                map.Features.Add(CreateHouseFeature(house));
            }

            hasChanges = true;
        }

        if (request.AddedCharacters is not null && request.AddedCharacters.Count > 0)
        {
            foreach (var character in request.AddedCharacters)
            {
                if (character is null)
                {
                    continue;
                }

                map.Features.Add(CreateCharacterFeature(character));
            }

            hasChanges = true;
        }

        if (request.AddedAssets is not null && request.AddedAssets.Count > 0)
        {
            foreach (var asset in request.AddedAssets)
            {
                if (asset is null || string.IsNullOrWhiteSpace(NormalizeAssetId(asset.AssetType, string.Empty)))
                {
                    continue;
                }

                map.Features.Add(CreateAssetFeature(asset));
            }

            hasChanges = true;
        }

        if (request.AddedTitles is not null && request.AddedTitles.Count > 0)
        {
            foreach (var title in request.AddedTitles)
            {
                if (title is null)
                {
                    continue;
                }

                map.Features.Add(CreateTitleFeature(title));
            }

            hasChanges = true;
        }

        if (request.AddedRelationships is not null && request.AddedRelationships.Count > 0)
        {
            var relationshipsChanged = await ApplyAddedRelationshipsAsync(map, request.AddedRelationships, deletedTargetIds);
            hasChanges = hasChanges || relationshipsChanged;
        }

        if (request.UpdatedRelationships is not null && request.UpdatedRelationships.Count > 0)
        {
            var relationshipsChanged = await ApplyUpdatedRelationshipsAsync(map, request.UpdatedRelationships, deletedTargetIds);
            hasChanges = hasChanges || relationshipsChanged;
        }

        if (request.DeletedRelationshipIds is not null && request.DeletedRelationshipIds.Count > 0)
        {
            var relationshipsChanged = await ApplyDeletedRelationshipsAsync(map, request.DeletedRelationshipIds);
            hasChanges = hasChanges || relationshipsChanged;
        }

        if (request.DeletedTreeIds is not null && request.DeletedTreeIds.Count > 0)
        {
            var deletedSet = request.DeletedTreeIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<TreeFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                if (featuresToRemove.Count > 0)
                {
                    var titleRemovals = map.Features
                        .OfType<TitleFeatureEntity>()
                        .Where(title => title.TargetFeatureId.HasValue
                            && deletedSet.Contains(title.TargetFeatureId.Value))
                        .ToList();
                    foreach (var title in titleRemovals)
                    {
                        map.Features.Remove(title);
                    }

                    hasChanges = true;
                }
                else
                {
                    hasChanges = hasChanges || featuresToRemove.Count > 0;
                }
            }
        }

        if (request.DeletedHouseIds is not null && request.DeletedHouseIds.Count > 0)
        {
            var deletedSet = request.DeletedHouseIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<HouseFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                if (featuresToRemove.Count > 0)
                {
                    var titleRemovals = map.Features
                        .OfType<TitleFeatureEntity>()
                        .Where(title => title.TargetFeatureId.HasValue
                            && deletedSet.Contains(title.TargetFeatureId.Value))
                        .ToList();
                    foreach (var title in titleRemovals)
                    {
                        map.Features.Remove(title);
                    }

                    hasChanges = true;
                }
                else
                {
                    hasChanges = hasChanges || featuresToRemove.Count > 0;
                }
            }
        }

        if (request.DeletedCharacterIds is not null && request.DeletedCharacterIds.Count > 0)
        {
            var deletedSet = request.DeletedCharacterIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<CharacterFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                hasChanges = hasChanges || featuresToRemove.Count > 0;
            }
        }

        if (request.DeletedAssetIds is not null && request.DeletedAssetIds.Count > 0)
        {
            var deletedSet = request.DeletedAssetIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<AssetFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                if (featuresToRemove.Count > 0)
                {
                    var titleRemovals = map.Features
                        .OfType<TitleFeatureEntity>()
                        .Where(title => title.TargetFeatureId.HasValue
                            && deletedSet.Contains(title.TargetFeatureId.Value))
                        .ToList();
                    foreach (var title in titleRemovals)
                    {
                        map.Features.Remove(title);
                    }

                    hasChanges = true;
                }
            }
        }

        if (request.DeletedTitleIds is not null && request.DeletedTitleIds.Count > 0)
        {
            var deletedSet = request.DeletedTitleIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<TitleFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                hasChanges = hasChanges || featuresToRemove.Count > 0;
            }
        }

        if (request.AddedWaterPolygons is not null && request.AddedWaterPolygons.Count > 0)
        {
            foreach (var polygon in request.AddedWaterPolygons)
            {
                map.Features.Add(CreateWaterFeature(polygon));
            }

            hasChanges = true;
        }

        if (request.AddedLandPolygons is not null && request.AddedLandPolygons.Count > 0)
        {
            foreach (var polygon in request.AddedLandPolygons)
            {
                map.Features.Add(CreateLandFeature(polygon));
            }

            hasChanges = true;
        }

        if (request.AddedElevationPolygons is not null && request.AddedElevationPolygons.Count > 0)
        {
            foreach (var polygon in request.AddedElevationPolygons)
            {
                if (polygon?.Points is null || polygon.Points.Count < 3)
                {
                    continue;
                }

                var feature = new ElevationFeatureEntity();
                ApplyElevation(feature, polygon);
                map.Features.Add(feature);
            }

            hasChanges = true;
        }

        if (request.DeletedElevationPolygonIds is not null && request.DeletedElevationPolygonIds.Count > 0)
        {
            var deletedSet = request.DeletedElevationPolygonIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<ElevationFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                hasChanges = hasChanges || featuresToRemove.Count > 0;
            }
        }

        if (request.UpdatedElevationPolygons is not null && request.UpdatedElevationPolygons.Count > 0)
        {
            foreach (var polygon in request.UpdatedElevationPolygons)
            {
                if (polygon is null || polygon.Id <= 0 || polygon.Points is null || polygon.Points.Count < 3)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<ElevationFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == polygon.Id);
                if (feature is null)
                {
                    continue;
                }

                ApplyElevation(feature, polygon);
                hasChanges = true;
            }
        }

        if (request.ElevationDisplay is not null)
        {
            var display = ElevationRules.Normalize(request.ElevationDisplay);
            if (map.ElevationShowWallFaces != display.ShowWallFaces
                || map.ElevationShowHatching != display.ShowHatching
                || map.ElevationShowContours != display.ShowContours
                || map.ElevationShowRimOutline != display.ShowRimOutline
                || map.ElevationContourIntervalMeters != display.ContourIntervalMeters)
            {
                map.ElevationShowWallFaces = display.ShowWallFaces;
                map.ElevationShowHatching = display.ShowHatching;
                map.ElevationShowContours = display.ShowContours;
                map.ElevationShowRimOutline = display.ShowRimOutline;
                map.ElevationContourIntervalMeters = display.ContourIntervalMeters;
                hasChanges = true;
            }
        }

        if (request.DeletedWaterPolygonIds is not null && request.DeletedWaterPolygonIds.Count > 0)
        {
            var deletedSet = request.DeletedWaterPolygonIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<WaterFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                hasChanges = hasChanges || featuresToRemove.Count > 0;
            }
        }

        if (request.DeletedLandPolygonIds is not null && request.DeletedLandPolygonIds.Count > 0)
        {
            var deletedSet = request.DeletedLandPolygonIds
                .Where(id => id > 0)
                .ToHashSet();
            if (deletedSet.Count > 0)
            {
                var featuresToRemove = map.Features
                    .OfType<LandFeatureEntity>()
                    .Where(feature => deletedSet.Contains(feature.Id))
                    .ToList();
                foreach (var feature in featuresToRemove)
                {
                    map.Features.Remove(feature);
                }

                hasChanges = hasChanges || featuresToRemove.Count > 0;
            }
        }

        if (request.UpdatedTrees is not null && request.UpdatedTrees.Count > 0)
        {
            foreach (var tree in request.UpdatedTrees)
            {
                if (tree is null || tree.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<TreeFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == tree.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.TreeType = NormalizeAssetId(tree.TreeType, DefaultTreeStyle);
                feature.ZIndex = tree.LayerIndex;
                feature.Size = NormalizePointSize(tree.Size);
                ApplyPlacement(feature, tree.AssetVersion, tree.Rotation, tree.MirrorX, tree.Seed);
                feature.Points.Clear();
                feature.Points.Add(new FeaturePointEntity
                {
                    X = tree.X,
                    Y = tree.Y,
                    SortOrder = 0
                });

                hasChanges = true;
            }
        }

        if (request.UpdatedHouses is not null && request.UpdatedHouses.Count > 0)
        {
            foreach (var house in request.UpdatedHouses)
            {
                if (house is null || house.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<HouseFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == house.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.HouseType = NormalizeAssetId(house.HouseType, DefaultHouseStyle);
                feature.ZIndex = house.LayerIndex;
                feature.Size = NormalizePointSize(house.Size);
                ApplyPlacement(feature, house.AssetVersion, house.Rotation, house.MirrorX, house.Seed);
                feature.Points.Clear();
                feature.Points.Add(new FeaturePointEntity
                {
                    X = house.X,
                    Y = house.Y,
                    SortOrder = 0
                });

                hasChanges = true;
            }
        }

        if (request.UpdatedCharacters is not null && request.UpdatedCharacters.Count > 0)
        {
            foreach (var character in request.UpdatedCharacters)
            {
                if (character is null || character.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<CharacterFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == character.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.CharacterType = NormalizeAssetId(character.CharacterType, DefaultCharacterStyle);
                feature.AssetVersion = Math.Max(0, character.AssetVersion);
                feature.Name = NormalizeCharacterText(character.Name);
                feature.Background = NormalizeCharacterText(character.Background);
                feature.Occupation = NormalizeCharacterText(character.Occupation);
                feature.Personality = NormalizeCharacterText(character.Personality);
                feature.ZIndex = character.LayerIndex;
                feature.Points.Clear();
                feature.Points.Add(new FeaturePointEntity
                {
                    X = character.X,
                    Y = character.Y,
                    SortOrder = 0
                });

                hasChanges = true;
            }
        }

        if (request.UpdatedAssets is not null && request.UpdatedAssets.Count > 0)
        {
            foreach (var asset in request.UpdatedAssets)
            {
                if (asset is null || asset.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<AssetFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == asset.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.AssetType = NormalizeAssetId(asset.AssetType, feature.AssetType);
                feature.Style = NormalizeAssetId(asset.Style, feature.Style);
                feature.Variant = NormalizeAssetId(asset.Variant, DefaultVariant);
                feature.ZIndex = asset.LayerIndex;
                feature.Size = NormalizePointSize(asset.Size);
                ApplyPlacement(feature, asset.AssetVersion, asset.Rotation, asset.MirrorX, asset.Seed);
                feature.Points.Clear();
                feature.Points.Add(new FeaturePointEntity
                {
                    X = asset.X,
                    Y = asset.Y,
                    SortOrder = 0
                });

                hasChanges = true;
            }
        }

        if (request.UpdatedTitles is not null && request.UpdatedTitles.Count > 0)
        {
            foreach (var title in request.UpdatedTitles)
            {
                if (title is null || title.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<TitleFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == title.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.Name = NormalizeTitleName(title.Name);
                feature.Description = string.IsNullOrWhiteSpace(title.Description) ? null : title.Description.Trim();
                feature.Size = NormalizeTitleSize(title.Size);

                if (!feature.TargetFeatureId.HasValue)
                {
                    feature.Points.Clear();
                    if (title.Points is not null && title.Points.Count >= 3)
                    {
                        for (var i = 0; i < title.Points.Count; i += 1)
                        {
                            var point = title.Points[i];
                            feature.Points.Add(new FeaturePointEntity
                            {
                                X = point.X,
                                Y = point.Y,
                                SortOrder = i
                            });
                        }
                    }
                    else
                    {
                        feature.Points.Add(new FeaturePointEntity
                        {
                            X = title.X,
                            Y = title.Y,
                            SortOrder = 0
                        });
                    }
                }

                hasChanges = true;
            }
        }

        if (request.UpdatedWaterPolygons is not null && request.UpdatedWaterPolygons.Count > 0)
        {
            foreach (var polygon in request.UpdatedWaterPolygons)
            {
                if (polygon is null || polygon.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<WaterFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == polygon.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.ZIndex = polygon.LayerIndex;
                feature.Points.Clear();
                if (polygon.Points is not null)
                {
                    for (var i = 0; i < polygon.Points.Count; i += 1)
                    {
                        var point = polygon.Points[i];
                        feature.Points.Add(new FeaturePointEntity
                        {
                            X = point.X,
                            Y = point.Y,
                            SortOrder = i
                        });
                    }
                }

                hasChanges = true;
            }
        }

        if (request.UpdatedLandPolygons is not null && request.UpdatedLandPolygons.Count > 0)
        {
            foreach (var polygon in request.UpdatedLandPolygons)
            {
                if (polygon is null || polygon.Id <= 0)
                {
                    continue;
                }

                var feature = map.Features
                    .OfType<LandFeatureEntity>()
                    .FirstOrDefault(existing => existing.Id == polygon.Id);
                if (feature is null)
                {
                    continue;
                }

                feature.ZIndex = polygon.LayerIndex;
                feature.LandType = ParseLandStyle(polygon.Style);
                feature.Points.Clear();
                if (polygon.Points is not null)
                {
                    for (var i = 0; i < polygon.Points.Count; i += 1)
                    {
                        var point = polygon.Points[i];
                        feature.Points.Add(new FeaturePointEntity
                        {
                            X = point.X,
                            Y = point.Y,
                            SortOrder = i
                        });
                    }
                }

                hasChanges = true;
            }
        }

        if (deletedTargetIds.Count > 0)
        {
            var mapFeatureIds = map.Features
                .Select(feature => feature.Id)
                .Where(id => id > 0)
                .ToHashSet();
            var removalTargets = deletedTargetIds
                .Where(id => originalFeatureIds.Contains(id) && !mapFeatureIds.Contains(id))
                .ToHashSet();

            if (removalTargets.Count > 0)
            {
                var removedRelationships = await RemoveRelationshipsForTargetsAsync(removalTargets);
                hasChanges = hasChanges || removedRelationships;
            }
        }

        if (request.BackgroundColor is not null && request.BackgroundColor != map.BackgroundColor)
        {
            map.BackgroundColor = request.BackgroundColor;
            hasChanges = true;
        }

        if (request.ShowGrid.HasValue && request.ShowGrid.Value != map.ShowGrid)
        {
            map.ShowGrid = request.ShowGrid.Value;
            hasChanges = true;
        }

        if (request.MapStyle is not null && request.MapStyle != map.MapStyle)
        {
            map.MapStyle = request.MapStyle;
            hasChanges = true;
        }

        // Map size is in meters (see MapScale).
        const float minMapSize = MapScale.MinMapSizeMeters;
        const float maxMapSize = MapScale.MaxMapSizeMeters;

        if (request.Width.HasValue && request.Width.Value >= minMapSize && request.Width.Value <= maxMapSize && request.Width.Value != map.Width)
        {
            map.Width = request.Width.Value;
            hasChanges = true;
        }

        if (request.Height.HasValue && request.Height.Value >= minMapSize && request.Height.Value <= maxMapSize && request.Height.Value != map.Height)
        {
            map.Height = request.Height.Value;
            hasChanges = true;
        }

        if (hasChanges)
        {
            await _context.SaveChangesAsync();
        }

        var relationships = await LoadRelationshipsAsync(map);
        return Ok(ToDto(map, relationships));
    }

    [HttpPost("tree-positions")]
    public async Task<ActionResult> SaveTreeNodePositions([FromBody] SaveTreeNodePositionsRequest request)
    {
        if (request is null)
        {
            return BadRequest("Request is required.");
        }

        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to save tree positions.");
        }

        if (request.MapId <= 0)
        {
            return BadRequest("Map id is required.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        var mapExists = await _context.Maps
            .AnyAsync(m => m.Id == request.MapId && m.UserId == user.Id);

        if (!mapExists)
        {
            return NotFound("Map not found.");
        }

        if (request.ClearAll)
        {
            var existing = await _context.TreeNodePositions
                .Where(p => p.MapId == request.MapId)
                .ToListAsync();
            _context.TreeNodePositions.RemoveRange(existing);
        }

        if (request.Positions is not null && request.Positions.Count > 0)
        {
            var incoming = request.Positions
                .Where(p => !string.IsNullOrWhiteSpace(p.FeatureType) && p.FeatureId > 0)
                .ToList();

            if (!request.ClearAll && incoming.Count > 0)
            {
                var featureIds = incoming.Select(p => p.FeatureId).ToList();
                var featureTypes = incoming.Select(p => p.FeatureType).Distinct().ToList();
                var existing = await _context.TreeNodePositions
                    .Where(p => p.MapId == request.MapId
                        && featureIds.Contains(p.FeatureId)
                        && featureTypes.Contains(p.FeatureType))
                    .ToListAsync();
                _context.TreeNodePositions.RemoveRange(existing);
            }

            foreach (var pos in incoming)
            {
                _context.TreeNodePositions.Add(new TreeNodePositionEntity
                {
                    MapId = request.MapId,
                    FeatureId = pos.FeatureId,
                    FeatureType = pos.FeatureType,
                    X = pos.X,
                    Y = pos.Y
                });
            }
        }

        await _context.SaveChangesAsync();
        return Ok();
    }

    [HttpPost("tree")]
    public async Task<ActionResult<MapDto>> AddTree([FromBody] AddTreeRequest request)
    {
        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to save map changes.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        if (request.Tree is null)
        {
            return BadRequest("Tree data is required.");
        }

        var map = await _context.Maps
            .Include(m => m.Features)
            .ThenInclude(feature => feature.Points)
            .FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);

        if (map is null)
        {
            return NotFound("Map not found.");
        }

        map.Features.Add(CreateTreeFeature(request.Tree));

        await _context.SaveChangesAsync();
        var relationships = await LoadRelationshipsAsync(map);
        return Ok(ToDto(map, relationships));
    }

    [HttpPost("house")]
    public async Task<ActionResult<MapDto>> AddHouse([FromBody] AddHouseRequest request)
    {
        if (request.UserId is null && string.IsNullOrWhiteSpace(request.SessionToken))
        {
            return Unauthorized("Log in to save map changes.");
        }

        var user = await ResolveUserAsync(request.SessionToken, request.UserId);
        if (user is null)
        {
            return Unauthorized("Invalid user.");
        }

        if (request.House is null)
        {
            return BadRequest("House data is required.");
        }

        var map = await _context.Maps
            .Include(m => m.Features)
            .ThenInclude(feature => feature.Points)
            .FirstOrDefaultAsync(m => m.Id == request.MapId && m.UserId == user.Id);

        if (map is null)
        {
            return NotFound("Map not found.");
        }

        map.Features.Add(CreateHouseFeature(request.House));

        await _context.SaveChangesAsync();
        var relationships = await LoadRelationshipsAsync(map);
        return Ok(ToDto(map, relationships));
    }

    private static TreeFeatureEntity CreateTreeFeature(TreeFeatureDto tree)
    {
        var feature = new TreeFeatureEntity
        {
            TreeType = NormalizeAssetId(tree.TreeType, DefaultTreeStyle),
            ZIndex = tree.LayerIndex,
            Size = NormalizePointSize(tree.Size),
            Points =
            {
                new FeaturePointEntity
                {
                    X = tree.X,
                    Y = tree.Y,
                    SortOrder = 0
                }
            }
        };
        ApplyPlacement(feature, tree.AssetVersion, tree.Rotation, tree.MirrorX, tree.Seed);
        return feature;
    }

    private static HouseFeatureEntity CreateHouseFeature(HouseFeatureDto house)
    {
        var feature = new HouseFeatureEntity
        {
            HouseType = NormalizeAssetId(house.HouseType, DefaultHouseStyle),
            ZIndex = house.LayerIndex,
            Size = NormalizePointSize(house.Size),
            Points =
            {
                new FeaturePointEntity
                {
                    X = house.X,
                    Y = house.Y,
                    SortOrder = 0
                }
            }
        };
        ApplyPlacement(feature, house.AssetVersion, house.Rotation, house.MirrorX, house.Seed);
        return feature;
    }

    private static AssetFeatureEntity CreateAssetFeature(AssetFeatureDto asset)
    {
        var feature = new AssetFeatureEntity
        {
            AssetType = NormalizeAssetId(asset.AssetType, string.Empty),
            Style = NormalizeAssetId(asset.Style, string.Empty),
            Variant = NormalizeAssetId(asset.Variant, DefaultVariant),
            ZIndex = asset.LayerIndex,
            Size = NormalizePointSize(asset.Size),
            Points =
            {
                new FeaturePointEntity
                {
                    X = asset.X,
                    Y = asset.Y,
                    SortOrder = 0
                }
            }
        };
        ApplyPlacement(feature, asset.AssetVersion, asset.Rotation, asset.MirrorX, asset.Seed);
        return feature;
    }

    private static CharacterFeatureEntity CreateCharacterFeature(CharacterFeatureDto character)
    {
        return new CharacterFeatureEntity
        {
            CharacterType = NormalizeAssetId(character.CharacterType, DefaultCharacterStyle),
            AssetVersion = Math.Max(0, character.AssetVersion),
            Name = NormalizeCharacterText(character.Name),
            Background = NormalizeCharacterText(character.Background),
            Occupation = NormalizeCharacterText(character.Occupation),
            Personality = NormalizeCharacterText(character.Personality),
            ZIndex = character.LayerIndex,
            Points =
            {
                new FeaturePointEntity
                {
                    X = character.X,
                    Y = character.Y,
                    SortOrder = 0
                }
            }
        };
    }

    private static TitleFeatureEntity CreateTitleFeature(TitleFeatureDto title)
    {
        var name = NormalizeTitleName(title.Name);
        var description = string.IsNullOrWhiteSpace(title.Description) ? null : title.Description.Trim();

        var targetId = title.TargetFeatureId.HasValue && title.TargetFeatureId.Value > 0
            ? title.TargetFeatureId
            : null;

        var feature = new TitleFeatureEntity
        {
            Name = name,
            Description = description,
            TargetFeatureId = targetId,
            Size = NormalizeTitleSize(title.Size),
            ZIndex = 0
        };

        if (title.Points is not null && title.Points.Count >= 3)
        {
            for (var i = 0; i < title.Points.Count; i += 1)
            {
                var point = title.Points[i];
                feature.Points.Add(new FeaturePointEntity
                {
                    X = point.X,
                    Y = point.Y,
                    SortOrder = i
                });
            }
        }
        else
        {
            feature.Points.Add(new FeaturePointEntity
            {
                X = title.X,
                Y = title.Y,
                SortOrder = 0
            });
        }

        return feature;
    }

    private static WaterFeatureEntity CreateWaterFeature(AreaPolygonDto polygon)
    {
        var feature = new WaterFeatureEntity
        {
            WaterType = WaterType.Lake,
            ZIndex = polygon?.LayerIndex ?? 0,
            UseCurves = polygon?.UseCurves ?? true
        };

        if (polygon?.Points is not null)
        {
            for (var i = 0; i < polygon.Points.Count; i += 1)
            {
                var point = polygon.Points[i];
                feature.Points.Add(new FeaturePointEntity
                {
                    X = point.X,
                    Y = point.Y,
                    SortOrder = i
                });
            }
        }

        return feature;
    }

    private static string ParseLandStyle(string? style) => NormalizeAssetId(style, DefaultLandStyle);

    private static LandFeatureEntity CreateLandFeature(AreaPolygonDto polygon)
    {
        var feature = new LandFeatureEntity
        {
            LandType = ParseLandStyle(polygon?.Style),
            ElevationType = ElevationType.Low,
            ZIndex = polygon?.LayerIndex ?? 0
        };

        if (polygon?.Points is not null)
        {
            for (var i = 0; i < polygon.Points.Count; i += 1)
            {
                var point = polygon.Points[i];
                feature.Points.Add(new FeaturePointEntity
                {
                    X = point.X,
                    Y = point.Y,
                    SortOrder = i
                });
            }
        }

        return feature;
    }

    // Copies an elevation region from the client, clamped to ElevationRules. The region's nesting
    // and overlap rules are checked by the editor (ElevationModel.Validate) before it saves.
    private static void ApplyElevation(ElevationFeatureEntity feature, AreaPolygonDto polygon)
    {
        var points = polygon.Points.Take(ElevationRules.MaxPoints).ToList();
        var settings = ElevationRules.Normalize(polygon.Elevation, points.Count);
        feature.ZIndex = polygon.LayerIndex;
        feature.HeightMeters = settings.HeightMeters;
        feature.SlopeAngle = settings.SlopeAngle;
        feature.WallStyle = settings.WallStyle is null ? null : NormalizeAssetId(settings.WallStyle, string.Empty);
        if (string.IsNullOrEmpty(feature.WallStyle))
        {
            feature.WallStyle = null;
        }
        feature.ShowWallFaces = settings.ShowWallFaces;
        feature.ShowHatching = settings.ShowHatching;
        feature.ShowContours = settings.ShowContours;
        feature.ShowRimOutline = settings.ShowRimOutline;
        feature.ContourIntervalMeters = settings.ContourIntervalMeters;
        feature.Points.Clear();
        for (var i = 0; i < points.Count; i += 1)
        {
            feature.Points.Add(new FeaturePointEntity
            {
                X = points[i].X,
                Y = points[i].Y,
                SortOrder = i,
                SlopeAngle = settings.VertexSlopeAngles[i]
            });
        }
    }

    private static MapDto ToDto(
        MapEntity map,
        IReadOnlyList<FeatureRelationshipEntity>? relationships,
        IReadOnlyList<TreeNodePositionEntity>? treeNodePositions = null)
    {
        var featureLookup = map.Features
            .Where(feature => feature.Id > 0)
            .ToDictionary(feature => feature.Id);

        var waterPolygons = map.Features
            .OfType<WaterFeatureEntity>()
            .Select(feature => new AreaPolygonDto
            {
                Id = feature.Id,
                FeatureType = "Water",
                LayerIndex = feature.ZIndex,
                UseCurves = feature.UseCurves,
                Points = feature.Points
                    .OrderBy(point => point.SortOrder)
                    .Select(point => new MapPointDto
                    {
                        X = point.X,
                        Y = point.Y
                    })
                    .ToList()
            })
            .ToList();

        var landPolygons = map.Features
            .OfType<LandFeatureEntity>()
            .Select(feature => new AreaPolygonDto
            {
                Id = feature.Id,
                FeatureType = "Land",
                LayerIndex = feature.ZIndex,
                Style = feature.LandType,
                Points = feature.Points
                    .OrderBy(point => point.SortOrder)
                    .Select(point => new MapPointDto
                    {
                        X = point.X,
                        Y = point.Y
                    })
                    .ToList()
            })
            .ToList();

        var elevationPolygons = map.Features
            .OfType<ElevationFeatureEntity>()
            .Select(feature =>
            {
                var orderedPoints = feature.Points.OrderBy(point => point.SortOrder).ToList();
                return new AreaPolygonDto
                {
                    Id = feature.Id,
                    FeatureType = ElevationRules.FeatureType,
                    LayerIndex = feature.ZIndex,
                    UseCurves = false,
                    Points = orderedPoints
                        .Select(point => new MapPointDto { X = point.X, Y = point.Y })
                        .ToList(),
                    Elevation = ElevationRules.Normalize(new ElevationDto
                    {
                        HeightMeters = feature.HeightMeters,
                        SlopeAngle = feature.SlopeAngle,
                        VertexSlopeAngles = orderedPoints.Select(point => point.SlopeAngle).ToList(),
                        WallStyle = feature.WallStyle,
                        ShowWallFaces = feature.ShowWallFaces,
                        ShowHatching = feature.ShowHatching,
                        ShowContours = feature.ShowContours,
                        ShowRimOutline = feature.ShowRimOutline,
                        ContourIntervalMeters = feature.ContourIntervalMeters
                    }, orderedPoints.Count)
                };
            })
            .ToList();

        var areaPolygons = waterPolygons.Concat(landPolygons).Concat(elevationPolygons).ToList();

        var areaLayers = areaPolygons
            .GroupBy(polygon => new { polygon.FeatureType, polygon.LayerIndex })
            .OrderBy(group => group.Key.LayerIndex)
            .Select(group => new AreaLayerDto
            {
                LayerKey = $"{group.Key.FeatureType?.ToLowerInvariant() ?? "area"}-{group.Key.LayerIndex}",
                LayerIndex = group.Key.LayerIndex,
                FeatureType = group.Key.FeatureType ?? string.Empty
            })
            .ToList();

        var persistedLayers = map.Layers is null || map.Layers.Count == 0
            ? areaLayers
            : map.Layers
                .OrderBy(layer => layer.LayerIndex)
                .Select(layer => new AreaLayerDto
                {
                    LayerKey = layer.LayerKey,
                    LayerIndex = layer.LayerIndex,
                    FeatureType = layer.FeatureType
                })
                .ToList();

        var titles = map.Features
            .OfType<TitleFeatureEntity>()
            .Select(title =>
            {
                var orderedPoints = title.Points
                    .OrderBy(p => p.SortOrder)
                    .ToList();
                var point = orderedPoints.FirstOrDefault();
                var targetPoint = title.TargetFeatureId.HasValue
                    ? map.Features.FirstOrDefault(feature => feature.Id == title.TargetFeatureId.Value)?
                        .Points.OrderBy(p => p.SortOrder).FirstOrDefault()
                    : null;
                var anchor = targetPoint ?? (orderedPoints.Count >= 3
                    ? GetPolygonCentroid(orderedPoints)
                    : point);
                var mappedPoints = orderedPoints
                    .Select(p => new MapPointDto { X = p.X, Y = p.Y })
                    .ToList();

                return new TitleFeatureDto
                {
                    Id = title.Id,
                    Name = title.Name,
                    Description = title.Description,
                    TargetFeatureId = title.TargetFeatureId,
                    Size = NormalizeTitleSize(title.Size),
                    X = anchor?.X ?? 0f,
                    Y = anchor?.Y ?? 0f,
                    Points = mappedPoints
                };
            })
            .ToList();

        var relationshipsBySource = relationships is null
            ? new Dictionary<int, List<FeatureRelationshipEntity>>()
            : relationships
                .GroupBy(relationship => relationship.SourceCharacterId)
                .ToDictionary(group => group.Key, group => group.OrderBy(r => r.Id).ToList());

        return new MapDto
        {
            Id = map.Id,
            Name = map.Name,
            BackgroundColor = map.BackgroundColor,
            ShowGrid = map.ShowGrid,
            MapStyle = map.MapStyle,
            ElevationDisplay = ElevationRules.Normalize(new ElevationDisplayDto
            {
                ShowWallFaces = map.ElevationShowWallFaces,
                ShowHatching = map.ElevationShowHatching,
                ShowContours = map.ElevationShowContours,
                ShowRimOutline = map.ElevationShowRimOutline,
                ContourIntervalMeters = map.ElevationContourIntervalMeters
            }),
            Width = map.Width > 0 ? map.Width : MapScale.DefaultMapWidthMeters,
            Height = map.Height > 0 ? map.Height : MapScale.DefaultMapHeightMeters,
            Trees = map.Features
                .OfType<TreeFeatureEntity>()
                .Select(tree =>
                {
                    var point = tree.Points.OrderBy(p => p.SortOrder).FirstOrDefault();
                    return new TreeFeatureDto
                    {
                        Id = tree.Id,
                        X = point?.X ?? 0f,
                        Y = point?.Y ?? 0f,
                        TreeType = tree.TreeType,
                        LayerIndex = tree.ZIndex,
                        Size = NormalizePointSize(tree.Size),
                        AssetVersion = tree.AssetVersion,
                        Rotation = tree.Rotation,
                        MirrorX = tree.MirrorX,
                        Seed = tree.Seed
                    };
                })
                .ToList(),
            Houses = map.Features
                .OfType<HouseFeatureEntity>()
                .Select(house =>
                {
                    var point = house.Points.OrderBy(p => p.SortOrder).FirstOrDefault();
                    return new HouseFeatureDto
                    {
                        Id = house.Id,
                        X = point?.X ?? 0f,
                        Y = point?.Y ?? 0f,
                        HouseType = house.HouseType,
                        LayerIndex = house.ZIndex,
                        Size = NormalizePointSize(house.Size),
                        AssetVersion = house.AssetVersion,
                        Rotation = house.Rotation,
                        MirrorX = house.MirrorX,
                        Seed = house.Seed
                    };
                })
                .ToList(),
            Assets = map.Features
                .OfType<AssetFeatureEntity>()
                .Select(asset =>
                {
                    var point = asset.Points.OrderBy(p => p.SortOrder).FirstOrDefault();
                    return new AssetFeatureDto
                    {
                        Id = asset.Id,
                        X = point?.X ?? 0f,
                        Y = point?.Y ?? 0f,
                        AssetType = asset.AssetType,
                        Style = asset.Style,
                        Variant = asset.Variant,
                        AssetVersion = asset.AssetVersion,
                        LayerIndex = asset.ZIndex,
                        Size = NormalizePointSize(asset.Size),
                        Rotation = asset.Rotation,
                        MirrorX = asset.MirrorX,
                        Seed = asset.Seed
                    };
                })
                .ToList(),
            Characters = map.Features
                .OfType<CharacterFeatureEntity>()
                .Select(character =>
                {
                    var point = character.Points.OrderBy(p => p.SortOrder).FirstOrDefault();
                    relationshipsBySource.TryGetValue(character.Id, out var characterRelationships);
                    var mappedRelationships = characterRelationships is null
                        ? new List<CharacterRelationshipDto>()
                        : characterRelationships
                            .Select(relationship =>
                            {
                                if (!featureLookup.TryGetValue(relationship.TargetFeatureId, out var targetFeature))
                                {
                                    return null;
                                }

                                var targetType = GetFeatureTypeKey(targetFeature);
                                if (targetType == "Title")
                                {
                                    return null;
                                }

                                return new CharacterRelationshipDto
                                {
                                    Id = relationship.Id,
                                    TargetFeatureId = relationship.TargetFeatureId,
                                    TargetFeatureType = targetType,
                                    RelationshipTypes = DeserializeRelationshipTypes(relationship.RelationshipType),
                                    Description = relationship.Description ?? string.Empty
                                };
                            })
                            .Where(relationship => relationship is not null)
                            .Select(relationship => relationship!)
                            .ToList();

                    return new CharacterFeatureDto
                    {
                        Id = character.Id,
                        X = point?.X ?? 0f,
                        Y = point?.Y ?? 0f,
                        CharacterType = character.CharacterType,
                        AssetVersion = character.AssetVersion,
                        Name = character.Name,
                        Background = character.Background,
                        Occupation = character.Occupation,
                        Personality = character.Personality,
                        LayerIndex = character.ZIndex,
                        Relationships = mappedRelationships
                    };
                })
                .ToList(),
            Titles = titles,
            AreaLayers = persistedLayers,
            AreaPolygons = areaPolygons,
            TreeNodePositions = treeNodePositions is null
                ? new List<TreeNodePositionDto>()
                : treeNodePositions
                    .Select(p => new TreeNodePositionDto
                    {
                        FeatureId = p.FeatureId,
                        FeatureType = p.FeatureType,
                        X = p.X,
                        Y = p.Y
                    })
                    .ToList()
        };
    }

    private static string NormalizeTitleName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return "Untitled";
        }

        var trimmed = name.Trim();
        return trimmed.Length <= TitleNameMaxLength ? trimmed : trimmed[..TitleNameMaxLength];
    }

    private static string NormalizeCharacterText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= CharacterFieldMaxLength ? trimmed : trimmed[..CharacterFieldMaxLength];
    }

    private static float NormalizeTitleSize(float size)
    {
        if (!float.IsFinite(size))
        {
            return 1f;
        }

        if (size < TitleSizeMin)
        {
            return TitleSizeMin;
        }

        if (size > TitleSizeMax)
        {
            return TitleSizeMax;
        }

        return size;
    }

    private static FeaturePointEntity? GetPolygonCentroid(IReadOnlyList<FeaturePointEntity> points)
    {
        if (points is null || points.Count == 0)
        {
            return null;
        }

        if (points.Count == 1)
        {
            return points[0];
        }

        float area = 0f;
        float cx = 0f;
        float cy = 0f;

        for (var i = 0; i < points.Count; i += 1)
        {
            var j = (i + 1) % points.Count;
            var p1 = points[i];
            var p2 = points[j];
            var cross = (p1.X * p2.Y) - (p2.X * p1.Y);
            area += cross;
            cx += (p1.X + p2.X) * cross;
            cy += (p1.Y + p2.Y) * cross;
        }

        area *= 0.5f;
        if (MathF.Abs(area) < 0.001f)
        {
            var avgX = points.Average(point => point.X);
            var avgY = points.Average(point => point.Y);
            return new FeaturePointEntity { X = avgX, Y = avgY };
        }

        var factor = 1f / (6f * area);
        return new FeaturePointEntity { X = cx * factor, Y = cy * factor };
    }

    private const string DefaultTreeStyle = "oak";
    private const string DefaultHouseStyle = "cottage";
    private const string DefaultCharacterStyle = "villager";
    private const string DefaultLandStyle = "plains";
    private const string DefaultVariant = "default";
    private const int AssetIdMaxLength = 64;

    // Asset-registry ids are lowercase kebab-case ("Stone Farmhouse" -> "stone-farmhouse"). Any id is
    // accepted: the registry, not the server, decides which styles exist, so new art needs no server change.
    private static string NormalizeAssetId(string? value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        var builder = new System.Text.StringBuilder(value.Length);
        var pendingDash = false;
        foreach (var c in value.Trim().ToLowerInvariant())
        {
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'))
            {
                if (pendingDash && builder.Length > 0)
                {
                    builder.Append('-');
                }
                builder.Append(c);
                pendingDash = false;
            }
            else
            {
                pendingDash = true;
            }
        }

        var id = builder.ToString();
        if (id.Length > AssetIdMaxLength)
        {
            id = id[..AssetIdMaxLength].TrimEnd('-');
        }

        return id.Length == 0 ? fallback : id;
    }

    private static void ApplyPlacement(PointFeatureEntity feature, int assetVersion, float rotation, bool mirrorX, int seed)
    {
        feature.AssetVersion = Math.Max(0, assetVersion);
        feature.Rotation = float.IsFinite(rotation) ? ((rotation % 360f) + 360f) % 360f : 0f;
        feature.MirrorX = mirrorX;
        feature.Seed = seed;
    }

    private static float NormalizePointSize(float size)
    {
        if (!float.IsFinite(size) || size <= 0f)
        {
            return 1f;
        }

        return size;
    }

    private async Task<UserEntity?> ResolveUserAsync(string? sessionToken, int? userId)
    {
        if (!string.IsNullOrWhiteSpace(sessionToken))
        {
            var now = DateTime.UtcNow;
            var session = await _context.Sessions
                .FirstOrDefaultAsync(existing => existing.Token == sessionToken);
            if (session is null)
            {
                return null;
            }

            if (session.ExpiresUtc.HasValue && session.ExpiresUtc.Value <= now)
            {
                _context.Sessions.Remove(session);
                await _context.SaveChangesAsync();
                return null;
            }

            var sessionUser = await _context.Users
                .FirstOrDefaultAsync(user => user.Id == session.UserId);
            if (sessionUser is null)
            {
                _context.Sessions.Remove(session);
                await _context.SaveChangesAsync();
                return null;
            }

            // A token must belong to the user the request claims to be (when it names one).
            if (userId.HasValue && userId.Value != sessionUser.Id)
            {
                return null;
            }

            return sessionUser;
        }

        // No token, no user: a bare userId is never trusted.
        return null;
    }

    private static void CollectDeletedIds(List<int>? values, HashSet<int> target)
    {
        if (values is null || values.Count == 0)
        {
            return;
        }

        foreach (var value in values)
        {
            if (value > 0)
            {
                target.Add(value);
            }
        }
    }

    private async Task<List<FeatureRelationshipEntity>> LoadRelationshipsAsync(MapEntity map)
    {
        var characterIds = map.Features
            .OfType<CharacterFeatureEntity>()
            .Select(character => character.Id)
            .Where(id => id > 0)
            .ToList();

        if (characterIds.Count == 0)
        {
            return new List<FeatureRelationshipEntity>();
        }

        var featureIds = map.Features
            .Select(feature => feature.Id)
            .Where(id => id > 0)
            .ToHashSet();

        var relationships = await _context.FeatureRelationships
            .Where(relationship => characterIds.Contains(relationship.SourceCharacterId)
                && featureIds.Contains(relationship.TargetFeatureId))
            .ToListAsync();

        return relationships;
    }

    private async Task<List<TreeNodePositionEntity>> LoadTreeNodePositionsAsync(int mapId)
    {
        return await _context.TreeNodePositions
            .Where(p => p.MapId == mapId)
            .ToListAsync();
    }

    private async Task<bool> ApplyAddedRelationshipsAsync(
        MapEntity map,
        IReadOnlyList<AddCharacterRelationshipDto> relationships,
        HashSet<int> deletedTargetIds)
    {
        if (relationships is null || relationships.Count == 0)
        {
            return false;
        }

        var characterLookup = map.Features
            .OfType<CharacterFeatureEntity>()
            .Where(character => character.Id > 0)
            .ToDictionary(character => character.Id);

        if (characterLookup.Count == 0)
        {
            return false;
        }

        var featureLookup = map.Features
            .Where(feature => feature.Id > 0)
            .ToDictionary(feature => feature.Id);

        var existingRelationships = await _context.FeatureRelationships
            .Where(relationship => characterLookup.Keys.Contains(relationship.SourceCharacterId))
            .ToListAsync();

        var relationshipLookup = existingRelationships
            .GroupBy(relationship => (relationship.SourceCharacterId, relationship.TargetFeatureId))
            .ToDictionary(group => group.Key, group => group.First());

        var changed = false;

        foreach (var request in relationships)
        {
            if (request is null)
            {
                continue;
            }

            if (request.SourceCharacterId <= 0 || request.TargetFeatureId <= 0)
            {
                continue;
            }

            if (deletedTargetIds.Contains(request.SourceCharacterId) || deletedTargetIds.Contains(request.TargetFeatureId))
            {
                continue;
            }

            if (!characterLookup.ContainsKey(request.SourceCharacterId))
            {
                continue;
            }

            if (!featureLookup.TryGetValue(request.TargetFeatureId, out var targetFeature))
            {
                continue;
            }

            if (targetFeature is TitleFeatureEntity)
            {
                continue;
            }

            var types = NormalizeRelationshipTypes(request.RelationshipTypes);
            if (types.Count == 0)
            {
                continue;
            }

            var description = NormalizeRelationshipDescription(request.Description);
            changed = ApplyRelationshipUpsert(relationshipLookup, request.SourceCharacterId, request.TargetFeatureId, types, description) || changed;

            if (request.CreateReciprocal && targetFeature is CharacterFeatureEntity)
            {
                var reciprocalTypes = NormalizeRelationshipTypes(request.ReciprocalRelationshipTypes ?? types);
                if (reciprocalTypes.Count == 0)
                {
                    continue;
                }

                var reciprocalDescription = string.IsNullOrWhiteSpace(request.ReciprocalDescription)
                    ? description
                    : NormalizeRelationshipDescription(request.ReciprocalDescription);

                changed = ApplyRelationshipUpsert(relationshipLookup, request.TargetFeatureId, request.SourceCharacterId, reciprocalTypes, reciprocalDescription) || changed;
            }
        }

        return changed;
    }

    private async Task<bool> ApplyUpdatedRelationshipsAsync(
        MapEntity map,
        IReadOnlyList<UpdateCharacterRelationshipDto> relationships,
        HashSet<int> deletedTargetIds)
    {
        if (relationships is null || relationships.Count == 0)
        {
            return false;
        }

        var characterIds = map.Features
            .OfType<CharacterFeatureEntity>()
            .Where(character => character.Id > 0)
            .Select(character => character.Id)
            .ToHashSet();

        if (characterIds.Count == 0)
        {
            return false;
        }

        var featureLookup = map.Features
            .Where(feature => feature.Id > 0)
            .ToDictionary(feature => feature.Id);

        var relationshipIds = relationships
            .Where(relationship => relationship is not null)
            .Select(relationship => relationship.Id)
            .Where(id => id > 0)
            .Distinct()
            .ToList();

        if (relationshipIds.Count == 0)
        {
            return false;
        }

        var existingRelationships = await _context.FeatureRelationships
            .Where(relationship => relationshipIds.Contains(relationship.Id))
            .ToDictionaryAsync(relationship => relationship.Id);

        var changed = false;

        foreach (var request in relationships)
        {
            if (request is null)
            {
                continue;
            }

            if (request.Id <= 0 || request.SourceCharacterId <= 0 || request.TargetFeatureId <= 0)
            {
                continue;
            }

            if (deletedTargetIds.Contains(request.SourceCharacterId) || deletedTargetIds.Contains(request.TargetFeatureId))
            {
                continue;
            }

            if (!characterIds.Contains(request.SourceCharacterId))
            {
                continue;
            }

            if (!featureLookup.TryGetValue(request.TargetFeatureId, out var targetFeature))
            {
                continue;
            }

            if (targetFeature is TitleFeatureEntity)
            {
                continue;
            }

            if (!existingRelationships.TryGetValue(request.Id, out var existing))
            {
                continue;
            }

            if (existing.SourceCharacterId != request.SourceCharacterId
                || existing.TargetFeatureId != request.TargetFeatureId)
            {
                continue;
            }

            var types = NormalizeRelationshipTypes(request.RelationshipTypes);
            if (types.Count == 0)
            {
                continue;
            }

            var updatedTypePayload = SerializeRelationshipTypes(types);
            var updatedDescription = NormalizeRelationshipDescription(request.Description);

            if (!string.Equals(existing.RelationshipType, updatedTypePayload, StringComparison.Ordinal))
            {
                existing.RelationshipType = updatedTypePayload;
                changed = true;
            }

            if (!string.Equals(existing.Description, updatedDescription, StringComparison.Ordinal))
            {
                existing.Description = updatedDescription;
                changed = true;
            }
        }

        return changed;
    }

    private async Task<bool> ApplyDeletedRelationshipsAsync(
        MapEntity map,
        IReadOnlyList<int> relationshipIds)
    {
        if (relationshipIds is null || relationshipIds.Count == 0)
        {
            return false;
        }

        var idsToDelete = relationshipIds
            .Where(id => id > 0)
            .Distinct()
            .ToList();
        if (idsToDelete.Count == 0)
        {
            return false;
        }

        var characterIds = map.Features
            .OfType<CharacterFeatureEntity>()
            .Where(character => character.Id > 0)
            .Select(character => character.Id)
            .ToHashSet();
        if (characterIds.Count == 0)
        {
            return false;
        }

        var featureIds = map.Features
            .Where(feature => feature.Id > 0)
            .Select(feature => feature.Id)
            .ToHashSet();

        var relationshipsToDelete = await _context.FeatureRelationships
            .Where(relationship =>
                idsToDelete.Contains(relationship.Id)
                && characterIds.Contains(relationship.SourceCharacterId)
                && featureIds.Contains(relationship.TargetFeatureId))
            .ToListAsync();
        if (relationshipsToDelete.Count == 0)
        {
            return false;
        }

        _context.FeatureRelationships.RemoveRange(relationshipsToDelete);
        return true;
    }

    private bool ApplyRelationshipUpsert(
        Dictionary<(int SourceId, int TargetId), FeatureRelationshipEntity> lookup,
        int sourceId,
        int targetId,
        List<string> types,
        string description)
    {
        if (lookup.TryGetValue((sourceId, targetId), out var existing))
        {
            var mergedTypes = NormalizeRelationshipTypes(DeserializeRelationshipTypes(existing.RelationshipType).Concat(types));
            var updatedTypePayload = SerializeRelationshipTypes(mergedTypes);
            var updatedDescription = string.IsNullOrWhiteSpace(description) ? existing.Description : description;

            var changed = false;
            if (!string.Equals(existing.RelationshipType, updatedTypePayload, StringComparison.Ordinal))
            {
                existing.RelationshipType = updatedTypePayload;
                changed = true;
            }

            if (!string.Equals(existing.Description, updatedDescription, StringComparison.Ordinal))
            {
                existing.Description = updatedDescription;
                changed = true;
            }

            return changed;
        }

        var relationship = new FeatureRelationshipEntity
        {
            SourceCharacterId = sourceId,
            TargetFeatureId = targetId,
            RelationshipType = SerializeRelationshipTypes(types),
            Description = description
        };

        _context.FeatureRelationships.Add(relationship);
        lookup[(sourceId, targetId)] = relationship;
        return true;
    }

    private async Task<bool> RemoveRelationshipsForTargetsAsync(HashSet<int> targetIds)
    {
        if (targetIds is null || targetIds.Count == 0)
        {
            return false;
        }

        var relationshipsToRemove = await _context.FeatureRelationships
            .Where(relationship => targetIds.Contains(relationship.TargetFeatureId))
            .ToListAsync();

        if (relationshipsToRemove.Count == 0)
        {
            return false;
        }

        _context.FeatureRelationships.RemoveRange(relationshipsToRemove);
        return true;
    }

    private static MapShareStatusDto ToShareStatus(MapEntity map, MapShareEntity? share)
    {
        return new MapShareStatusDto
        {
            MapId = map.Id,
            MapName = map.Name,
            ShareCode = share?.ShareCode,
            IsOpen = share?.IsOpen ?? false,
            ExpiresUtc = share?.ExpiresUtc
        };
    }

    private static string NormalizeShareCode(string? code)
    {
        return string.IsNullOrWhiteSpace(code)
            ? string.Empty
            : code.Trim().ToUpperInvariant();
    }

    private async Task<string> GenerateUniqueShareCodeAsync()
    {
        const int maxAttempts = 32;
        for (var attempt = 0; attempt < maxAttempts; attempt += 1)
        {
            var candidate = CreateShareCode();
            var exists = await _context.MapShares.AnyAsync(entry => entry.ShareCode == candidate);
            if (!exists)
            {
                return candidate;
            }
        }

        throw new InvalidOperationException("Failed to generate a unique share code.");
    }

    private static string CreateShareCode()
    {
        var chars = new char[ShareCodeLength];
        for (var i = 0; i < chars.Length; i += 1)
        {
            var index = RandomNumberGenerator.GetInt32(0, ShareCodeAlphabet.Length);
            chars[i] = ShareCodeAlphabet[index];
        }

        return new string(chars);
    }

    private static List<string> NormalizeRelationshipTypes(IEnumerable<string>? values)
    {
        if (values is null)
        {
            return new List<string>();
        }

        return values
            .Select(value => value?.Trim())
            .Where(value => !string.IsNullOrWhiteSpace(value))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select(value => value!)
            .ToList();
    }

    private static string NormalizeRelationshipDescription(string? description)
    {
        return string.IsNullOrWhiteSpace(description) ? string.Empty : description.Trim();
    }

    private static string SerializeRelationshipTypes(IEnumerable<string> values)
    {
        return JsonSerializer.Serialize(NormalizeRelationshipTypes(values));
    }

    private static List<string> DeserializeRelationshipTypes(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return new List<string>();
        }

        var trimmed = value.Trim();
        if (trimmed.StartsWith("[", StringComparison.Ordinal))
        {
            try
            {
                var parsed = JsonSerializer.Deserialize<List<string>>(trimmed);
                return NormalizeRelationshipTypes(parsed);
            }
            catch (JsonException)
            {
            }
        }

        return NormalizeRelationshipTypes(new[] { trimmed });
    }

    private static string GetFeatureTypeKey(FeatureEntity feature)
    {
        return feature switch
        {
            TreeFeatureEntity => "Tree",
            HouseFeatureEntity => "House",
            LandFeatureEntity => "Land",
            WaterFeatureEntity => "Water",
            ElevationFeatureEntity => "Elevation",
            BridgeFeatureEntity => "Bridge",
            TownFeatureEntity => "Town",
            CharacterFeatureEntity => "Character",
            AssetFeatureEntity => "Asset",
            TitleFeatureEntity => "Title",
            _ => "Unknown"
        };
    }
}
