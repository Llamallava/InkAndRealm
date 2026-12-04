namespace InkAndRealm.Shared.Document;

// Where placed objects and characters stand, in a grid, kept in step with the document. Used by
// tools for "what is near here" (scatter spacing, erasing, hit tests in C#).
// Built on first use: on a big map the build costs ~100 ms in the WebAssembly interpreter, which
// would otherwise add to every map load, while only tool strokes ask for it.
public sealed class PositionIndex : IDisposable
{
    private readonly MapDocument _document;
    private readonly Dictionary<long, List<Guid>> _cells = new();
    private readonly Dictionary<Guid, (float X, float Y, long Cell)> _items = new();
    private readonly float _cellSize;
    private bool _built;

    public PositionIndex(MapDocument document)
    {
        _document = document;
        _cellSize = MathF.Max(4f, MathF.Max(document.Settings.Width, document.Settings.Height) / 512f);
        _document.Changed += OnChanged;
    }

    public int Count
    {
        get
        {
            EnsureBuilt();
            return _items.Count;
        }
    }

    private void EnsureBuilt()
    {
        if (_built) return;
        _built = true;
        _items.EnsureCapacity(_document.Objects.Count + _document.Characters.Count);
        foreach (var o in _document.Objects.Values) Add(o.Id, o.X, o.Y);
        foreach (var c in _document.Characters.Values) Add(c.Id, c.X, c.Y);
    }

    private long CellOf(float x, float y)
    {
        var cx = (long)MathF.Floor(x / _cellSize);
        var cy = (long)MathF.Floor(y / _cellSize);
        return (cy << 32) ^ (cx & 0xffffffffL);
    }

    private void Add(Guid id, float x, float y)
    {
        var cell = CellOf(x, y);
        _items[id] = (x, y, cell);
        if (!_cells.TryGetValue(cell, out var list))
        {
            list = new List<Guid>(4);
            _cells[cell] = list;
        }
        list.Add(id);
    }

    private void Remove(Guid id)
    {
        if (!_items.Remove(id, out var item)) return;
        if (_cells.TryGetValue(item.Cell, out var list))
        {
            list.Remove(id);
            if (list.Count == 0) _cells.Remove(item.Cell);
        }
    }

    private void OnChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (!_built) return; // the build reads the document as it is then
        foreach (var change in changeSet.Changes)
        {
            var value = direction == ChangeDirection.Forward ? change.After : change.Before;
            switch (value ?? (direction == ChangeDirection.Forward ? change.Before : change.After))
            {
                case PlacedObject or Character:
                    Remove(change.Id);
                    if (value is PlacedObject o) Add(o.Id, o.X, o.Y);
                    else if (value is Character c) Add(c.Id, c.X, c.Y);
                    break;
            }
        }
    }

    // Ids standing within radius of (x, y).
    public void Near(float x, float y, float radius, List<Guid> result)
    {
        EnsureBuilt();
        var r2 = radius * radius;
        var c0 = (long)MathF.Floor((x - radius) / _cellSize);
        var c1 = (long)MathF.Floor((x + radius) / _cellSize);
        var r0 = (long)MathF.Floor((y - radius) / _cellSize);
        var r1 = (long)MathF.Floor((y + radius) / _cellSize);
        if ((c1 - c0 + 1) * (r1 - r0 + 1) > _items.Count * 2L)
        {
            foreach (var (id, item) in _items)
            {
                var dx = item.X - x;
                var dy = item.Y - y;
                if (dx * dx + dy * dy <= r2) result.Add(id);
            }
            return;
        }

        for (var cy = r0; cy <= r1; cy += 1)
        {
            for (var cx = c0; cx <= c1; cx += 1)
            {
                if (!_cells.TryGetValue((cy << 32) ^ (cx & 0xffffffffL), out var list)) continue;
                foreach (var id in list)
                {
                    var item = _items[id];
                    var dx = item.X - x;
                    var dy = item.Y - y;
                    if (dx * dx + dy * dy <= r2) result.Add(id);
                }
            }
        }
    }

    // True when anything stands closer than radius to (x, y).
    public bool AnyNear(float x, float y, float radius)
    {
        EnsureBuilt();
        var r2 = radius * radius;
        var c0 = (long)MathF.Floor((x - radius) / _cellSize);
        var c1 = (long)MathF.Floor((x + radius) / _cellSize);
        var r0 = (long)MathF.Floor((y - radius) / _cellSize);
        var r1 = (long)MathF.Floor((y + radius) / _cellSize);
        for (var cy = r0; cy <= r1; cy += 1)
        {
            for (var cx = c0; cx <= c1; cx += 1)
            {
                if (!_cells.TryGetValue((cy << 32) ^ (cx & 0xffffffffL), out var list)) continue;
                foreach (var id in list)
                {
                    var item = _items[id];
                    var dx = item.X - x;
                    var dy = item.Y - y;
                    if (dx * dx + dy * dy < r2) return true;
                }
            }
        }
        return false;
    }

    public void Dispose() => _document.Changed -= OnChanged;
}
