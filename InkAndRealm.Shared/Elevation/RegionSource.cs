using System.Collections.Immutable;
using System.Text.Json;
using System.Text.Json.Serialization;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Elevation;

// Elevation source kind "region": a polygon raised or lowered by HeightMeters with an edge slope
// shaped by Profile (see ElevationModel and SlopeProfile; null is the rounded curve). Stored as
// ElevationSource.Data (JSON, see Json below; the TypeScript renderer reads the same JSON in
// ts/src/shared/heightField.ts).
public sealed record RegionSource(
    ImmutableArray<MapPoint> Points,
    float HeightMeters,
    float SlopeAngle,
    ImmutableArray<float?> VertexSlopeAngles,
    string? WallStyle = null,
    bool? ShowWallFaces = null,
    bool? ShowHatching = null,
    bool? ShowContours = null,
    bool? ShowRimOutline = null,
    float? ContourIntervalMeters = null,
    ImmutableArray<float>? Profile = null)
{
    public const string Kind = "region";
    public const int KindVersion = 1;

    public static RegionSource Create(IEnumerable<MapPoint> points, float height = ElevationRules.DefaultHeightMeters, float angle = ElevationRules.DefaultSlopeAngle)
    {
        var array = points.ToImmutableArray();
        return new RegionSource(array, height, angle, Enumerable.Repeat<float?>(null, array.Length).ToImmutableArray());
    }

    public ElevationModel.RegionSpec ToSpec(Guid id) => new(id, Points, HeightMeters, SlopeAngle, VertexSlopeAngles, Profile is { IsDefault: false } profile ? profile : null);

    public SlopeProfile Shape => SlopeProfile.From(Profile is { IsDefault: false } profile ? profile : null);

    public RectF Bounds => RectF.Around(Points);

    // A different slope shape (null: rounded) that keeps the slope's width, so the region keeps its
    // footprint: the angles change to match the new shape's steepest part. Sheer edges stay sheer.
    public RegionSource WithProfile(IReadOnlyList<float>? points)
    {
        ImmutableArray<float>? profile = points is null ? null : SlopeProfile.Normalize(points).ToImmutableArray();
        var ratio = SlopeProfile.From(profile is { } p ? p : null).MaxSlope / Shape.MaxSlope;
        float Keep(float angle)
        {
            if (angle >= ElevationRules.MaxSlopeAngle - 1e-3f) return angle;
            var kept = Math.Atan(Math.Tan(angle * Math.PI / 180d) * ratio) * 180d / Math.PI;
            return (float)Math.Clamp(kept, ElevationRules.MinSlopeAngle, ElevationRules.MaxSlopeAngle - 1d);
        }
        return this with
        {
            Profile = profile,
            SlopeAngle = Keep(SlopeAngle),
            VertexSlopeAngles = VertexSlopeAngles.IsDefault
                ? VertexSlopeAngles
                : VertexSlopeAngles.Select(a => a.HasValue ? Keep(a.Value) : a).ToImmutableArray()
        };
    }

    // Every value inside the limits and one vertex angle per point.
    public RegionSource Normalize()
    {
        var points = Points.IsDefault ? ImmutableArray<MapPoint>.Empty : Points;
        if (points.Length > ElevationRules.MaxPoints)
        {
            points = points.Take(ElevationRules.MaxPoints).ToImmutableArray();
        }

        var angles = new float?[points.Length];
        for (var i = 0; i < angles.Length; i += 1)
        {
            var value = !VertexSlopeAngles.IsDefault && i < VertexSlopeAngles.Length ? VertexSlopeAngles[i] : null;
            angles[i] = value.HasValue ? ElevationRules.ClampAngle(value.Value) : null;
        }

        return this with
        {
            Points = points,
            HeightMeters = ElevationRules.ClampHeight(HeightMeters),
            SlopeAngle = ElevationRules.ClampAngle(SlopeAngle),
            VertexSlopeAngles = angles.ToImmutableArray(),
            WallStyle = string.IsNullOrWhiteSpace(WallStyle) ? null : WallStyle.Trim(),
            ContourIntervalMeters = ContourIntervalMeters.HasValue ? ElevationRules.ClampContourInterval(ContourIntervalMeters.Value) : null,
            Profile = Profile is { IsDefault: false } profile ? SlopeProfile.Normalize(profile).ToImmutableArray() : null
        };
    }

    public ElevationSource ToEntity(Guid id, Guid layerId) => new(id, layerId, Kind, KindVersion, ToJson());

    public string ToJson()
    {
        var json = new Json
        {
            Points = new float[Points.Length * 2],
            Height = HeightMeters,
            Angle = SlopeAngle,
            VertexAngles = VertexSlopeAngles.IsDefault ? Array.Empty<float?>() : VertexSlopeAngles.ToArray(),
            WallStyle = WallStyle,
            ShowWallFaces = ShowWallFaces,
            ShowHatching = ShowHatching,
            ShowContours = ShowContours,
            ShowRimOutline = ShowRimOutline,
            ContourInterval = ContourIntervalMeters,
            Profile = Profile is { IsDefault: false } profile ? profile.ToArray() : null
        };
        for (var i = 0; i < Points.Length; i += 1)
        {
            json.Points[i * 2] = Points[i].X;
            json.Points[i * 2 + 1] = Points[i].Y;
        }
        return JsonSerializer.Serialize(json, JsonOptions);
    }

    public static RegionSource? FromEntity(ElevationSource source) =>
        source.SourceKind == Kind ? FromJson(source.Data) : null;

    public static RegionSource? FromJson(string data)
    {
        Json? json;
        try
        {
            json = JsonSerializer.Deserialize<Json>(data, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }

        if (json?.Points is null || json.Points.Length % 2 != 0)
        {
            return null;
        }

        var points = new MapPoint[json.Points.Length / 2];
        for (var i = 0; i < points.Length; i += 1)
        {
            points[i] = new MapPoint(json.Points[i * 2], json.Points[i * 2 + 1]);
        }

        return new RegionSource(
            points.ToImmutableArray(),
            json.Height,
            json.Angle,
            (json.VertexAngles ?? Array.Empty<float?>()).ToImmutableArray(),
            json.WallStyle,
            json.ShowWallFaces,
            json.ShowHatching,
            json.ShowContours,
            json.ShowRimOutline,
            json.ContourInterval,
            json.Profile is null ? null : json.Profile.ToImmutableArray());
    }

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private sealed class Json
    {
        public float[] Points { get; set; } = Array.Empty<float>();
        public float Height { get; set; } = ElevationRules.DefaultHeightMeters;
        public float Angle { get; set; } = ElevationRules.DefaultSlopeAngle;
        public float?[]? VertexAngles { get; set; }
        public string? WallStyle { get; set; }
        public bool? ShowWallFaces { get; set; }
        public bool? ShowHatching { get; set; }
        public bool? ShowContours { get; set; }
        public bool? ShowRimOutline { get; set; }
        public float? ContourInterval { get; set; }
        public float[]? Profile { get; set; }
    }
}
