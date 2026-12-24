using InkAndRealm.Shared.Document;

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

    public const float MetersPerFoot = 0.3048f;
    public const float MetersPerMile = 1609.344f;

    public static bool IsImperial(string? units) => units == MapSettings.Imperial;

    // The unit for typed-in lengths and heights: "ft" or "m".
    public static string InputUnit(string? units) => IsImperial(units) ? "ft" : "m";

    // Meters to the number shown in an input (feet or meters), and back.
    public static float ToInput(float meters, string? units) => IsImperial(units) ? meters / MetersPerFoot : meters;
    public static float FromInput(float value, string? units) => IsImperial(units) ? value * MetersPerFoot : value;
    public static string InputText(float meters, string? units) => ToInput(meters, units).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);

    public static string FormatArea(float squareMeters, string? units)
    {
        if (!IsImperial(units)) return squareMeters >= 10000 ? $"{squareMeters / 10000:0.##} ha" : $"{squareMeters:#,0} m²";
        var squareFeet = squareMeters / (MetersPerFoot * MetersPerFoot);
        return squareFeet >= 43560 ? $"{squareFeet / 43560:#,0.##} acres" : $"{squareFeet:#,0} sq ft";
    }

    // Map distances in the map's units: "35 cm", "800 m", "1.9 km"; or "6 in", "450 ft", "1.2 mi".
    public static string FormatDistance(float meters, string? units)
    {
        if (!IsImperial(units)) return FormatDistance(meters);
        var feet = meters / MetersPerFoot;
        var miles = meters / MetersPerMile;
        if (miles >= 100f) return $"{miles:#,0} mi";
        if (miles >= 1f) return $"{miles:#,0.#} mi";
        if (feet >= 10f) return $"{feet:#,0} ft";
        if (feet >= 1f) return $"{feet:0.#} ft";
        return $"{feet * 12f:0} in";
    }

    // Heights stay in feet however high (mountains are measured in feet, not miles).
    public static string FormatHeight(float meters, string? units)
    {
        if (!IsImperial(units)) return FormatDistance(meters);
        var feet = meters / MetersPerFoot;
        return feet >= 10f ? $"{feet:#,0} ft" : $"{feet:0.#} ft";
    }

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
