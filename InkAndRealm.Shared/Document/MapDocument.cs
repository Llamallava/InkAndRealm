using System.Collections.Immutable;

namespace InkAndRealm.Shared.Document;

// Item counts of one layer (direct members only), maintained incrementally.
public sealed class LayerCounts
{
    public int Objects;
    public int Characters;
    public int Titles;
    public int Biomes;
    public int Rivers;
    public int Elevation;
    public int Structures;

    public int Total => Objects + Characters + Titles + Biomes + Rivers + Elevation + Structures;

    internal void Adjust(EntityKind kind, int delta)
    {
        switch (kind)
        {
            case EntityKind.Object: Objects += delta; break;
            case EntityKind.Character: Characters += delta; break;
            case EntityKind.Title: Titles += delta; break;
            case EntityKind.Biome: Biomes += delta; break;
            case EntityKind.River: Rivers += delta; break;
            case EntityKind.Elevation: Elevation += delta; break;
            case EntityKind.Structure: Structures += delta; break;
        }
    }
}

// The map being edited: immutable entities plus indexes. Only Apply changes it.
public sealed class MapDocument
{
    private readonly Dictionary<Guid, IMapEntity> _all = new();
    private readonly Dictionary<Guid, Layer> _layers = new();
    private readonly Dictionary<Guid, PlacedObject> _objects = new();
    private readonly Dictionary<Guid, Character> _characters = new();
    private readonly Dictionary<Guid, Relationship> _relationships = new();
    private readonly Dictionary<Guid, Title> _titles = new();
    private readonly Dictionary<Guid, RegionChunk> _chunks = new();
    private readonly Dictionary<Guid, BiomeRegion> _biomes = new();
    private readonly Dictionary<Guid, River> _rivers = new();
    private readonly Dictionary<Guid, ElevationSource> _elevation = new();
    private readonly Dictionary<Guid, TreeNodePosition> _treeNodes = new();
    private readonly Dictionary<Guid, Structure> _structures = new();

    private readonly Dictionary<Guid, HashSet<Guid>> _membersByLayer = new();
    private readonly Dictionary<Guid, LayerCounts> _countsByLayer = new();
    private readonly Dictionary<Guid, HashSet<Guid>> _titlesByTarget = new();
    private readonly Dictionary<Guid, HashSet<Guid>> _relationshipsByEndpoint = new();
    private readonly Dictionary<Guid, HashSet<Guid>> _chunksByOwner = new();
    private readonly Dictionary<Guid, HashSet<Guid>> _childLayers = new();
    private readonly HashSet<Guid> _rootLayers = new();
    private readonly Dictionary<Guid, Guid> _treeNodeByEntity = new();

    private MapSettings _settings;

    public MapDocument(MapSettings settings)
    {
        _settings = settings;
        _all[settings.Id] = settings;
    }

    public Guid MapId => _settings.Id;
    public MapSettings Settings => _settings;

    // Increases on every Apply.
    public long Version { get; private set; }

    public event Action<ChangeSet, ChangeDirection>? Changed;

    public IReadOnlyDictionary<Guid, Layer> Layers => _layers;
    public IReadOnlyDictionary<Guid, PlacedObject> Objects => _objects;
    public IReadOnlyDictionary<Guid, Character> Characters => _characters;
    public IReadOnlyDictionary<Guid, Relationship> Relationships => _relationships;
    public IReadOnlyDictionary<Guid, Title> Titles => _titles;
    public IReadOnlyDictionary<Guid, RegionChunk> Chunks => _chunks;
    public IReadOnlyDictionary<Guid, BiomeRegion> Biomes => _biomes;
    public IReadOnlyDictionary<Guid, River> Rivers => _rivers;
    public IReadOnlyDictionary<Guid, ElevationSource> ElevationSources => _elevation;
    public IReadOnlyDictionary<Guid, TreeNodePosition> TreeNodes => _treeNodes;
    public IReadOnlyDictionary<Guid, Structure> Structures => _structures;

