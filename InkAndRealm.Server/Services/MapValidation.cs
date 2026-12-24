using System.Text;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;
using InkAndRealm.Shared.Structures;

namespace InkAndRealm.Server.Services;

// Field-level checks for entities arriving in a PATCH. Reference checks (does the layer exist?)
// happen in MapChangeService, which can see the database.
public static class MapValidation
{
    public const int MaxNameLength = 128;
    public const int MaxLongTextLength = 4000;
    public const int MaxAssetIdLength = 64;
    public const float MinSize = 0.1f;
    public const float MaxSize = 5f;
    public const float MinTitleSize = 0.5f;
    public const float MaxTitleSize = 3f;

    // Lowercase kebab-case registry id ("oak", "stone-well"), or the fallback.
    public static string NormalizeAssetId(string? value, string fallback)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        var builder = new StringBuilder(value.Length);
        var pendingDash = false;
        foreach (var c in value.Trim().ToLowerInvariant())
        {
            if (c is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                if (pendingDash && builder.Length > 0) builder.Append('-');
                builder.Append(c);
                pendingDash = false;
            }
            else
            {
                pendingDash = true;
            }
        }

        var id = builder.ToString();
        if (id.Length > MaxAssetIdLength) id = id[..MaxAssetIdLength].TrimEnd('-');
        return id.Length == 0 ? fallback : id;
    }

    public static bool IsAssetId(string? value) =>
        !string.IsNullOrEmpty(value) && NormalizeAssetId(value, string.Empty) == value;

    public static string NormalizeMapName(string? value)
    {
        var name = (value ?? string.Empty).Trim();
        if (name.Length == 0) name = "Untitled realm";
        return name.Length > MaxNameLength ? name[..MaxNameLength] : name;
    }

    public static bool IsColor(string? value) =>
        value is { Length: 7 or 9 } && value[0] == '#' && value.Skip(1).All(Uri.IsHexDigit);

    // Returns problems with one entity (empty when it is fine). bounds: the map plus a margin.
    public static IEnumerable<string> Check(IMapEntity entity, MapSettings settings)
    {
        var margin = MathF.Max(settings.Width, settings.Height) * 0.1f + 10f;
        float minX = -margin, minY = -margin, maxX = settings.Width + margin, maxY = settings.Height + margin;
        bool InBounds(float x, float y) => float.IsFinite(x) && float.IsFinite(y) && x >= minX && x <= maxX && y >= minY && y <= maxY;
        string Label() => $"{entity.Kind} {entity.Id}";

        switch (entity)
        {
            case MapSettings s:
                if (s.Name.Length is 0 or > MaxNameLength) yield return "Map name must be 1-128 characters.";
                if (!float.IsFinite(s.Width) || !float.IsFinite(s.Height)
                    || s.Width < MapScale.MinMapSizeMeters || s.Height < MapScale.MinMapSizeMeters
                    || s.Width > MapScale.MaxMapSizeMeters || s.Height > MapScale.MaxMapSizeMeters)
                    yield return "Map size is out of range.";
                if (!IsColor(s.Background)) yield return "Background must be a #rrggbb colour.";
                if (s.MapStyle is not (MapSettings.FullColor or MapSettings.Parchment)) yield return "Unknown map style.";
                if (s.Units is not (MapSettings.Metric or MapSettings.Imperial)) yield return "Unknown units.";
                if (!float.IsFinite(s.CoastRoughness) || s.CoastRoughness is < 0f or > 1f) yield return "Coast roughness must be 0-1.";
                if (!float.IsFinite(s.Elevation.ContourIntervalMeters)
                    || s.Elevation.ContourIntervalMeters < ElevationRules.MinContourIntervalMeters
                    || s.Elevation.ContourIntervalMeters > ElevationRules.MaxContourIntervalMeters)
                    yield return "Contour interval is out of range.";
                break;
            case Layer l:
                if (l.Name.Length is 0 or > MaxNameLength) yield return $"{Label()}: name must be 1-128 characters.";
                if (!double.IsFinite(l.Order)) yield return $"{Label()}: invalid order.";
                if (l.ParentId == l.Id) yield return $"{Label()}: a layer can't contain itself.";
                break;
            case PlacedObject o:
                if (!IsAssetId(o.AssetType) || !IsAssetId(o.Style) || !IsAssetId(o.Variant)) yield return $"{Label()}: invalid asset id.";
                if (!InBounds(o.X, o.Y)) yield return $"{Label()}: position is outside the map.";
                if (!float.IsFinite(o.Size) || o.Size < MinSize || o.Size > MaxSize) yield return $"{Label()}: size is out of range.";
                if (!float.IsFinite(o.Rotation) || o.Rotation < 0f || o.Rotation >= 360f) yield return $"{Label()}: rotation must be 0-360.";
                if (o.AssetVersion < 0) yield return $"{Label()}: invalid asset version.";
                break;
            case Character c:
                if (!IsAssetId(c.Style)) yield return $"{Label()}: invalid style.";
                if (!InBounds(c.X, c.Y)) yield return $"{Label()}: position is outside the map.";
                if (!float.IsFinite(c.Size) || c.Size < MinSize || c.Size > MaxSize) yield return $"{Label()}: size is out of range.";
                if (c.Name.Length > MaxNameLength || c.Occupation.Length > MaxNameLength) yield return $"{Label()}: name or occupation is too long.";
                if (c.Background.Length > MaxLongTextLength || c.Personality.Length > MaxLongTextLength) yield return $"{Label()}: text is too long.";
                break;
            case Relationship r:
                if (r.Type.Length > 256 || r.Description.Length > 1000) yield return $"{Label()}: text is too long.";
                if (r.SourceId == r.TargetId) yield return $"{Label()}: a character can't relate to itself.";
                break;
            case Title t:
                if (t.Name.Length > MaxNameLength) yield return $"{Label()}: name is too long.";
                if (t.Note.Length > MaxLongTextLength || t.GmNote.Length > MaxLongTextLength) yield return $"{Label()}: notes are too long.";
                if (!InBounds(t.X, t.Y)) yield return $"{Label()}: position is outside the map.";
                if (!float.IsFinite(t.Size) || t.Size < MinTitleSize || t.Size > MaxTitleSize) yield return $"{Label()}: size is out of range.";
                if (t.Area is not null && GeometryBlob.Validate(t.Area.UnsafeBytes, minX, minY, maxX, maxY, 2) is { } areaError)
                    yield return $"{Label()}: {areaError}";
                break;
            case RegionChunk chunk:
                if (!RegionGrid.IsValidCell(chunk.Cx, chunk.Cy)) yield return $"{Label()}: chunk is outside the grid.";
                if (chunk.Id != RegionChunk.MakeId(chunk.OwnerId, chunk.Cx, chunk.Cy)) yield return $"{Label()}: chunk id does not match its cell.";
                if (GeometryBlob.Validate(chunk.Geometry.UnsafeBytes, minX, minY, maxX, maxY, 2) is { } chunkError)
                    yield return $"{Label()}: {chunkError}";
                break;
            case BiomeRegion b:
                if (!IsAssetId(b.Style)) yield return $"{Label()}: invalid style.";
                if (!float.IsFinite(b.EdgeSoftness) || b.EdgeSoftness is < 0f or > 10_000f) yield return $"{Label()}: edge softness is out of range.";
                if (!double.IsFinite(b.Order)) yield return $"{Label()}: invalid order.";
                break;
            case River river:
                if (!IsAssetId(river.Style)) yield return $"{Label()}: invalid style.";
                if (GeometryBlob.Validate(river.Path.UnsafeBytes, minX, minY, maxX, maxY, 3) is { } pathError)
                    yield return $"{Label()}: {pathError}";
                break;
            case ElevationSource e:
                if (e.SourceKind != RegionSource.Kind) yield return $"{Label()}: unknown elevation kind.";
                else if (e.Data.Length > 200_000) yield return $"{Label()}: elevation data is too large.";
                else if (RegionSource.FromJson(e.Data) is not { } region) yield return $"{Label()}: invalid region data.";
                else if (region.Points.Length < 3 || region.Points.Length > ElevationRules.MaxPoints) yield return $"{Label()}: a region needs 3-{ElevationRules.MaxPoints} points.";
                else if (region.Points.Any(p => !InBounds(p.X, p.Y))) yield return $"{Label()}: region is outside the map.";
                break;
            case Structure st:
                if (!IsAssetId(st.Style)) yield return $"{Label()}: invalid style.";
                if (st.StyleVersion < 0) yield return $"{Label()}: invalid style version.";
                if (st.Data.Length > StructureRules.MaxDataLength) yield return $"{Label()}: structure data is too large.";
                else if (StructureShape.FromJson(st.Data) is not { } shape) yield return $"{Label()}: invalid structure data.";
                else if (shape.Validate(settings.Width, settings.Height) is { } shapeError) yield return $"{Label()}: {shapeError}";
                break;
            case TreeNodePosition n:
                if (!float.IsFinite(n.X) || !float.IsFinite(n.Y)) yield return $"{Label()}: invalid position.";
                break;
        }
    }
}
