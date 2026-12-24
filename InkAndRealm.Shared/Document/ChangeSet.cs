using System.Collections.Immutable;

namespace InkAndRealm.Shared.Document;

// Before null = created; After null = deleted.
public sealed record EntityChange(Guid Id, IMapEntity? Before, IMapEntity? After)
{
    public EntityKind Kind => (After ?? Before)?.Kind ?? throw new InvalidOperationException("Empty change.");

    public EntityChange Inverse() => new(Id, After, Before);

    public static EntityChange Create(IMapEntity entity) => new(entity.Id, null, entity);
    public static EntityChange Delete(IMapEntity entity) => new(entity.Id, entity, null);
    public static EntityChange Update(IMapEntity before, IMapEntity after) => new(after.Id, before, after);
}

public enum ChangeDirection
{
    Forward,
    Backward
}

// One user-visible step (one history entry when Undoable).
public sealed record ChangeSet(string Label, ImmutableArray<EntityChange> Changes, bool Undoable = true)
{
    public bool IsEmpty => Changes.IsDefaultOrEmpty;

    public static ChangeSet Of(string label, params EntityChange[] changes) => new(label, changes.ToImmutableArray());

    public static ChangeSet Of(string label, IEnumerable<EntityChange> changes, bool undoable = true) =>
        new(label, changes.ToImmutableArray(), undoable);

    // Estimated memory held by this change (for the history cap).
    public long EstimateBytes()
    {
        long total = 64;
        foreach (var change in Changes)
        {
            total += 48 + EstimateBytes(change.Before) + EstimateBytes(change.After);
        }
        return total;
    }

    private static long EstimateBytes(IMapEntity? entity) => entity switch
    {
        null => 0,
        RegionChunk chunk => 96 + chunk.Geometry.ByteLength,
        River river => 128 + river.Path.ByteLength,
        Title title => 160 + (title.Area?.ByteLength ?? 0) + (title.Name.Length + title.Note.Length + title.GmNote.Length) * 2,
        Character c => 200 + (c.Name.Length + c.Background.Length + c.Occupation.Length + c.Personality.Length) * 2,
        ElevationSource e => 96 + e.Data.Length * 2,
        _ => 128
    };
}

// Merges a sequence of changes into one ChangeSet: first Before and last After per Id. Entities
// created and deleted inside the same merge drop out.
public sealed class ChangeMerger
{
    private readonly Dictionary<Guid, int> _index = new();
    private readonly List<EntityChange?> _changes = new();

    public bool IsEmpty => _index.Count == 0;

    public void Add(EntityChange change)
    {
        if (_index.TryGetValue(change.Id, out var position))
        {
            var existing = _changes[position]!;
            var merged = existing with { After = change.After };
            if (merged.Before is null && merged.After is null)
            {
                _changes[position] = null;
                _index.Remove(change.Id);
            }
            else
            {
                _changes[position] = merged;
            }
            return;
        }

        _index[change.Id] = _changes.Count;
        _changes.Add(change);
    }

    public void AddRange(IEnumerable<EntityChange> changes)
    {
        foreach (var change in changes)
        {
            Add(change);
        }
    }

    public ImmutableArray<EntityChange> ToImmutable() =>
        _changes.Where(c => c is not null && !ReferenceEquals(c.Before, c.After) && !Equals(c.Before, c.After))
            .Select(c => c!)
            .ToImmutableArray();
}
