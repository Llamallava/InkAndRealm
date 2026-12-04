namespace InkAndRealm.Shared.Document;

// The world grid that region geometry (land mask, biomes) is split into. The cell size is fixed
// when the map is created (MapSettings.ChunkSize, about 1/32 of the longer side), so resizing a
// map later never changes which cell existing geometry belongs to.
public static class RegionGrid
{
    public const int CellsPerLongSide = 32;

    // Cell coordinates may reach a little past the map edge (geometry may overhang by a margin).
    public const int MaxCell = 4096;

    public static float ChunkSizeFor(float width, float height) =>
        MathF.Max(MathF.Max(width, height) / CellsPerLongSide, 1f);

    public static (int Cx, int Cy) CellOf(MapSettings settings, float x, float y) =>
        ((int)MathF.Floor(x / settings.ChunkSize), (int)MathF.Floor(y / settings.ChunkSize));

    public static bool IsValidCell(int cx, int cy) => cx is >= -1 and <= MaxCell && cy is >= -1 and <= MaxCell;
}
