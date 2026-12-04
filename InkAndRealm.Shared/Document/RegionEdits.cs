namespace InkAndRealm.Shared.Document;

// One chunk as geometry.worker computed it (ts/src/workers/geometryProtocol.ts, GeometryEdit).
// Before: the fingerprint of the chunk the worker read (0 when there was none). Geometry: the new
// blob as base64, or null to delete the chunk.
public sealed record ChunkEdit(Guid OwnerId, int Cx, int Cy, uint Before, string? Geometry);

// Turns the worker's chunk edits into document changes (refactor-plan.md, section F2). The worker
// computes from its own copy of the map; the fingerprints prove that copy matched the document,
// so an edit computed against chunks that changed since is refused rather than overwriting them.
public static class RegionEdits
{
    public const string StaleMessage = "The map changed while that edit was being worked out. Try it again.";

    // FNV-1a over the base64 text, as ts/src/shared/regions.ts fingerprint() computes it.
    public static uint Fingerprint(string? base64)
    {
        if (string.IsNullOrEmpty(base64)) return 0;
        var h = 0x811c9dc5u;
        foreach (var c in base64)
        {
            h ^= c;
            h *= 0x01000193u;
        }
        return h == 0 ? 1u : h;
    }

    public static uint Fingerprint(GeometryBlob? geometry) =>
        geometry is null ? 0 : Fingerprint(Convert.ToBase64String(geometry.Span));

    // Margin (meters) a chunk's points may lie outside its cell (float rounding of the clip).
    private const float CellTolerance = 0.05f;

    // Builds the changes for a set of edits. newBiome: the biome to create if an edit paints into
    // it and it doesn't exist yet. Biomes left without chunks are deleted. Returns an error
    // (nothing should be applied) or null.
    public static string? Build(MapDocument doc, IReadOnlyList<ChunkEdit> edits, BiomeRegion? newBiome, List<EntityChange> changes)
    {
        var settings = doc.Settings;
        var size = settings.ChunkSize;
        var touchedBiomes = new HashSet<Guid>();
        var chunkChanges = new List<EntityChange>();
        var seen = new HashSet<Guid>();
        foreach (var edit in edits)
        {
            var isMask = edit.OwnerId == settings.LandMaskId;
            var isNewBiome = newBiome is not null && edit.OwnerId == newBiome.Id && !doc.Contains(newBiome.Id);
            if (!isMask && !isNewBiome && doc.Get(edit.OwnerId) is not BiomeRegion) return "That region no longer exists.";
            if (!RegionGrid.IsValidCell(edit.Cx, edit.Cy)) return "That edit reaches outside the map.";

            var id = RegionChunk.MakeId(edit.OwnerId, edit.Cx, edit.Cy);
            if (!seen.Add(id)) return "That edit changed the same piece of the map twice.";
            var existing = doc.Get<RegionChunk>(id);
            if (Fingerprint(existing?.Geometry) != edit.Before) return StaleMessage;

            GeometryBlob? geometry = null;
            if (edit.Geometry is { Length: > 0 } text)
            {
                byte[] bytes;
                try
                {
                    bytes = Convert.FromBase64String(text);
                }
                catch (FormatException)
                {
                    return "That edit couldn't be read.";
                }
                var (x0, y0) = (edit.Cx * size - CellTolerance, edit.Cy * size - CellTolerance);
                var (x1, y1) = ((edit.Cx + 1) * size + CellTolerance, (edit.Cy + 1) * size + CellTolerance);
                if (GeometryBlob.Validate(bytes, x0, y0, x1, y1, 2) is { } problem) return $"That edit couldn't be used: {problem}";
                geometry = new GeometryBlob(bytes);
                if (geometry.IsEmpty) geometry = null;
            }

            if (geometry is null)
            {
                if (existing is not null) chunkChanges.Add(EntityChange.Delete(existing));
            }
            else if (existing is null)
            {
                chunkChanges.Add(EntityChange.Create(new RegionChunk(id, edit.OwnerId, edit.Cx, edit.Cy, geometry)));
            }
            else
            {
                chunkChanges.Add(EntityChange.Update(existing, existing with { Geometry = geometry }));
            }
            if (!isMask) touchedBiomes.Add(edit.OwnerId);
        }

        // A new biome is created before its chunks (and only if it gets any).
        if (newBiome is not null && touchedBiomes.Contains(newBiome.Id) && !doc.Contains(newBiome.Id)
            && chunkChanges.Any(c => c.After is RegionChunk chunk && chunk.OwnerId == newBiome.Id))
        {
            changes.Add(EntityChange.Create(newBiome));
        }
        changes.AddRange(chunkChanges);

        // Biomes whose last chunk went away are removed with it.
        foreach (var biomeId in touchedBiomes)
        {
            if (doc.Get<BiomeRegion>(biomeId) is not { } biome) continue;
            var remaining = doc.ChunksOf(biomeId).Select(c => c.Id).ToHashSet();
            foreach (var change in chunkChanges)
            {
                if (change.After is RegionChunk { } after && after.OwnerId == biomeId) remaining.Add(after.Id);
                else if (change.After is null && change.Before is RegionChunk before && before.OwnerId == biomeId) remaining.Remove(before.Id);
            }
            if (remaining.Count == 0) changes.Add(EntityChange.Delete(biome));
        }
        return null;
    }

    // The next Order for a biome in a layer (drawn above the ones there).
    public static double NextBiomeOrder(MapDocument doc, Guid layerId) =>
        doc.Biomes.Values.Where(b => b.LayerId == layerId).Select(b => b.Order).DefaultIfEmpty(0).Max() + 1;

    // How soft a new biome's edges are, in meters.
    public static float DefaultEdgeSoftness(MapSettings settings) => MathF.Max(2f, settings.ChunkSize * 0.08f);
}
