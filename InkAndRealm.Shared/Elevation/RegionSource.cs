using System.Collections.Immutable;
using System.Text.Json;
using System.Text.Json.Serialization;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Elevation;

// Elevation source kind "region": a polygon raised or lowered by HeightMeters with an eased edge
// slope (see ElevationModel). Stored as ElevationSource.Data (JSON, see Json below; the TypeScript
// renderer reads the same JSON in ts/src/shared/heightField.ts).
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
    float? ContourIntervalMeters = null)
{
    public const string Kind = "region";
    public const int KindVersion = 1;

    public static RegionSource Create(IEnumerable<MapPoint> points, float height = ElevationRules.DefaultHeightMeters, float angle = ElevationRules.DefaultSlopeAngle)
    {
        var array = points.ToImmutableArray();
        return new RegionSource(array, height, angle, Enumerable.Repeat<float?>(null, array.Length).ToImmutableArray());
    }

    public ElevationModel.RegionSpec ToSpec(Guid id) => new(id, Points, HeightMeters, SlopeAngle, VertexSlopeAngles);

    public RectF Bounds => RectF.Around(Points);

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
            ContourIntervalMeters = ContourIntervalMeters.HasValue ? ElevationRules.ClampContourInterval(ContourIntervalMeters.Value) : null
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
            ContourInterval = ContourIntervalMeters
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
            json.ContourInterval);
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
    }
}
