namespace InkAndRealm.Shared.Document;

public enum PendingKind
{
    Upsert,
    Delete
}

public readonly record struct PendingChange(PendingKind Kind, EntityKind EntityKind, long Seq);

// Which entities differ from what the server has (refactor-plan.md, section C). Saving takes a
// snapshot, sends it, and on success clears only entries that did not change again meanwhile.
public sealed class ChangeTracker : IDisposable
{
    private readonly MapDocument _document;
    private readonly Dictionary<Guid, PendingChange> _pending = new();
    private long _seq;

    public ChangeTracker(MapDocument document)
    {
        _document = document;
        _document.Changed += OnChanged;
    }

    public event Action? Changed;

    public int Count => _pending.Count;
    public bool HasPending => _pending.Count > 0;

    // Seq of the most recent change (0 = none since load).
    public long LastSeq => _seq;

    public IReadOnlyDictionary<Guid, PendingChange> Snapshot() => new Dictionary<Guid, PendingChange>(_pending);

    public void Acknowledge(IReadOnlyDictionary<Guid, PendingChange> snapshot)
    {
        var removed = false;
        foreach (var (id, sent) in snapshot)
        {
            if (_pending.TryGetValue(id, out var now) && now.Seq == sent.Seq)
            {
                _pending.Remove(id);
                removed = true;
            }
        }

        if (removed)
        {
            Changed?.Invoke();
        }
    }

    private void OnChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        foreach (var change in changeSet.Changes)
        {
            var value = direction == ChangeDirection.Forward ? change.After : change.Before;
            var kind = (change.After ?? change.Before)!.Kind;
            _pending[change.Id] = new PendingChange(value is null ? PendingKind.Delete : PendingKind.Upsert, kind, ++_seq);
        }

        Changed?.Invoke();
    }

    public void Dispose() => _document.Changed -= OnChanged;
}
