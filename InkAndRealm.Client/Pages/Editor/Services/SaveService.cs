using System.Net;
using System.Text.Json;
using InkAndRealm.Client.Services;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using InkAndRealm.Client.State;
using Microsoft.JSInterop;

namespace InkAndRealm.Client.Pages.Editor.Services;

public enum SaveState
{
    Saved,
    Unsaved,
    Saving,
    Offline,
    Conflict,
    Rejected
}

// Autosave (refactor-plan.md, section C). Reads the document and the change tracker; never writes
// to the document and never touches UI state. A flush sends the current values of the pending
// entities; acknowledging clears only the entries that did not change again while it was in flight.
public sealed class SaveService : IAsyncDisposable
{
    public static readonly TimeSpan Debounce = TimeSpan.FromSeconds(2);
    public static readonly TimeSpan MaxDelay = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan[] Backoff = { TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(30) };

    private readonly MapsApi _api;
    private readonly AuthTokenStore _tokens;
    private MapDocument? _document;
    private ChangeTracker? _tracker;
    private Guid _mapId;
    private long _revision;
    private Task? _inFlight;
    private CancellationTokenSource? _timer;
    private DateTime? _firstPendingUtc;
    private int _failures;
    private long? _conflictRevision; // the server's revision when a save was refused as a conflict
    private bool _disposed;

    public SaveService(MapsApi api, AuthTokenStore tokens)
    {
        _api = api;
        _tokens = tokens;
    }

    public SaveState State { get; private set; } = SaveState.Saved;
    public int PendingCount => _tracker?.Count ?? 0;
    public long Revision => _revision;
    public string? LastError { get; private set; }
    public DateTime? LastSavedUtc { get; private set; }
    public event Action? StateChanged;

    public void Attach(Guid mapId, long revision, MapDocument document, ChangeTracker tracker)
    {
        _mapId = mapId;
        _revision = revision;
        _document = document;
        _tracker = tracker;
        _tracker.Changed += OnTrackerChanged;
    }

    private void SetState(SaveState state)
    {
        if (State == state && state != SaveState.Unsaved) return;
        State = state;
        StateChanged?.Invoke();
    }

    private void OnTrackerChanged()
    {
        if (_tracker is null || _disposed) return;
        if (!_tracker.HasPending)
        {
            _firstPendingUtc = null;
            if (_inFlight is null && State is SaveState.Unsaved) SetState(SaveState.Saved);
            return;
        }

        if (State is SaveState.Conflict or SaveState.Rejected) { StateChanged?.Invoke(); return; }
        _firstPendingUtc ??= DateTime.UtcNow;
        if (_inFlight is null && State != SaveState.Offline) SetState(SaveState.Unsaved);
        else StateChanged?.Invoke();
        if (State != SaveState.Offline) Schedule();
    }

    // Saves 2 s after the last change, but at most 20 s after the first unsaved one.
    private void Schedule()
    {
        var now = DateTime.UtcNow;
        var delay = Debounce;
        if (_firstPendingUtc is { } first)
        {
            var deadline = first + MaxDelay - now;
            if (deadline < delay) delay = deadline < TimeSpan.Zero ? TimeSpan.Zero : deadline;
        }
        Restart(delay);
    }

    private void Restart(TimeSpan delay)
    {
        _timer?.Cancel();
        var cts = new CancellationTokenSource();
        _timer = cts;
        _ = Task.Delay(delay, cts.Token).ContinueWith(t =>
        {
            if (!t.IsCanceled && !_disposed) _ = FlushAsync();
        }, TaskScheduler.Default);
    }

    // Sends everything pending now (Ctrl+S, leaving the page). Waits for an earlier flush first.
    public async Task FlushAsync()
    {
        if (_disposed || _tracker is null || _document is null) return;
        while (_inFlight is not null)
        {
            await _inFlight;
        }
        if (!_tracker.HasPending || State is SaveState.Conflict or SaveState.Rejected) return;
        _timer?.Cancel();
        var task = SendAsync();
        _inFlight = task;
        try
        {
            await task;
        }
        finally
        {
            _inFlight = null;
        }
    }

