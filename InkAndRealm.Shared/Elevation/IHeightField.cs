using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Elevation;

public readonly record struct RectF(float MinX, float MinY, float MaxX, float MaxY)
{
    public float Width => MaxX - MinX;
    public float Height => MaxY - MinY;

    public static RectF Around(IEnumerable<MapPoint> points)
    {
        float minX = float.MaxValue, minY = float.MaxValue, maxX = float.MinValue, maxY = float.MinValue;
        foreach (var p in points)
        {
            minX = MathF.Min(minX, p.X);
            minY = MathF.Min(minY, p.Y);
            maxX = MathF.Max(maxX, p.X);
            maxY = MathF.Max(maxY, p.Y);
        }
        return new RectF(minX, minY, maxX, maxY);
    }

    public RectF Union(RectF other) =>
        new(MathF.Min(MinX, other.MinX), MathF.Min(MinY, other.MinY), MathF.Max(MaxX, other.MaxX), MathF.Max(MaxY, other.MaxY));

    public RectF Inflate(float amount) => new(MinX - amount, MinY - amount, MaxX + amount, MaxY + amount);
}

// The ground's height, however it was authored (refactor-plan.md, section L). Renderers,
// placement rules and picking only ever see this interface.
public interface IHeightField
{
    // Changes whenever any height changes.
    long Version { get; }
    bool IsEmpty { get; }
    float MinHeight { get; }
    float MaxHeight { get; }

    float HeightAt(float x, float y);

    // Slope steeper than ElevationRules.CliffAngle (60°): objects may not stand here.
    bool IsCliff(float x, float y);

    // Screen point (flat x, projected y = y - z, in meters) to the visible ground point.
    ElevationModel.GroundPick Pick(float flatX, float flatY, float tolerance);

    // The area of the drawn map that changes when ground inside changedArea changes height.
    RectF AffectedBounds(RectF changedArea);
}

public sealed class FlatHeightField : IHeightField
{
    public static readonly FlatHeightField Instance = new();

    public long Version => 0;
    public bool IsEmpty => true;
    public float MinHeight => 0f;
    public float MaxHeight => 0f;
    public float HeightAt(float x, float y) => 0f;
    public bool IsCliff(float x, float y) => false;
    public ElevationModel.GroundPick Pick(float flatX, float flatY, float tolerance) => new(flatX, flatY, 0f, false);
    public RectF AffectedBounds(RectF changedArea) => changedArea;
}