    public IMapEntity? Get(Guid id) => _all.GetValueOrDefault(id);

    public T? Get<T>(Guid id) where T : class, IMapEntity => _all.GetValueOrDefault(id) as T;

    public bool Contains(Guid id) => _all.ContainsKey(id);

    public int EntityCount => _all.Count;

    public IEnumerable<IMapEntity> AllEntities => _all.Values;

    public LayerCounts CountsOf(Guid layerId) => _countsByLayer.TryGetValue(layerId, out var counts) ? counts : new LayerCounts();

    public IReadOnlyCollection<Guid> MembersOf(Guid layerId) =>
        _membersByLayer.TryGetValue(layerId, out var set) ? set : (IReadOnlyCollection<Guid>)Array.Empty<Guid>();

    public IEnumerable<Guid> TitlesTargeting(Guid id) =>
        _titlesByTarget.TryGetValue(id, out var set) ? set : Enumerable.Empty<Guid>();

    public IEnumerable<Relationship> RelationshipsOf(Guid id) =>
        _relationshipsByEndpoint.TryGetValue(id, out var set) ? set.Select(r => _relationships[r]) : Enumerable.Empty<Relationship>();

    public IEnumerable<RegionChunk> ChunksOf(Guid ownerId) =>
        _chunksByOwner.TryGetValue(ownerId, out var set) ? set.Select(c => _chunks[c]) : Enumerable.Empty<RegionChunk>();

    public TreeNodePosition? TreeNodeFor(Guid entityId) =>
        _treeNodeByEntity.TryGetValue(entityId, out var id) ? _treeNodes[id] : null;

    // Child layers of a group (null = top level), ordered by Order.
    public IReadOnlyList<Layer> ChildLayers(Guid? parentId)
    {
        IEnumerable<Guid> ids = parentId is null
            ? _rootLayers
            : _childLayers.TryGetValue(parentId.Value, out var set) ? set : Enumerable.Empty<Guid>();
        return ids.Select(id => _layers[id]).OrderBy(l => l.Order).ThenBy(l => l.Id).ToList();
    }

    // Layers in drawing order: depth-first through the tree, by Order.
    public IReadOnlyList<Layer> LayersInOrder()
    {
        var result = new List<Layer>(_layers.Count);
        void Walk(Guid? parent)
        {
            foreach (var layer in ChildLayers(parent))
            {
                result.Add(layer);
                Walk(layer.Id);
            }
        }
        Walk(null);
        return result;
    }

    // A layer is effectively hidden/locked when it or any ancestor is.
    public bool IsLayerVisible(Guid layerId)
    {
        for (var id = (Guid?)layerId; id is not null && _layers.TryGetValue(id.Value, out var layer); id = layer.ParentId)
        {
            if (!layer.Visible) return false;
        }
        return true;
    }

    public bool IsLayerLocked(Guid layerId)
    {
        for (var id = (Guid?)layerId; id is not null && _layers.TryGetValue(id.Value, out var layer); id = layer.ParentId)
        {
            if (layer.Locked) return true;
        }
        return false;
    }

    // Kept from players: the layer or any ancestor is GM-only.
    public bool IsLayerGmOnly(Guid layerId)
    {
        for (var id = (Guid?)layerId; id is not null && _layers.TryGetValue(id.Value, out var layer); id = layer.ParentId)
        {
            if (layer.GmOnly) return true;
        }
        return false;
    }

    public bool IsDescendantLayer(Guid layerId, Guid ancestorId)
    {
        for (var id = (Guid?)layerId; id is not null && _layers.TryGetValue(id.Value, out var layer); id = layer.ParentId)
        {
            if (id == ancestorId) return true;
        }
        return false;
    }

    // Loads entities without raising Changed (initial load).
    // Sizes the lookups up front for a load of known size (spares rehashing big maps).
    public void Reserve(int entities, int objects)
    {
        _all.EnsureCapacity(entities);
        _objects.EnsureCapacity(objects);
    }

