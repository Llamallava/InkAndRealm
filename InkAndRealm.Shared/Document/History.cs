namespace InkAndRealm.Shared.Document;

// Undo/redo of ChangeSets, independent of saving (refactor-plan.md, section B).
public sealed class History
{
    public const int MaxEntries = 200;
    public const long MaxBytes = 50L * 1024 * 1024;

    private readonly MapDocument _document;
    private readonly LinkedList<(ChangeSet Set, long Bytes)> _undo = new();
    private readonly Stack<ChangeSet> _redo = new();
    private long _undoBytes;
    private Transaction? _open;

    public History(MapDocument document)
    {
        _document = document;
    }

    public event Action? Changed;

    public bool CanUndo => _undo.Count > 0 && _open is null;
    public bool CanRedo => _redo.Count > 0 && _open is null;
    public string? UndoLabel => _undo.Last?.Value.Set.Label;
    public string? RedoLabel => _redo.Count > 0 ? _redo.Peek().Label : null;
    public int UndoCount => _undo.Count;
    public int RedoCount => _redo.Count;
    public bool InTransaction => _open is not null;

    // Applies a change and records it (when undoable).
    public void Execute(ChangeSet changeSet)
    {
        if (changeSet.IsEmpty)
        {
            return;
        }

        if (_open is not null)
        {
            _open.Apply(changeSet.Changes);
            return;
        }

        _document.Apply(changeSet);
        if (changeSet.Undoable)
        {
            Push(changeSet);
        }
    }

    public void Execute(string label, params EntityChange[] changes) => Execute(ChangeSet.Of(label, changes));

    public void Execute(string label, IEnumerable<EntityChange> changes) => Execute(ChangeSet.Of(label, changes));

    // Starts a group of changes that becomes one history entry (a stroke, a drag). The changes are
    // applied as they come, so the map shows them immediately.
    public Transaction Begin(string label)
    {
        if (_open is not null)
        {
            throw new InvalidOperationException("A transaction is already open.");
        }

        _open = new Transaction(this, label);
        return _open;
    }

    public bool Undo()
    {
        if (!CanUndo)
        {
            return false;
        }

        var entry = _undo.Last!.Value;
        _undo.RemoveLast();
        _undoBytes -= entry.Bytes;
        _document.Apply(Rebase(entry.Set, toBefore: true));
        _redo.Push(entry.Set);
        Changed?.Invoke();
        return true;
    }

    public bool Redo()
    {
        if (!CanRedo)
        {
            return false;
        }

        var entry = _redo.Pop();
        _document.Apply(Rebase(entry, toBefore: false));
        PushUndo(entry);
        Changed?.Invoke();
        return true;
    }

    public void Clear()
    {
        _undo.Clear();
        _redo.Clear();
        _undoBytes = 0;
        Changed?.Invoke();
    }

    internal MapDocument Document => _document;

    internal void Push(ChangeSet changeSet)
    {
        _redo.Clear();
        PushUndo(changeSet);
        Changed?.Invoke();
    }

    internal void Close(Transaction transaction)
    {
        if (ReferenceEquals(_open, transaction))
        {
            _open = null;
            Changed?.Invoke();
        }
    }

    private void PushUndo(ChangeSet changeSet)
    {
        var bytes = changeSet.EstimateBytes();
        _undo.AddLast((changeSet, bytes));
        _undoBytes += bytes;
        while (_undo.Count > 1 && (_undo.Count > MaxEntries || _undoBytes > MaxBytes))
        {
            _undoBytes -= _undo.First!.Value.Bytes;
            _undo.RemoveFirst();
        }
    }

    // Builds the change that takes the current document to the entry's Before (undo) or After
    // (redo) values. Using the current values as "before" keeps the change exact even when
    // non-undoable edits (layer visibility, lock and GM-only) happened in between; those fields are
    // kept, so undoing a rename can't show players a layer that was made GM-only since.
    internal ChangeSet Rebase(ChangeSet entry, bool toBefore)
    {
        var merger = new ChangeMerger();
        var changes = entry.Changes;
        for (var k = 0; k < changes.Length; k += 1)
        {
            var change = toBefore ? changes[changes.Length - 1 - k] : changes[k];
            var target = toBefore ? change.Before : change.After;
            var current = _document.Get(change.Id);
            merger.Add(new EntityChange(change.Id, current, Preserve(current, target)));
        }

        return new ChangeSet(entry.Label, merger.ToImmutable(), entry.Undoable);
    }

    private static IMapEntity? Preserve(IMapEntity? current, IMapEntity? target) => (current, target) switch
    {
        (Layer now, Layer layer) => layer with { Visible = now.Visible, Locked = now.Locked, GmOnly = now.GmOnly },
        (MapSettings now, MapSettings settings) => settings with { CoastVisible = now.CoastVisible, CoastLocked = now.CoastLocked },
        _ => target
    };
}

public sealed class Transaction : IDisposable
{
    private readonly History _history;
    private readonly ChangeMerger _merger = new();
    private bool _closed;

    internal Transaction(History history, string label)
    {
        _history = history;
        Label = label;
    }

    public string Label { get; set; }
    public bool HasChanges => !_merger.IsEmpty;

    public void Apply(IEnumerable<EntityChange> changes)
    {
        if (_closed)
        {
            throw new InvalidOperationException("The transaction is closed.");
        }

        var set = ChangeSet.Of(Label, changes);
        if (set.IsEmpty)
        {
            return;
        }

        _history.Document.Apply(set);
        _merger.AddRange(set.Changes);
    }

    public void Apply(params EntityChange[] changes) => Apply((IEnumerable<EntityChange>)changes);

    // The merged change so far (first Before and last After per entity).
    public ChangeSet Peek() => new(Label, _merger.ToImmutable());

    public void Commit()
    {
        if (_closed) return;
        _closed = true;
        var set = new ChangeSet(Label, _merger.ToImmutable());
        _history.Close(this);
        if (!set.IsEmpty)
        {
            _history.Push(set);
        }
    }

    public void Rollback()
    {
        if (_closed) return;
        _closed = true;
        var set = new ChangeSet(Label, _merger.ToImmutable());
        _history.Close(this);
        if (!set.IsEmpty)
        {
            _history.Document.Apply(_history.Rebase(set, toBefore: true));
        }
    }

    // Not committed = rolled back.
    public void Dispose() => Rollback();
}
