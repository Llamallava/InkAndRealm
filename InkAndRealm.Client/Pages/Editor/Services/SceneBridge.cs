using System.Text.Json;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Pages.Editor.Services;

// The link between the document (C#) and the canvas (TypeScript, wwwroot/js/dist/editor.js).
// After every applied change it sends a delta; the canvas sends intents back through OnIntent.
// Plain pointer movement never crosses (refactor-plan.md, section E).
public sealed class SceneBridge : IAsyncDisposable
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);
    private readonly IJSRuntime _js;
    private IJSObjectReference? _module;
    private IJSObjectReference? _editor;
    private DotNetObjectReference<SceneBridge>? _self;
    private Func<CanvasIntent, Task>? _handler;
    private MapDocument? _document;
    private bool _disposed;

    public SceneBridge(IJSRuntime js)
    {
        _js = js;
    }

    public bool IsReady => _editor is not null && !_disposed;

    public sealed class Options
    {
        public bool ReadOnly { get; set; }
        public bool HighlightCharacters { get; set; }
        public bool ClickableCharacters { get; set; }
    }

    public async Task InitAsync(ElementReference host, Options options, Func<CanvasIntent, Task> handler)
    {
        _handler = handler;
        _module ??= await _js.InvokeAsync<IJSObjectReference>("import", "./js/dist/editor.js");
        _self = DotNetObjectReference.Create(this);
        _editor = await _module.InvokeAsync<IJSObjectReference>("createEditor", host, options, _self);
    }

    // Sends the snapshot (the server's JSON bytes, parsed natively in TypeScript) and follows the document.
    public async Task LoadAsync(byte[] snapshotJson, MapDocument document)
    {
        if (_editor is null) return;
        if (_document is not null) _document.Changed -= OnDocumentChanged;
        _document = document;
        await _editor.InvokeVoidAsync("load", snapshotJson);
        document.Changed += OnDocumentChanged;
    }

    private sealed class DeltaDto
    {
        public List<IMapEntity> Upserts { get; } = new();
        public List<EntityRef> Deletes { get; } = new();
    }

    private void OnDocumentChanged(ChangeSet changeSet, ChangeDirection direction)
    {
        if (_editor is null || _disposed) return;
        var delta = new DeltaDto();
        foreach (var change in changeSet.Changes)
        {
            var value = direction == ChangeDirection.Forward ? change.After : change.Before;
            if (value is null) delta.Deletes.Add(new EntityRef(change.Kind, change.Id));
            else delta.Upserts.Add(value);
        }
        var json = JsonSerializer.Serialize(delta, MapJson.Options);
        Call("applyDelta", json);
    }

    [JSInvokable]
    public async Task OnIntent(string json)
    {
        var intent = CanvasIntent.Parse(json);
        if (intent is null || _handler is null || _disposed) return;
        await _handler(intent);
    }

    // Synchronous when the runtime allows it (WebAssembly), so deltas reach the canvas in order and
    // before the intent that caused them resolves.
    private void Call(string method, params object?[] args)
    {
        if (_editor is null || _disposed) return;
        if (_editor is IJSInProcessObjectReference inProcess)
        {
            inProcess.InvokeVoid(method, args);
        }
        else
        {
            _ = _editor.InvokeVoidAsync(method, args).AsTask();
        }
    }

    public void SetTool(string name, object? options = null) =>
        Call("setTool", name, options is null ? null : JsonSerializer.Serialize(options, options.GetType(), WebJson));

    // Cast to object: a bare string[] would bind to the params array itself and spread into
    // separate arguments.
    public void SetSelection(IEnumerable<Guid> ids) => Call("setSelection", (object)ids.Select(id => id.ToString()).ToArray());

    public void SetOverlayShapes(IReadOnlyList<OverlayShape> shapes) => Call("setOverlayShapes", JsonSerializer.Serialize(shapes, WebJson));

    public void SetHighlightCharacters(bool on) => Call("setHighlightCharacters", on);

    public void Fit() => Call("fit");

    public void ZoomBy(float factor) => Call("zoomBy", factor);

    public void CenterOn(float x, float y, float? zoom = null) => Call("centerOn", x, y, zoom);

    public void Focus() => Call("focus");

    // Saves on tab hide and page close (ts/src/editor/saveHooks.ts). Dispose the result to remove them.
    public async Task<IJSObjectReference?> InstallSaveHooksAsync<T>(DotNetObjectReference<T> target) where T : class
    {
        _module ??= await _js.InvokeAsync<IJSObjectReference>("import", "./js/dist/editor.js");
        return await _module.InvokeAsync<IJSObjectReference>("installSaveHooks", target);
    }

    // Focuses a text field by element id and selects its text.
    public async Task SelectTextAsync(string elementId)
    {
        _module ??= await _js.InvokeAsync<IJSObjectReference>("import", "./js/dist/editor.js");
        await _module.InvokeVoidAsync("selectText", elementId);
    }

    // Adds a starter land mass around the middle of the view. The canvas computes it and sends it
    // back as a "region" intent (shape "generate"); false when nothing changed.
    public async Task<bool> GenerateLandAsync(int seed)
    {
        if (_editor is null || _disposed) return false;
        return await _editor.InvokeAsync<bool>("generateLand", seed);
    }

    // Draws the whole map at this size and downloads it as fileName (the bytes stay in the browser).
    public async Task<bool> ExportPngAsync(int longSidePx, string fileName)
    {
        if (_editor is null) return false;
        return await _editor.InvokeAsync<bool>("exportPng", longSidePx, fileName);
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        if (_document is not null) _document.Changed -= OnDocumentChanged;
        try
        {
            if (_editor is not null)
            {
                await _editor.InvokeVoidAsync("dispose");
                await _editor.DisposeAsync();
            }
            if (_module is not null) await _module.DisposeAsync();
        }
        catch (JSDisconnectedException)
        {
        }
        catch (ObjectDisposedException)
        {
        }
        _self?.Dispose();
    }
}

// An outline drawn on the canvas overlay (elevation regions while editing, title areas, ...).
public sealed class OverlayShape
{
    public float[] Points { get; set; } = Array.Empty<float>();
    public bool Closed { get; set; } = true;
    public bool Flat { get; set; }
    public float BaseZ { get; set; }
    public string? Stroke { get; set; }
    public string? Fill { get; set; }
    public float Width { get; set; } = 1.5f;
    public float[]? Dash { get; set; }
}
