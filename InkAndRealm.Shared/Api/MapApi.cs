using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Shared.Api;

public enum MapAccess
{
    Owner,
    Viewer
}

// GET /api/maps/{id}, /api/gallery/{id}, /api/shared/{code}, /api/invited/{id}: everything needed to
// show a map. Viewers get it without hidden and GM-only layers.
public sealed class MapSnapshot
{
    public long Revision { get; set; }
    public MapAccess Access { get; set; }
    public string OwnerName { get; set; } = string.Empty;
    public bool IsPublished { get; set; }
    public DateTime? PublishedUtc { get; set; }
    public MapSettings Settings { get; set; } = null!;
    public List<Layer> Layers { get; set; } = new();
    public List<PlacedObject> Objects { get; set; } = new();
    public List<Character> Characters { get; set; } = new();
    public List<Relationship> Relationships { get; set; } = new();
    public List<Title> Titles { get; set; } = new();
    public List<RegionChunk> Chunks { get; set; } = new();
    public List<BiomeRegion> Biomes { get; set; } = new();
    public List<River> Rivers { get; set; } = new();
    public List<ElevationSource> Elevation { get; set; } = new();
    public List<TreeNodePosition> TreeNodes { get; set; } = new();
    public List<Structure> Structures { get; set; } = new();

    public IEnumerable<IMapEntity> Entities() =>
        Layers.Cast<IMapEntity>()
            .Concat(Objects).Concat(Characters).Concat(Relationships).Concat(Titles)
            .Concat(Chunks).Concat(Biomes).Concat(Rivers).Concat(Elevation).Concat(TreeNodes).Concat(Structures);

    public MapDocument ToDocument()
    {
        var document = new MapDocument(Settings);
        document.Reserve(Layers.Count + Objects.Count + Characters.Count + Relationships.Count + Titles.Count + Chunks.Count
            + Biomes.Count + Rivers.Count + Elevation.Count + TreeNodes.Count + Structures.Count + 1, Objects.Count);
        document.Load(Entities());
        return document;
    }
}

public sealed record EntityRef(EntityKind Kind, Guid Id);

// PATCH /api/maps/{id}/changes
public sealed class MapChangesRequest
{
    public long BaseRevision { get; set; }
    public List<IMapEntity> Upserts { get; set; } = new();
    public List<EntityRef> Deletes { get; set; } = new();
}

public sealed class MapChangesResponse
{
    public long Revision { get; set; }
}

// Returned with 400 (validation) or 409 (revision conflict).
public sealed class MapChangesProblem
{
    public long Revision { get; set; }
    public List<string> Errors { get; set; } = new();
}

public sealed class MapSummary
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public float Width { get; set; }
    public float Height { get; set; }
    public bool IsPublished { get; set; }
    // Published, and the gallery has no picture of the map as it is now.
    public bool NeedsThumbnail { get; set; }
    public DateTime UpdatedUtc { get; set; }
}

public sealed class CreateMapRequest
{
    public string? Name { get; set; }
    public bool BaseIsLand { get; set; } = true;
    public float? Width { get; set; }
    public float? Height { get; set; }
}

public sealed class RenameMapRequest
{
    public string Name { get; set; } = string.Empty;
}

public sealed class DeleteMapRequest
{
    public string ConfirmName { get; set; } = string.Empty;
}

public sealed class ShareStatus
{
    public Guid MapId { get; set; }
    public string MapName { get; set; } = string.Empty;
    // The player link's code; also set while the link is off, since turning it on again keeps it.
    public string? ShareCode { get; set; }
    public bool IsOpen { get; set; }
    // Null for a link that lasts until it is turned off (all but old 7-day codes).
    public DateTime? ExpiresUtc { get; set; }
    public bool IsPublished { get; set; }
    public DateTime? PublishedUtc { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
}

public sealed class PublishedMapSummary
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string AuthorName { get; set; } = string.Empty;
    public DateTime PublishedUtc { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
    public float Width { get; set; }
    public float Height { get; set; }
    // The revision of the stored picture (GET /api/gallery/{id}/thumbnail), or null when there is
    // no picture of the map as it is now and the card has to be drawn from the map itself.
    public long? ThumbnailRevision { get; set; }
}

public sealed class MapEngagement
{
    public Guid MapId { get; set; }
    public int ViewCount { get; set; }
    public int LikeCount { get; set; }
    // Whether the signed-in user likes it; false for visitors.
    public bool Liked { get; set; }
}

public sealed class LikeRequest
{
    // false = take back a like given earlier.
    public bool Like { get; set; } = true;
}

// GET /api/maps/{id}/players: someone the owner invited to view the map.
public sealed class MapPlayer
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public DateTime InvitedUtc { get; set; }
}

public sealed class InvitePlayerRequest
{
    public string Username { get; set; } = string.Empty;
}

// GET /api/invited: a map someone else invited the signed-in user to.
public sealed class InvitedMapSummary
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string OwnerName { get; set; } = string.Empty;
    public DateTime InvitedUtc { get; set; }
}

public static class MapJson
{
    // Shared by client and server so both sides agree on names and the geometry encoding.
    public static readonly JsonSerializerOptions Options = Configure(new JsonSerializerOptions(JsonSerializerDefaults.Web));

    public static JsonSerializerOptions Configure(JsonSerializerOptions options)
    {
        options.Converters.Add(new GeometryBlobJsonConverter());
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        options.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
        // Generated metadata first: reflection-based (de)serialization is very slow in the WASM
        // interpreter (a 20k-object snapshot took ~4 s). Anything not listed falls back to reflection.
        options.TypeInfoResolverChain.Insert(0, MapJsonContext.Default);
        if (!options.TypeInfoResolverChain.OfType<DefaultJsonTypeInfoResolver>().Any())
            options.TypeInfoResolverChain.Add(new DefaultJsonTypeInfoResolver());
        return options;
    }
}

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web,
    UseStringEnumConverter = true,
    Converters = new[] { typeof(GeometryBlobJsonConverter) })]
[JsonSerializable(typeof(MapSnapshot))]
[JsonSerializable(typeof(MapChangesRequest))]
[JsonSerializable(typeof(MapChangesResponse))]
[JsonSerializable(typeof(MapChangesProblem))]
[JsonSerializable(typeof(List<IMapEntity>))]
[JsonSerializable(typeof(List<MapSummary>))]
[JsonSerializable(typeof(List<PublishedMapSummary>))]
[JsonSerializable(typeof(ShareStatus))]
[JsonSerializable(typeof(MapEngagement))]
[JsonSerializable(typeof(List<MapPlayer>))]
[JsonSerializable(typeof(List<InvitedMapSummary>))]
[JsonSerializable(typeof(List<Guid>))]
public sealed partial class MapJsonContext : JsonSerializerContext;

// Geometry travels as base64 (TypeScript decodes it into a DataView).
public sealed class GeometryBlobJsonConverter : JsonConverter<GeometryBlob>
{
    public override GeometryBlob? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        reader.TokenType == JsonTokenType.Null ? null : new GeometryBlob(reader.GetBytesFromBase64());

    public override void Write(Utf8JsonWriter writer, GeometryBlob value, JsonSerializerOptions options) =>
        writer.WriteBase64StringValue(value.Span);
}
