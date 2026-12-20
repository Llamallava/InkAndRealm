using InkAndRealm.Server.Data;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

public enum ChangeOutcome
{
    Saved,
    NotFound,
    Conflict,
    Invalid
}

public sealed record ChangeResult(ChangeOutcome Outcome, long Revision, IReadOnlyList<string> Errors);

// PATCH /api/maps/{id}/changes: upserts and deletes by GUID in one transaction. The server changes
// only what the client sends; references are validated instead of cascaded.
public sealed class MapChangeService
{
    private const int MaxChangesPerRequest = 50_000;
    private const int InListChunk = 1000;

    private readonly AppDbContext _db;

    public MapChangeService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<ChangeResult> ApplyAsync(Guid mapId, int userId, MapChangesRequest request, CancellationToken cancel = default)
    {
        var map = await _db.Maps.AsNoTracking().FirstOrDefaultAsync(m => m.Id == mapId && m.OwnerId == userId, cancel);
        if (map is null)
        {
            return new ChangeResult(ChangeOutcome.NotFound, 0, Array.Empty<string>());
        }

        if (map.Revision != request.BaseRevision)
        {
            return new ChangeResult(ChangeOutcome.Conflict, map.Revision, new[] { "This map changed somewhere else." });
        }

        var upserts = request.Upserts ?? new List<IMapEntity>();
        var deletes = request.Deletes ?? new List<EntityRef>();
        if (upserts.Count + deletes.Count > MaxChangesPerRequest)
        {
            return Invalid("Too many changes in one request.");
        }

        var errors = new List<string>();
        var upsertIds = new HashSet<Guid>();
        foreach (var entity in upserts)
        {
            if (entity is null || entity.Id == Guid.Empty)
            {
                errors.Add("An entity has no id.");
                continue;
            }
            if (!upsertIds.Add(entity.Id))
            {
                errors.Add($"{entity.Kind} {entity.Id} appears twice.");
            }
        }
        if (errors.Count > 0) return Invalid(errors);

        if (deletes.Any(d => upsertIds.Contains(d.Id)))
        {
            return Invalid("An entity can't be both saved and deleted.");
        }
        if (deletes.Any(d => d.Kind == EntityKind.Settings))
        {
            return Invalid("Map settings can't be deleted.");
        }

        var settingsUpdate = upserts.OfType<MapSettings>().FirstOrDefault();
        if (settingsUpdate is not null && settingsUpdate.Id != mapId)
        {
            return Invalid("Settings belong to another map.");
        }
        if (settingsUpdate is not null && (settingsUpdate.LandMaskId != map.LandMaskId || settingsUpdate.Seed != map.Seed))
        {
            return Invalid("The map's land mask and seed can't change.");
        }

        var settings = settingsUpdate ?? map.ToSettings();
        foreach (var entity in upserts)
        {
            errors.AddRange(MapValidation.Check(entity, settings));
        }
        if (errors.Count > 0) return Invalid(errors);

        errors.AddRange(await CheckReferencesAsync(mapId, map, upserts, deletes, cancel));
        if (errors.Count > 0) return Invalid(errors);

        await using var transaction = await _db.Database.BeginTransactionAsync(cancel);

        // Claim the revision first so two concurrent saves can't both succeed.
        var claimed = await _db.Maps
            .Where(m => m.Id == mapId && m.Revision == request.BaseRevision)
            .ExecuteUpdateAsync(s => s
                .SetProperty(m => m.Revision, m => m.Revision + 1)
                .SetProperty(m => m.UpdatedUtc, DateTime.UtcNow), cancel);
        if (claimed == 0)
        {
            var current = await _db.Maps.Where(m => m.Id == mapId).Select(m => m.Revision).FirstOrDefaultAsync(cancel);
            return new ChangeResult(ChangeOutcome.Conflict, current, new[] { "This map changed somewhere else." });
        }

        foreach (var group in deletes.GroupBy(d => d.Kind))
        {
            var ids = group.Select(d => d.Id).Distinct().ToList();
            await DeleteAsync(group.Key, mapId, ids, cancel);
        }

        if (settingsUpdate is not null)
        {
            var row = await _db.Maps.FirstAsync(m => m.Id == mapId, cancel);
            row.CopyFrom(settingsUpdate);
        }

        await UpsertAsync(_db.Layers, mapId, upserts.OfType<Layer>().ToList(), cancel);
        await UpsertAsync(_db.PlacedObjects, mapId, upserts.OfType<PlacedObject>().ToList(), cancel);
        await UpsertAsync(_db.Characters, mapId, upserts.OfType<Character>().ToList(), cancel);
        await UpsertAsync(_db.Relationships, mapId, upserts.OfType<Relationship>().ToList(), cancel);
        await UpsertAsync(_db.Titles, mapId, upserts.OfType<Title>().ToList(), cancel);
        await UpsertAsync(_db.RegionChunks, mapId, upserts.OfType<RegionChunk>().ToList(), cancel);
        await UpsertAsync(_db.Biomes, mapId, upserts.OfType<BiomeRegion>().ToList(), cancel);
        await UpsertAsync(_db.Rivers, mapId, upserts.OfType<River>().ToList(), cancel);
        await UpsertAsync(_db.ElevationSources, mapId, upserts.OfType<ElevationSource>().ToList(), cancel);
        await UpsertAsync(_db.TreeNodes, mapId, upserts.OfType<TreeNodePosition>().ToList(), cancel);
        await UpsertAsync(_db.Structures, mapId, upserts.OfType<Structure>().ToList(), cancel);

        try
        {
            await _db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException)
        {
            // Most likely an id that already belongs to another map.
            return Invalid("Some ids are already in use.");
        }

        await transaction.CommitAsync(cancel);
        return new ChangeResult(ChangeOutcome.Saved, request.BaseRevision + 1, Array.Empty<string>());
    }

