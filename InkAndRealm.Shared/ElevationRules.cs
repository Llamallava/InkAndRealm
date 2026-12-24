namespace InkAndRealm.Shared;

// Limits and defaults for elevation regions, shared by client and server. The limits are
// starting values chosen to be tuned later; the server clamps to them on save.
public static class ElevationRules
{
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

    // The rounded profile follows smoothstep (an eased curve, like a natural hill). Its steepest
    // point is 1.5 times its average, so a slope of width w and height h is steepest at 1.5 * h / w.
    // Other profiles have their own ratio (Elevation.SlopeProfile.MaxSlope).
    public const float ProfileMaxSlope = 1.5f;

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
    public static double SlopeWidth(double height, double angleDegrees) => SlopeWidth(height, angleDegrees, ProfileMaxSlope);

    // The same for a profile whose steepest part is maxSlope times its average steepness.
    public static double SlopeWidth(double height, double angleDegrees, double maxSlope)
    {
        if (angleDegrees >= MaxSlopeAngle - 1e-4) return 0d;
        return maxSlope * Math.Abs(height) / Math.Tan(angleDegrees * Math.PI / 180d);
    }

    public static string FormatHeight(float meters, string? units = null)
    {
        var sign = meters < 0f ? "−" : "+";
        return sign + MapScale.FormatHeight(MathF.Abs(meters), units);
    }
}
