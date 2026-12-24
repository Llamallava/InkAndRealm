using InkAndRealm.Server.Data;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Services;

// Reads whole maps. No tracking; geometry blobs pass through untouched.
public sealed class MapQueryService
{
    private readonly AppDbContext _db;

    public MapQueryService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<MapSnapshot?> LoadAsync(Guid mapId, MapAccess access, CancellationToken cancel = default)
    {
        var map = await _db.Maps.AsNoTracking()
            .Where(m => m.Id == mapId)
            .Select(m => new { Map = m, OwnerName = m.Owner!.Username })
            .FirstOrDefaultAsync(cancel);
        if (map is null)
        {
            return null;
        }

        var snapshot = new MapSnapshot
        {
            Revision = map.Map.Revision,
            Access = access,
            OwnerName = map.OwnerName,
            IsPublished = map.Map.IsPublished,
            PublishedUtc = map.Map.PublishedUtc,
            Settings = map.Map.ToSettings(),
            Layers = await LoadAsync<LayerRow, Layer>(_db.Layers, mapId, cancel),
            Objects = await LoadAsync<PlacedObjectRow, PlacedObject>(_db.PlacedObjects, mapId, cancel),
            Characters = await LoadAsync<CharacterRow, Character>(_db.Characters, mapId, cancel),
            Relationships = await LoadAsync<RelationshipRow, Relationship>(_db.Relationships, mapId, cancel),
            Titles = await LoadAsync<TitleRow, Title>(_db.Titles, mapId, cancel),
            Chunks = await LoadAsync<RegionChunkRow, RegionChunk>(_db.RegionChunks, mapId, cancel),
            Biomes = await LoadAsync<BiomeRow, BiomeRegion>(_db.Biomes, mapId, cancel),
            Rivers = await LoadAsync<RiverRow, River>(_db.Rivers, mapId, cancel),
            Elevation = await LoadAsync<ElevationSourceRow, ElevationSource>(_db.ElevationSources, mapId, cancel),
            TreeNodes = await LoadAsync<TreeNodeRow, TreeNodePosition>(_db.TreeNodes, mapId, cancel),
            Structures = await LoadAsync<StructureRow, Structure>(_db.Structures, mapId, cancel)
        };

        if (access == MapAccess.Viewer)
        {
            RemoveHidden(snapshot);
        }

        return snapshot;
    }

    private static async Task<List<TEntity>> LoadAsync<TRow, TEntity>(IQueryable<TRow> rows, Guid mapId, CancellationToken cancel)
        where TRow : ContentRow, IContentRow<TEntity>
        where TEntity : IMapEntity
    {
        var list = await rows.AsNoTracking().Where(r => r.MapId == mapId).ToListAsync(cancel);
        return list.Select(r => r.ToEntity()).ToList();
    }

    // Viewers are never sent what is on a hidden or GM-only layer, nor the layer itself (its name can
    // give a secret away), nor the GM notes on titles and pins.
    private static void RemoveHidden(MapSnapshot snapshot)
    {
        var layers = snapshot.Layers.ToDictionary(l => l.Id);
        bool Visible(Guid layerId)
        {
            for (var id = (Guid?)layerId; id is not null && layers.TryGetValue(id.Value, out var layer); id = layer.ParentId)
            {
                if (!layer.Visible || layer.GmOnly) return false;
            }
            return true;
        }

        snapshot.Layers.RemoveAll(l => !Visible(l.Id));
        var removed = new HashSet<Guid>();
        void Filter<T>(List<T> list) where T : IMapEntity, ILayered
        {
            foreach (var item in list.Where(i => !Visible(i.LayerId)))
            {
                removed.Add(item.Id);
            }
            list.RemoveAll(i => removed.Contains(i.Id));
        }

        Filter(snapshot.Objects);
        Filter(snapshot.Characters);
        Filter(snapshot.Titles);
        Filter(snapshot.Biomes);
        Filter(snapshot.Rivers);
        Filter(snapshot.Elevation);
        Filter(snapshot.Structures);
        // A label goes with the thing it names, and may itself be named by a relationship.
        removed.UnionWith(snapshot.Titles.Where(t => t.TargetId is { } target && removed.Contains(target)).Select(t => t.Id).ToList());
        snapshot.Titles.RemoveAll(t => removed.Contains(t.Id));
        // The GM's own notes on what viewers do get.
        for (var i = 0; i < snapshot.Titles.Count; i += 1)
        {
            if (snapshot.Titles[i].GmNote.Length > 0) snapshot.Titles[i] = snapshot.Titles[i] with { GmNote = string.Empty };
        }
        snapshot.Chunks.RemoveAll(c => removed.Contains(c.OwnerId));
        snapshot.Relationships.RemoveAll(r => removed.Contains(r.SourceId) || removed.Contains(r.TargetId));
        snapshot.TreeNodes.RemoveAll(n => removed.Contains(n.EntityId));
    }
}