    private static ChangeResult Invalid(params string[] errors) => new(ChangeOutcome.Invalid, 0, errors);
    private static ChangeResult Invalid(List<string> errors) => new(ChangeOutcome.Invalid, 0, errors.Take(50).ToList());

    private async Task UpsertAsync<TRow, TEntity>(DbSet<TRow> set, Guid mapId, List<TEntity> items, CancellationToken cancel)
        where TRow : ContentRow, IContentRow<TEntity>, new()
        where TEntity : IMapEntity
    {
        if (items.Count == 0)
        {
            return;
        }

        var existing = new Dictionary<Guid, TRow>();
        foreach (var chunk in items.Select(i => i.Id).Chunk(InListChunk))
        {
            var ids = chunk.ToList();
            foreach (var row in await set.Where(r => r.MapId == mapId && ids.Contains(r.Id)).ToListAsync(cancel))
            {
                existing[row.Id] = row;
            }
        }

        foreach (var item in items)
        {
            if (!existing.TryGetValue(item.Id, out var row))
            {
                // New, or an undone delete coming back with its original id.
                row = new TRow { Id = item.Id, MapId = mapId };
                set.Add(row);
            }
            row.CopyFrom(item);
        }
    }

    private async Task DeleteAsync(EntityKind kind, Guid mapId, List<Guid> ids, CancellationToken cancel)
    {
        foreach (var chunk in ids.Chunk(InListChunk))
        {
            var list = chunk.ToList();
            _ = kind switch
            {
                EntityKind.Layer => await _db.Layers.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Object => await _db.PlacedObjects.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Character => await _db.Characters.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Relationship => await _db.Relationships.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Title => await _db.Titles.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.RegionChunk => await _db.RegionChunks.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Biome => await _db.Biomes.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.River => await _db.Rivers.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Elevation => await _db.ElevationSources.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.TreeNode => await _db.TreeNodes.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                EntityKind.Structure => await _db.Structures.Where(r => r.MapId == mapId && list.Contains(r.Id)).ExecuteDeleteAsync(cancel),
                _ => 0
            };
        }
    }

