using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Tests.Server;

public sealed class ThumbnailServiceTests : IDisposable
{
    private const int Owner = 1;
    private const int Stranger = 2;
    private static readonly byte[] Jpeg = { 0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3 };
    private static readonly byte[] Webp = "RIFF\0\0\0\0WEBPVP8 "u8.ToArray();

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(Guid.NewGuid().ToString())
        .Options);
    private readonly Guid _mapId = Guid.NewGuid();

    public ThumbnailServiceTests()
    {
        _db.Users.Add(new UserRow { Id = Owner, Username = "Ada" });
        _db.Users.Add(new UserRow { Id = Stranger, Username = "Eve" });
        _db.Maps.Add(new MapRow { Id = _mapId, OwnerId = Owner, Name = "Isles", Revision = 5, IsPublished = true });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private ThumbnailService Service => new(_db);

    [Fact]
    public async Task TheOwnersPictureIsServedAndReplaced()
    {
        Assert.Equal(ThumbnailOutcome.Saved, await Service.SaveAsync(Owner, _mapId, 5, Jpeg));
        Assert.Equal("image/jpeg", (await Service.FindAsync(_mapId))!.ContentType);

        Assert.Equal(ThumbnailOutcome.Saved, await Service.SaveAsync(Owner, _mapId, 5, Webp));
        var stored = await Service.FindAsync(_mapId);
        Assert.Equal("image/webp", stored!.ContentType);
        Assert.Equal(Webp, stored.Image);
        Assert.Equal(1, await _db.MapThumbnails.CountAsync());
    }

    [Fact]
    public async Task APictureIsNotServedOnceTheMapHasChanged()
    {
        await Service.SaveAsync(Owner, _mapId, 5, Webp);
        Assert.False((await new MapCatalogService(_db).ListAsync(Owner)).Single().NeedsThumbnail);

        // For example the author hid a layer: the old picture still shows it.
        (await _db.Maps.SingleAsync()).Revision = 6;
        await _db.SaveChangesAsync();

        Assert.Null(await Service.FindAsync(_mapId));
        Assert.True((await new MapCatalogService(_db).ListAsync(Owner)).Single().NeedsThumbnail);
        Assert.Equal(ThumbnailOutcome.Outdated, await Service.SaveAsync(Owner, _mapId, 5, Webp));
    }

    [Fact]
    public async Task APictureIsNotServedOnceTheMapIsUnpublished()
    {
        await Service.SaveAsync(Owner, _mapId, 5, Webp);
        (await _db.Maps.SingleAsync()).IsPublished = false;
        await _db.SaveChangesAsync();

        Assert.Null(await Service.FindAsync(_mapId));
        Assert.False((await new MapCatalogService(_db).ListAsync(Owner)).Single().NeedsThumbnail);
        Assert.Equal(ThumbnailOutcome.NotFound, await Service.SaveAsync(Owner, _mapId, 5, Webp));
    }

    [Fact]
    public async Task OnlyTheOwnerCanSetThePicture()
    {
        Assert.Equal(ThumbnailOutcome.NotFound, await Service.SaveAsync(Stranger, _mapId, 5, Webp));
        Assert.Null(await Service.FindAsync(_mapId));
    }

    [Fact]
    public async Task OnlyImagesOfAReasonableSizeAreStored()
    {
        var huge = new byte[ThumbnailService.MaxBytes + 1];
        Jpeg.CopyTo(huge, 0);
        foreach (var bytes in new[] { Array.Empty<byte>(), "<svg onload=alert(1)>"u8.ToArray(), "<!DOCTYPE html>"u8.ToArray(), huge })
        {
            Assert.Equal(ThumbnailOutcome.Rejected, await Service.SaveAsync(Owner, _mapId, 5, bytes));
        }
        Assert.Null(await Service.FindAsync(_mapId));
    }
}
