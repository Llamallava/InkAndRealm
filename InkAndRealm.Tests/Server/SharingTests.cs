using System.Text.Json;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using InkAndRealm.Tests.Document;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Tests.Server;

// The player link, invited players, and what viewers are sent.
public sealed class SharingTests : IDisposable
{
    private readonly TestDatabase _data = new();
    private readonly UserRow _gm;
    private readonly UserRow _player;
    private readonly MapRow _map;

    public SharingTests()
    {
        _gm = _data.AddUser("Matt");
        _player = _data.AddUser("Laura");
        _map = _data.AddMap(_gm);
    }

    public void Dispose() => _data.Dispose();

    private SharingService Sharing => new(_data.NewContext());
    private PlayerService Players => new(_data.Context);

    // ── The player link ─────────────────────────────────────────────────────────

    [Fact]
    public async Task ThePlayerLinkHasNoExpiryAndWorksUntilTurnedOff()
    {
        var status = await Sharing.OpenAsync(_gm.Id, _map.Id);
        Assert.True(status!.IsOpen);
        Assert.Null(status.ExpiresUtc);
        Assert.Equal(_map.Id, await Sharing.ResolveCodeAsync(status.ShareCode!.ToLowerInvariant()));

        var closed = await Sharing.CloseAsync(_gm.Id, _map.Id);
        Assert.False(closed!.IsOpen);
        Assert.Null(await Sharing.ResolveCodeAsync(status.ShareCode));

        // The link already in the players' chat works again.
        var reopened = await Sharing.OpenAsync(_gm.Id, _map.Id);
        Assert.Equal(status.ShareCode, reopened!.ShareCode);
        Assert.Equal(_map.Id, await Sharing.ResolveCodeAsync(status.ShareCode));
    }

    [Fact]
    public async Task ANewLinkReplacesTheOldOne()
    {
        var old = (await Sharing.OpenAsync(_gm.Id, _map.Id))!.ShareCode;
        var fresh = (await Sharing.OpenAsync(_gm.Id, _map.Id, newCode: true))!.ShareCode;
        Assert.NotEqual(old, fresh);
        Assert.Null(await Sharing.ResolveCodeAsync(old));
        Assert.Equal(_map.Id, await Sharing.ResolveCodeAsync(fresh));
    }

    [Fact]
    public async Task OldSevenDayCodesStillExpireUnlessTurnedOnAgain()
    {
        var code = (await Sharing.OpenAsync(_gm.Id, _map.Id))!.ShareCode;
        await _data.Context.MapShares.ExecuteUpdateAsync(s => s.SetProperty(x => x.ExpiresUtc, DateTime.UtcNow.AddMinutes(-1)));
        Assert.Null(await Sharing.ResolveCodeAsync(code));
        Assert.False((await Sharing.StatusAsync(_gm.Id, _map.Id))!.IsOpen);

        await Sharing.OpenAsync(_gm.Id, _map.Id);
        Assert.Equal(_map.Id, await Sharing.ResolveCodeAsync(code));
    }

    [Fact]
    public async Task OnlyTheOwnerControlsTheLink()
    {
        Assert.Null(await Sharing.OpenAsync(_player.Id, _map.Id));
        Assert.Null(await Sharing.CloseAsync(_player.Id, _map.Id));
        Assert.Null(await Sharing.StatusAsync(_player.Id, _map.Id));
    }

    // ── Invited players ─────────────────────────────────────────────────────────

    [Fact]
    public async Task AnInvitedPlayerSeesTheMapUntilRemoved()
    {
        Assert.False(await Players.IsInvitedAsync(_player.Id, _map.Id));
        Assert.Equal(InviteOutcome.Invited, await Players.InviteAsync(_gm.Id, _map.Id, " laura "));
        Assert.Equal(InviteOutcome.Invited, await Players.InviteAsync(_gm.Id, _map.Id, "Laura"));

        Assert.Equal("Laura", Assert.Single((await Players.ListAsync(_gm.Id, _map.Id))!).Username);
        var invited = Assert.Single(await Players.InvitedMapsAsync(_player.Id));
        Assert.Equal((_map.Id, "Isles", "Matt"), (invited.Id, invited.Name, invited.OwnerName));

        await Players.RemoveAsync(_gm.Id, _map.Id, _player.Id);
        Assert.False(await Players.IsInvitedAsync(_player.Id, _map.Id));
    }

    [Fact]
    public async Task APlayerCanLeave()
    {
        await Players.InviteAsync(_gm.Id, _map.Id, "Laura");
        await Players.LeaveAsync(_player.Id, _map.Id);
        Assert.Empty(await Players.InvitedMapsAsync(_player.Id));
        Assert.Empty((await Players.ListAsync(_gm.Id, _map.Id))!);
    }

    [Fact]
    public async Task InvitationsThatCantWorkAreRefused()
    {
        _data.AddUser("Unconfirmed", confirmed: false);
        Assert.Equal(InviteOutcome.NoSuchUser, await Players.InviteAsync(_gm.Id, _map.Id, "Nobody"));
        Assert.Equal(InviteOutcome.NoSuchUser, await Players.InviteAsync(_gm.Id, _map.Id, null));
        Assert.Equal(InviteOutcome.NoSuchUser, await Players.InviteAsync(_gm.Id, _map.Id, "Unconfirmed"));
        // An address must not reveal whether it has an account.
        Assert.Equal(InviteOutcome.NoSuchUser, await Players.InviteAsync(_gm.Id, _map.Id, "laura@example.com"));
        Assert.Equal(InviteOutcome.IsOwner, await Players.InviteAsync(_gm.Id, _map.Id, "Matt"));
    }