    public void Load(IEnumerable<IMapEntity> entities)
    {
        foreach (var entity in entities)
        {
            Set(entity.Id, entity);
        }
        Version += 1;
    }

    public void Apply(ChangeSet changeSet, ChangeDirection direction = ChangeDirection.Forward)
    {
        if (changeSet.IsEmpty)
        {
            return;
        }

        if (direction == ChangeDirection.Forward)
        {
            foreach (var change in changeSet.Changes)
            {
                Set(change.Id, change.After);
            }
        }
        else
        {
            for (var i = changeSet.Changes.Length - 1; i >= 0; i -= 1)
            {
                var change = changeSet.Changes[i];
                Set(change.Id, change.Before);
            }
        }

        Version += 1;
        Changed?.Invoke(changeSet, direction);
    }

    private void Set(Guid id, IMapEntity? value)
    {
        if (_all.TryGetValue(id, out var existing))
        {
            Unindex(existing);
        }

        if (value is null)
        {
            if (existing is MapSettings)
            {
                throw new InvalidOperationException("Map settings cannot be deleted.");
            }
            _all.Remove(id);
            return;
        }

        if (value.Id != id)
        {
            throw new InvalidOperationException("Entity id does not match its change.");
        }

        _all[id] = value;
        Index(value);
    }

    private void Index(IMapEntity entity)
    {
        switch (entity)
        {
            case MapSettings settings:
                _settings = settings;
                break;
            case Layer layer:
                _layers[layer.Id] = layer;
                if (layer.ParentId is { } parent) AddTo(_childLayers, parent, layer.Id);
                else _rootLayers.Add(layer.Id);
                break;
            case PlacedObject o:
                _objects[o.Id] = o;
                break;
            case Character c:
                _characters[c.Id] = c;
                break;
            case Relationship r:
                _relationships[r.Id] = r;
                AddTo(_relationshipsByEndpoint, r.SourceId, r.Id);
                AddTo(_relationshipsByEndpoint, r.TargetId, r.Id);
                break;
            case Title t:
                _titles[t.Id] = t;
                if (t.TargetId is { } target) AddTo(_titlesByTarget, target, t.Id);
                break;
            case RegionChunk chunk:
                _chunks[chunk.Id] = chunk;
                AddTo(_chunksByOwner, chunk.OwnerId, chunk.Id);
                break;
            case BiomeRegion b:
                _biomes[b.Id] = b;
                break;
            case River river:
                _rivers[river.Id] = river;
                break;
            case ElevationSource e:
                _elevation[e.Id] = e;
                break;
            case Structure s:
                _structures[s.Id] = s;
                break;
            case TreeNodePosition node:
                _treeNodes[node.Id] = node;
                _treeNodeByEntity[node.EntityId] = node.Id;
                break;
        }

        if (entity is ILayered layered)
        {
            AddTo(_membersByLayer, layered.LayerId, entity.Id);
            Counts(layered.LayerId).Adjust(entity.Kind, 1);
        }
    }

    private void Unindex(IMapEntity entity)
    {
        switch (entity)
        {
            case Layer layer:
                _layers.Remove(layer.Id);
                if (layer.ParentId is { } parent) RemoveFrom(_childLayers, parent, layer.Id);
                else _rootLayers.Remove(layer.Id);
                break;
            case PlacedObject o:
                _objects.Remove(o.Id);
                break;
            case Character c:
                _characters.Remove(c.Id);
                break;
            case Relationship r:
                _relationships.Remove(r.Id);
                RemoveFrom(_relationshipsByEndpoint, r.SourceId, r.Id);
                RemoveFrom(_relationshipsByEndpoint, r.TargetId, r.Id);
                break;
            case Title t:
                _titles.Remove(t.Id);
                if (t.TargetId is { } target) RemoveFrom(_titlesByTarget, target, t.Id);
                break;
            case RegionChunk chunk:
                _chunks.Remove(chunk.Id);
                RemoveFrom(_chunksByOwner, chunk.OwnerId, chunk.Id);
                break;
            case BiomeRegion b:
                _biomes.Remove(b.Id);
                break;
            case River river:
                _rivers.Remove(river.Id);
                break;
            case ElevationSource e:
                _elevation.Remove(e.Id);
                break;
            case Structure s:
                _structures.Remove(s.Id);
                break;
            case TreeNodePosition node:
                _treeNodes.Remove(node.Id);
                if (_treeNodeByEntity.TryGetValue(node.EntityId, out var current) && current == node.Id)
                {
                    _treeNodeByEntity.Remove(node.EntityId);
                }
                break;
        }

        if (entity is ILayered layered)
        {
            RemoveFrom(_membersByLayer, layered.LayerId, entity.Id);
            Counts(layered.LayerId).Adjust(entity.Kind, -1);
        }
    }

