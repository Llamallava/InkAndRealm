using System.Text.Json;
using System.Text.Json.Serialization;

namespace InkAndRealm.Client.Pages.Editor.Services;

// An intent from the canvas (ts/src/editor/intents.ts). One shape with every field optional;
// Type says which fields are set. Coordinates are ground meters.
public sealed class CanvasIntent
{
    public string Type { get; set; } = string.Empty;

    // select
    public List<Guid>? Ids { get; set; }
    public string? Mode { get; set; }

    // open
    public Guid? Id { get; set; }
    public string? Kind { get; set; }

    // move
    public List<MoveItem>? Moves { get; set; }

    // place, click
    public float X { get; set; }
    public float Y { get; set; }
    public bool OnCliff { get; set; }
    public Guid? HitId { get; set; }
    public string? HitKind { get; set; }

    // stroke, polygon, shapeEdit: flat x, y pairs
    public string? Phase { get; set; }
    public float[]? Points { get; set; }
    public float Radius { get; set; }
    public bool Erase { get; set; }

    // vertex
    public int Index { get; set; }

    // region: chunk edits computed by geometry.worker (op: land, water, biome, biomeErase;
    // shape: stroke, polygon, fill, generate)
    public string? Op { get; set; }
    public Guid? BiomeId { get; set; }
    public string? Shape { get; set; }
    public List<InkAndRealm.Shared.Document.ChunkEdit>? Edits { get; set; }

    // river: id (null for a new one), op (draw, extend, edit), flat x, y, width points from source
    // to mouth, and the river it flows into
    public float[]? Path { get; set; }
    public Guid? JoinsRiver { get; set; }

    // structure: id (null for a new one), op (draw, edit), the whole shape (StructureShape JSON),
    // and the corner or run the inspector shows afterwards
    public string? Data { get; set; }
    public int? Vertex { get; set; }
    public int? Segment { get; set; }

    // notice
    public string? Message { get; set; }

    // view
    public float Zoom { get; set; }
    public float Width { get; set; }

    // key
    public string? Key { get; set; }
    public string? Code { get; set; }
    public bool Ctrl { get; set; }
    public bool Shift { get; set; }
    public bool Alt { get; set; }

    public sealed class MoveItem
    {
        public Guid Id { get; set; }
        public string Kind { get; set; } = string.Empty;
        public float X { get; set; }
        public float Y { get; set; }
    }

    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals
    };

    public static CanvasIntent? Parse(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<CanvasIntent>(json, JsonOptions);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
