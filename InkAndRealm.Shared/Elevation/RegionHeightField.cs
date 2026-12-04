using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Elevation;

// IHeightField over elevation sources of kind "region" (wraps ElevationModel).
public sealed class RegionHeightField : IHeightField
{
    private readonly ElevationModel _model;

    public RegionHeightField(ElevationModel model, long version)
    {
        _model = model;
        Version = version;
    }

    public ElevationModel Model => _model;
    public long Version { get; }
    public bool IsEmpty => _model.IsEmpty;
    public float MinHeight => _model.MinHeight;
    public float MaxHeight => _model.MaxHeight;

    public float HeightAt(float x, float y) => _model.HeightAt(x, y);
    public bool IsCliff(float x, float y) => _model.IsCliff(x, y);
    public ElevationModel.GroundPick Pick(float flatX, float flatY, float tolerance) => _model.Pick(flatX, flatY, tolerance);

    public RectF AffectedBounds(RectF changedArea) =>
        new(changedArea.MinX, changedArea.MinY - MathF.Max(0f, MaxHeight), changedArea.MaxX, changedArea.MaxY - MathF.Min(0f, MinHeight));
}

// Composes the visible elevation sources of a document into one height field, and rebuilds it
// only when an elevation source or a layer's visibility changes.
public sealed class HeightFieldBuilder
{
    private long _version;

    public IHeightField Current { get; private set; } = FlatHeightField.Instance;

    // Every region source on a visible layer.
    public static List<ElevationModel.RegionSpec> VisibleRegions(MapDocument document)
    {
        var specs = new List<ElevationModel.RegionSpec>();
        foreach (var source in document.ElevationSources.Values)
        {
            if (!document.IsLayerVisible(source.LayerId)) continue;
            var region = RegionSource.FromEntity(source);
            if (region is null) continue;
            specs.Add(region.ToSpec(source.Id));
        }
        return specs;
    }

    public IHeightField Rebuild(MapDocument document)
    {
        _version += 1;
        var specs = VisibleRegions(document);
        Current = specs.Count == 0
            ? FlatHeightField.Instance
            : new RegionHeightField(ElevationModel.Build(specs), _version);
        return Current;
    }

    // True when this change can alter the height field.
    public static bool Affects(ChangeSet changeSet)
    {
        foreach (var change in changeSet.Changes)
        {
            if (change.Kind == EntityKind.Elevation) return true;
            if (change is { Before: Layer a, After: Layer b } && (a.Visible != b.Visible || a.ParentId != b.ParentId)) return true;
            if (change.Kind == EntityKind.Layer && (change.Before is null || change.After is null)) return true;
        }
        return false;
    }
}
