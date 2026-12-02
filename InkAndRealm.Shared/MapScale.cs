namespace InkAndRealm.Shared;

// The map's scale, shared by client and server. World units are METERS: a placed object's X/Y,
// polygon points and the map's Width/Height are all meters, and the canvas zoom is screen
// (CSS) pixels per meter. Asset sizes come from the asset registry in meters
// (InkAndRealm.Client/wwwroot/assets, see ASSET_GUIDE.md).
public static class MapScale
{
    // New maps: 2 km x 1.2 km, a village or small region. Users can resize up to a continent.
    public const float DefaultMapWidthMeters = 2_000f;
    public const float DefaultMapHeightMeters = 1_200f;

    public const float MinMapSizeMeters = 100f;

    // 2,000 km. Positions are stored as 32-bit floats; at 2,000 km from the map origin they are
    // precise to about 0.125 m. Larger maps need positions moved to double precision first.
    public const float MaxMapSizeMeters = 2_000_000f;

    // Closest zoom: 64 px per meter, enough to fill the screen with one house's exterior.
    // The furthest zoom is "the whole map fits", computed from the map and canvas size.
    public const float MaxZoomPixelsPerMeter = 64f;

    // When the editor focuses one object (inspector), it zooms to about this many px per meter.
    public const float FocusZoomPixelsPerMeter = 16f;

    public static float ClampMapSize(float meters) => Math.Clamp(meters, MinMapSizeMeters, MaxMapSizeMeters);

    // Map distances for people: "35 cm", "800 m", "1.9 km", "1,250 km".
    public static string FormatDistance(float meters)
    {
        if (meters >= 100_000f) return $"{meters / 1000f:#,0} km";
        if (meters >= 1000f) return $"{meters / 1000f:#,0.#} km";
        if (meters >= 10f) return $"{meters:#,0} m";
        if (meters >= 1f) return $"{meters:0.#} m";
        return $"{meters * 100f:0} cm";
    }
}