    private LayerCounts Counts(Guid layerId)
    {
        if (!_countsByLayer.TryGetValue(layerId, out var counts))
        {
            counts = new LayerCounts();
            _countsByLayer[layerId] = counts;
        }
        return counts;
    }

    private static void AddTo(Dictionary<Guid, HashSet<Guid>> index, Guid key, Guid value)
    {
        if (!index.TryGetValue(key, out var set))
        {
            set = new HashSet<Guid>();
            index[key] = set;
        }
        set.Add(value);
    }

    private static void RemoveFrom(Dictionary<Guid, HashSet<Guid>> index, Guid key, Guid value)
    {
        if (index.TryGetValue(key, out var set) && set.Remove(value) && set.Count == 0)
        {
            index.Remove(key);
        }
    }

    // ---- Change helpers (build ChangeSets; they do not apply them) ----

    // Deleting these ids also deletes what depends on them: titles attached to them, relationships
    // touching them, tree-node positions for them, chunks they own, and (for layers) child layers.
    // Layer contents are not deleted here: callers decide to move or delete them.
    public ImmutableArray<EntityChange> DeleteWithCascade(IEnumerable<Guid> ids)
    {
        var merger = new ChangeMerger();
        var seen = new HashSet<Guid>();
        var queue = new Queue<Guid>(ids);
        while (queue.Count > 0)
        {
            var id = queue.Dequeue();
            if (!seen.Add(id) || !_all.TryGetValue(id, out var entity) || entity is MapSettings)
            {
                continue;
            }

            merger.Add(EntityChange.Delete(entity));
            foreach (var title in TitlesTargeting(id)) queue.Enqueue(title);
            foreach (var relationship in RelationshipsOf(id)) queue.Enqueue(relationship.Id);
            if (_treeNodeByEntity.TryGetValue(id, out var node)) queue.Enqueue(node);
            foreach (var chunk in ChunksOf(id)) queue.Enqueue(chunk.Id);
            if (entity is Layer && _childLayers.TryGetValue(id, out var children))
            {
                foreach (var child in children) queue.Enqueue(child);
            }
        }

        // Tributaries of a deleted river stay, now ending on their own.
        foreach (var river in _rivers.Values)
        {
            if (river.JoinsRiver is { } joins && seen.Contains(joins) && _all.ContainsKey(joins) && !seen.Contains(river.Id))
            {
                merger.Add(EntityChange.Update(river, river with { JoinsRiver = null }));
            }
        }

        return merger.ToImmutable();
    }

    public EntityChange Replace<T>(T after) where T : class, IMapEntity
    {
        var before = Get(after.Id) ?? throw new InvalidOperationException($"No entity {after.Id}.");
        return EntityChange.Update(before, after);
    }

    // The layer to use for a new item of this kind when none is chosen: the first visible,
    // unlocked layer in order, or any layer.
    public Layer? DefaultLayer() =>
        LayersInOrder().FirstOrDefault(l => IsLayerVisible(l.Id) && !IsLayerLocked(l.Id)) ?? LayersInOrder().FirstOrDefault();
}