    [Fact]
    public async Task OnlyTheOwnerManagesPlayers()
    {
        var other = _data.AddUser("Travis");
        await Players.InviteAsync(_gm.Id, _map.Id, "Laura");

        Assert.Equal(InviteOutcome.MapNotFound, await Players.InviteAsync(_player.Id, _map.Id, "Travis"));
        Assert.Null(await Players.ListAsync(_player.Id, _map.Id));
        await Players.RemoveAsync(other.Id, _map.Id, _player.Id);
        Assert.True(await Players.IsInvitedAsync(_player.Id, _map.Id));
    }

    [Fact]
    public async Task AMapTakesALimitedNumberOfPlayers()
    {
        for (var i = 0; i < PlayerService.MaxPlayers; i += 1)
        {
            _data.Context.MapPlayers.Add(new MapPlayerRow { MapId = _map.Id, UserId = _data.AddUser($"P{i}").Id });
        }
        await _data.Context.SaveChangesAsync();

        Assert.Equal(InviteOutcome.Full, await Players.InviteAsync(_gm.Id, _map.Id, "Laura"));
        Assert.Equal(InviteOutcome.Invited, await Players.InviteAsync(_gm.Id, _map.Id, "P0"));
    }

    // ── What viewers are sent ───────────────────────────────────────────────────

    [Fact]
    public async Task ViewersReceiveNothingOfGmOnlyAndHiddenLayers()
    {
        var open = new Layer(Guid.NewGuid(), null, "Village", 1, true, false);
        var secret = new Layer(Guid.NewGuid(), null, "SECRET group", 2, true, false, GmOnly: true);
        var nested = new Layer(Guid.NewGuid(), secret.Id, "SECRET nested", 1, true, false);
        var hidden = new Layer(Guid.NewGuid(), null, "SECRET hidden", 3, false, false);
        var ada = TestMaps.Person(open.Id, 10, 10);
        var bandit = TestMaps.Person(secret.Id, 20, 20, "SECRET bandit");
        var camp = TestMaps.Tree(nested.Id, 30, 30);
        // Labels on an open layer, one of them on something secret.
        var village = TestMaps.Label(open.Id, 5, 5, name: "Village");
        var campLabel = TestMaps.Label(open.Id, 30, 31, camp.Id, "SECRET camp");
        await SaveAsync(open, secret, nested, hidden, ada, bandit, camp, village, campLabel,
            TestMaps.Tree(open.Id, 1, 1),
            TestMaps.Label(hidden.Id, 5, 5, name: "SECRET ruin"),
            new Relationship(Guid.NewGuid(), ada.Id, bandit.Id, "ally", "SECRET deal"),
            new Relationship(Guid.NewGuid(), ada.Id, campLabel.Id, "visits", "SECRET visits"),
            new Relationship(Guid.NewGuid(), ada.Id, village.Id, "lives in", "Born here"),
            new TreeNodePosition(Guid.NewGuid(), bandit.Id, 0, 0));

        var viewer = await new MapQueryService(_data.NewContext()).LoadAsync(_map.Id, MapAccess.Viewer);
        var json = JsonSerializer.Serialize(viewer, MapJson.Options);
        Assert.DoesNotContain("SECRET", json);
        Assert.DoesNotContain(bandit.Id.ToString(), json);
        Assert.DoesNotContain(camp.Id.ToString(), json);
        Assert.Equal(open.Id, Assert.Single(viewer!.Layers).Id);
        Assert.Single(viewer.Objects);
        Assert.Equal("Ada", Assert.Single(viewer.Characters).Name);
        Assert.Equal("Born here", Assert.Single(viewer.Relationships).Description);

        // The owner still gets everything, with the flag.
        var owner = await new MapQueryService(_data.NewContext()).LoadAsync(_map.Id, MapAccess.Owner);
        Assert.Equal(4, owner!.Layers.Count);
        Assert.Equal(secret.Id, Assert.Single(owner.Layers, l => l.GmOnly).Id);
        Assert.Equal(2, owner.Characters.Count);
    }

    [Fact]
    public async Task ViewersReadPinNotesButNeverGmNotes()
    {
        var open = new Layer(Guid.NewGuid(), null, "Village", 1, true, false);
        var pin = TestMaps.Label(open.Id, 40, 40, name: "Old well") with { Pin = true, Note = "The water smells of iron.", GmNote = "SECRET: a mimic lives at the bottom." };
        await SaveAsync(open, pin);

        var viewer = await new MapQueryService(_data.NewContext()).LoadAsync(_map.Id, MapAccess.Viewer);
        Assert.DoesNotContain("SECRET", JsonSerializer.Serialize(viewer, MapJson.Options));
        var seen = Assert.Single(viewer!.Titles);
        Assert.True(seen.Pin);
        Assert.Equal("The water smells of iron.", seen.Note);
        Assert.Equal(string.Empty, seen.GmNote);

        // The owner keeps every note, through the database and back.
        var owner = await new MapQueryService(_data.NewContext()).LoadAsync(_map.Id, MapAccess.Owner);
        Assert.Equal(pin, Assert.Single(owner!.Titles));
    }

    // Through the same path as the editor's autosave, JSON included.
    private async Task SaveAsync(params IMapEntity[] entities)
    {
        var request = JsonSerializer.Deserialize<MapChangesRequest>(
            JsonSerializer.Serialize(new MapChangesRequest { BaseRevision = 1, Upserts = entities.ToList() }, MapJson.Options), MapJson.Options)!;
        var result = await new MapChangeService(_data.NewContext()).ApplyAsync(_map.Id, _gm.Id, request);
        Assert.True(result.Outcome == ChangeOutcome.Saved, string.Join("; ", result.Errors));
    }
}