    private MapChangesRequest BuildRequest(IReadOnlyDictionary<Guid, PendingChange> snapshot)
    {
        var request = new MapChangesRequest { BaseRevision = _revision };
        foreach (var (id, pending) in snapshot)
        {
            if (pending.Kind == PendingKind.Delete)
            {
                request.Deletes.Add(new EntityRef(pending.EntityKind, id));
            }
            else if (_document!.Get(id) is { } entity)
            {
                request.Upserts.Add(entity);
            }
        }
        return request;
    }

    private async Task SendAsync()
    {
        var snapshot = _tracker!.Snapshot();
        var request = BuildRequest(snapshot);
        SetState(SaveState.Saving);
        MapsApi.SaveResult result;
        try
        {
            result = await _api.SaveChangesAsync(_mapId, request);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            Fail(ex.Message);
            return;
        }

        if (result.Ok)
        {
            _revision = result.Revision;
            _failures = 0;
            LastError = null;
            LastSavedUtc = DateTime.UtcNow;
            _tracker.Acknowledge(snapshot);
            if (_tracker.HasPending)
            {
                _firstPendingUtc = DateTime.UtcNow;
                SetState(SaveState.Unsaved);
                Schedule();
            }
            else
            {
                _firstPendingUtc = null;
                SetState(SaveState.Saved);
            }
            return;
        }

        switch (result.Status)
        {
            case HttpStatusCode.Conflict:
                LastError = "This map changed in another tab or window.";
                _conflictRevision = result.Revision;
                SetState(SaveState.Conflict);
                break;
            case HttpStatusCode.BadRequest:
                LastError = string.Join(" ", result.Errors);
                Console.Error.WriteLine($"Save rejected: {LastError}");
                SetState(SaveState.Rejected);
                break;
            case HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.NotFound:
                LastError = "You no longer have access to this map. Sign in again to keep editing.";
                SetState(SaveState.Rejected);
                break;
            default:
                Fail(string.Join(" ", result.Errors));
                break;
        }
    }

    private void Fail(string message)
    {
        LastError = message;
        var wait = Backoff[Math.Min(_failures, Backoff.Length - 1)];
        _failures += 1;
        SetState(SaveState.Offline);
        Restart(wait);
    }

    // After a conflict, the user chose to keep this tab's changes: they are saved on top of the
    // newer version (whatever else changed there stays; the same items get this tab's values).
    public async Task OverwriteAsync()
    {
        if (State != SaveState.Conflict || _conflictRevision is not { } revision) return;
        _revision = revision;
        _conflictRevision = null;
        LastError = null;
        SetState(SaveState.Unsaved);
        await FlushAsync();
    }

    // Retry now after a rejection or conflict was resolved by the user (e.g. reloading is declined).
    public void RetryNow()
    {
        if (State is SaveState.Rejected or SaveState.Offline)
        {
            SetState(SaveState.Unsaved);
            _ = FlushAsync();
        }
    }

    // The tab was hidden: save now while the page is still alive.
    [JSInvokable]
    public void OnHidden()
    {
        if (_disposed || _tracker?.HasPending != true) return;
        _ = FlushAsync();
    }

    // The page is being unloaded: the request goes out with fetch(keepalive), which outlives the page
    // (ts/src/editor/saveHooks.ts). Returns null when there is nothing to send. Not acknowledged:
    // the page is gone.
    [JSInvokable]
    public KeepalivePayload? BuildKeepalivePayload()
    {
        if (_disposed || _tracker is null || _document is null || !_tracker.HasPending) return null;
        if (State is SaveState.Conflict or SaveState.Rejected) return null;
        var json = JsonSerializer.Serialize(BuildRequest(_tracker.Snapshot()), MapJson.Options);
        // keepalive bodies are capped at 64 KB.
        if (json.Length > 60_000 || _api.BaseAddress is null) return null;
        return new KeepalivePayload(new Uri(_api.BaseAddress, $"api/maps/{_mapId}/changes").ToString(), _tokens.Token, json);
    }

    public sealed record KeepalivePayload(string Url, string? Token, string Body);
    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        if (_tracker?.HasPending == true && State is not (SaveState.Conflict or SaveState.Rejected))
        {
            await FlushAsync();
        }
        _disposed = true;
        _timer?.Cancel();
        if (_tracker is not null) _tracker.Changed -= OnTrackerChanged;
    }
}
