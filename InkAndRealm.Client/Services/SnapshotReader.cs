using System.Text.Json;
using InkAndRealm.Shared.Api;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Services;

// Turns snapshot JSON bytes into a MapSnapshot. The browser parses the JSON and packs the placed
// objects (ObjectPack), because System.Text.Json in the WebAssembly interpreter needs seconds for a
// big map; only the small rest goes through System.Text.Json here. Falls back to plain
// deserialization if the script can't run.
public static class SnapshotReader
{
    public static async Task<MapSnapshot?> ReadAsync(IJSRuntime js, byte[] json)
    {
        try
        {
            var module = await js.InvokeAsync<IJSObjectReference>("import", "./js/dist/editor.js");
            try
            {
                var envelope = await module.InvokeAsync<byte[]>("splitSnapshot", json);
                return ObjectPack.ReadSplitSnapshot(envelope);
            }
            finally
            {
                await module.DisposeAsync();
            }
        }
        catch (Exception ex) when (ex is JSException or FormatException or JsonException)
        {
            Console.Error.WriteLine($"Fast snapshot read failed, using the slow path: {ex.Message}");
        }
        return JsonSerializer.Deserialize<MapSnapshot>(json, MapJson.Options);
    }
}
