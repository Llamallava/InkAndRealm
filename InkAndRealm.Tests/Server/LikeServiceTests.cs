using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Tests.Server;

public sealed class LikeServiceTests : IDisposable
{
    private readonly TestDatabase _data = new();
    private readonly UserRow _ada;
    private readonly UserRow _bob;
    private readonly MapRow _map;

    public LikeServiceTests()
    {
        _ada = _data.AddUser("Ada");
        _bob = _data.AddUser("Bob");
        _map = _data.AddMap(_ada, published: true);
    }

    public void Dispose() => _data.Dispose();

    private LikeService Service => new(_data.Context);

    private async Task<int> CountAsync()
    {
        await using var db = _data.NewContext();
        return await db.Maps.Where(m => m.Id == _map.Id).Select(m => m.LikeCount).SingleAsync();
    }

    [Fact]
    public async Task AnAccountCountsOnceHoweverOftenItLikes()
    {
        await Service.SetAsync(_bob.Id, _map.Id, like: true);
        await Service.SetAsync(_bob.Id, _map.Id, like: true);
        Assert.Equal(1, await CountAsync());

        await Service.SetAsync(_ada.Id, _map.Id, like: true);
        Assert.Equal(2, await CountAsync());
        Assert.Equal(new[] { _map.Id }, await Service.LikedMapsAsync(_bob.Id));
    }

    [Fact]
    public async Task OnlyALikeThatWasGivenCanBeTakenBack()
    {
        await Service.SetAsync(_ada.Id, _map.Id, like: true);
        await Service.SetAsync(_bob.Id, _map.Id, like: false);
        Assert.Equal(1, await CountAsync());

        await Service.SetAsync(_ada.Id, _map.Id, like: false);
        await Service.SetAsync(_ada.Id, _map.Id, like: false);
        Assert.Equal(0, await CountAsync());
        Assert.Empty(await Service.LikedMapsAsync(_ada.Id));
    }

    [Fact]
    public async Task PrivateAndMissingMapsCantBeLiked()
    {
        var secret = _data.AddMap(_ada, published: false);
        await Service.SetAsync(_bob.Id, secret.Id, like: true);
        await Service.SetAsync(_bob.Id, Guid.NewGuid(), like: true);
        Assert.Equal(0, await _data.Context.MapLikes.CountAsync());
    }
}