    // Every reference in the request must point at something that exists after the request, and
    // nothing that stays may point at something the request deletes.
    private async Task<List<string>> CheckReferencesAsync(Guid mapId, MapRow map, List<IMapEntity> upserts, List<EntityRef> deletes, CancellationToken cancel)
    {
        var errors = new List<string>();
        var deleted = deletes.Select(d => d.Id).ToHashSet();
        var incoming = upserts.ToDictionary(e => e.Id);

        // Ids referenced by incoming entities, by what they must be.
        var needLayers = new HashSet<Guid>();
        var needCharacters = new HashSet<Guid>();
        var needAny = new HashSet<Guid>();
        var needBiomeOrMask = new HashSet<Guid>();
        var needRivers = new HashSet<Guid>();
        foreach (var entity in upserts)
        {
            switch (entity)
            {
                case Layer { ParentId: { } parent }: needLayers.Add(parent); break;
                case Relationship r: needCharacters.Add(r.SourceId); needAny.Add(r.TargetId); break;
                case Title { TargetId: { } target }: needAny.Add(target); break;
                case RegionChunk c: needBiomeOrMask.Add(c.OwnerId); break;
                case TreeNodePosition n: needAny.Add(n.EntityId); break;
                case River { JoinsRiver: { } joins }: needRivers.Add(joins); break;
            }
            if (entity is ILayered layered) needLayers.Add(layered.LayerId);
        }
        needBiomeOrMask.Remove(map.LandMaskId);

        async Task<HashSet<Guid>> ExistingAsync<TRow>(IQueryable<TRow> rows, IEnumerable<Guid> ids) where TRow : ContentRow
        {
            var found = new HashSet<Guid>();
            foreach (var chunk in ids.Where(id => !incoming.ContainsKey(id)).Distinct().Chunk(InListChunk))
            {
                var list = chunk.ToList();
                found.UnionWith(await rows.Where(r => r.MapId == mapId && list.Contains(r.Id)).Select(r => r.Id).ToListAsync(cancel));
            }
            return found;
        }

        void Require(IEnumerable<Guid> ids, Func<IMapEntity, bool> kindOk, HashSet<Guid> inDatabase, string what)
        {
            foreach (var id in ids)
            {
                var ok = incoming.TryGetValue(id, out var e) ? kindOk(e) : inDatabase.Contains(id);
                if (!ok || deleted.Contains(id)) errors.Add($"Missing {what} {id}.");
            }
        }

        Require(needLayers, e => e is Layer, await ExistingAsync(_db.Layers, needLayers), "layer");
        Require(needCharacters, e => e is Character, await ExistingAsync(_db.Characters, needCharacters), "character");
        Require(needBiomeOrMask, e => e is BiomeRegion, await ExistingAsync(_db.Biomes, needBiomeOrMask), "biome");
        Require(needRivers, e => e is River, await ExistingAsync(_db.Rivers, needRivers), "river");
        if (needAny.Count > 0)
        {
            var anyFound = new HashSet<Guid>();
            anyFound.UnionWith(await ExistingAsync(_db.PlacedObjects, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.Characters, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.Titles, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.Biomes, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.Rivers, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.ElevationSources, needAny));
            anyFound.UnionWith(await ExistingAsync(_db.Structures, needAny));
            if (needAny.Contains(map.LandMaskId)) anyFound.Add(map.LandMaskId);
            Require(needAny, _ => true, anyFound, "target");
        }

        if (deleted.Count == 0 || errors.Count > 0)
        {
            return errors;
        }

        // Rows that stay (not deleted, not replaced by an incoming version) must not reference deleted ids.
        var deletedList = deleted.ToList();
        async Task CheckDanglingAsync<TRow>(IQueryable<TRow> rows, System.Linq.Expressions.Expression<Func<TRow, bool>> references, string what)
            where TRow : ContentRow
        {
            var hits = await rows.Where(r => r.MapId == mapId).Where(references).Select(r => r.Id).ToListAsync(cancel);
            foreach (var id in hits.Where(id => !deleted.Contains(id) && !incoming.ContainsKey(id)).Take(10))
            {
                errors.Add($"{what} {id} still refers to something being deleted.");
            }
        }

        foreach (var chunk in deletedList.Chunk(InListChunk))
        {
            var ids = chunk.ToList();
            await CheckDanglingAsync(_db.Layers, r => r.ParentId != null && ids.Contains(r.ParentId.Value), "Layer");
            await CheckDanglingAsync(_db.PlacedObjects, r => ids.Contains(r.LayerId), "Object");
            await CheckDanglingAsync(_db.Characters, r => ids.Contains(r.LayerId), "Character");
            await CheckDanglingAsync(_db.Titles, r => ids.Contains(r.LayerId) || (r.TargetId != null && ids.Contains(r.TargetId.Value)), "Title");
            await CheckDanglingAsync(_db.Biomes, r => ids.Contains(r.LayerId), "Biome");
            await CheckDanglingAsync(_db.Rivers, r => ids.Contains(r.LayerId) || (r.JoinsRiver != null && ids.Contains(r.JoinsRiver.Value)), "River");
            await CheckDanglingAsync(_db.ElevationSources, r => ids.Contains(r.LayerId), "Elevation source");
            await CheckDanglingAsync(_db.Structures, r => ids.Contains(r.LayerId), "Structure");
            await CheckDanglingAsync(_db.Relationships, r => ids.Contains(r.SourceId) || ids.Contains(r.TargetId), "Relationship");
            await CheckDanglingAsync(_db.RegionChunks, r => ids.Contains(r.OwnerId), "Region chunk");
            await CheckDanglingAsync(_db.TreeNodes, r => ids.Contains(r.EntityId), "Tree node");
        }

        // Incoming entities may also reference ids deleted in this request (checked above via Require).
        return errors;
    }
}
