namespace InkAndRealm.Shared;

// Limits and defaults for elevation regions, shared by client and server. The limits are
// starting values chosen to be tuned later; the server clamps to them on save.
public static class ElevationRules
{
    public const string FeatureType = "Elevation";

    // Height of one region relative to the ground it sits on.
    public const float MinHeightMagnitude = 0.5f;
    public const float MaxRelativeHeightMeters = 2_000f;

    // Height of the top of a region counted through all the regions it is nested in.
    public const float MaxTotalHeightMeters = 9_000f;

    // Edge angle in degrees. The angle is the steepest point of the slope; 90 is a sheer cliff.
    public const float MinSlopeAngle = 5f;
    public const float MaxSlopeAngle = 90f;

    // A region inside a region inside ... counts as this many levels at most.
    public const int MaxNestingDepth = 8;

    public const float MinContourIntervalMeters = 1f;
    public const float MaxContourIntervalMeters = 1_000f;

    // Objects can't stand on ground steeper than this.
    public const float CliffAngle = 60f;
    public static readonly float CliffSlope = MathF.Tan(CliffAngle * MathF.PI / 180f);

    // Most vertices one region outline can have.
    public const int MaxPoints = 1_000;

    public const float DefaultHeightMeters = 10f;
    public const float DefaultSlopeAngle = 45f;
    public const float DefaultContourIntervalMeters = 10f;

    // The slope follows smoothstep (an eased curve, like a natural hill). Its steepest point is
    // 1.5 times its average, so a slope of width w and height h is steepest at 1.5 * h / w.
    public const float ProfileMaxSlope = 1.5f;

    public static bool IsElevation(AreaPolygonDto? polygon) =>
        polygon is not null && string.Equals(polygon.FeatureType, FeatureType, StringComparison.OrdinalIgnoreCase);

    public static float ClampHeight(float meters)
    {
        if (!float.IsFinite(meters)) return DefaultHeightMeters;
        var clamped = Math.Clamp(meters, -MaxRelativeHeightMeters, MaxRelativeHeightMeters);
        if (MathF.Abs(clamped) < MinHeightMagnitude)
        {
            clamped = clamped < 0f ? -MinHeightMagnitude : MinHeightMagnitude;
        }
        return clamped;
    }

    public static float ClampAngle(float degrees) =>
        float.IsFinite(degrees) ? Math.Clamp(degrees, MinSlopeAngle, MaxSlopeAngle) : DefaultSlopeAngle;

    public static float ClampContourInterval(float meters) =>
        float.IsFinite(meters) ? Math.Clamp(meters, MinContourIntervalMeters, MaxContourIntervalMeters) : DefaultContourIntervalMeters;

    // Horizontal width of a slope that rises |height| meters with the given steepest angle.
    public static double SlopeWidth(double height, double angleDegrees)
    {
        if (angleDegrees >= MaxSlopeAngle - 1e-4) return 0d;
        return ProfileMaxSlope * Math.Abs(height) / Math.Tan(angleDegrees * Math.PI / 180d);
    }

    // A copy of the region settings with every value inside the limits and one vertex angle per point.
    public static ElevationDto Normalize(ElevationDto? source, int pointCount)
    {
        source ??= new ElevationDto();
        var angles = new List<float?>(pointCount);
        for (var i = 0; i < pointCount; i++)
        {
            var value = source.VertexSlopeAngles is not null && i < source.VertexSlopeAngles.Count
                ? source.VertexSlopeAngles[i]
                : null;
            angles.Add(value.HasValue ? ClampAngle(value.Value) : null);
        }

        return new ElevationDto
        {
            HeightMeters = ClampHeight(source.HeightMeters),
            SlopeAngle = ClampAngle(source.SlopeAngle),
            VertexSlopeAngles = angles,
            WallStyle = string.IsNullOrWhiteSpace(source.WallStyle) ? null : source.WallStyle.Trim(),
            ShowWallFaces = source.ShowWallFaces,
            ShowHatching = source.ShowHatching,
            ShowContours = source.ShowContours,
            ShowRimOutline = source.ShowRimOutline,
            ContourIntervalMeters = source.ContourIntervalMeters.HasValue
                ? ClampContourInterval(source.ContourIntervalMeters.Value)
                : null
        };
    }

    public static ElevationDisplayDto Normalize(ElevationDisplayDto? source)
    {
        source ??= new ElevationDisplayDto();
        return new ElevationDisplayDto
        {
            ShowWallFaces = source.ShowWallFaces,
            ShowHatching = source.ShowHatching,
            ShowContours = source.ShowContours,
            ShowRimOutline = source.ShowRimOutline,
            ContourIntervalMeters = ClampContourInterval(source.ContourIntervalMeters)
        };
    }

    public static ElevationDto Clone(ElevationDto source) => new()
    {
        HeightMeters = source.HeightMeters,
        SlopeAngle = source.SlopeAngle,
        VertexSlopeAngles = source.VertexSlopeAngles?.ToList() ?? new List<float?>(),
        WallStyle = source.WallStyle,
        ShowWallFaces = source.ShowWallFaces,
        ShowHatching = source.ShowHatching,
        ShowContours = source.ShowContours,
        ShowRimOutline = source.ShowRimOutline,
        ContourIntervalMeters = source.ContourIntervalMeters
    };

    public static ElevationDisplayDto Clone(ElevationDisplayDto source) => new()
    {
        ShowWallFaces = source.ShowWallFaces,
        ShowHatching = source.ShowHatching,
        ShowContours = source.ShowContours,
        ShowRimOutline = source.ShowRimOutline,
        ContourIntervalMeters = source.ContourIntervalMeters
    };

    public static string FormatHeight(float meters)
    {
        var sign = meters < 0f ? "−" : "+";
        return sign + MapScale.FormatDistance(MathF.Abs(meters));
    }
}
