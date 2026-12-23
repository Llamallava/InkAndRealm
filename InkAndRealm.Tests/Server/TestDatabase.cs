using InkAndRealm.Server.Data;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Tests.Server;

// An empty in-memory SQLite database with the app's schema. Unlike EF's in-memory provider it
// enforces keys and foreign keys, and runs transactions and ExecuteUpdate/ExecuteDelete.
internal sealed class TestDatabase : IDisposable
{
    private readonly SqliteConnection _connection = new("Data Source=:memory:");

    public TestDatabase()
    {
        _connection.Open();
        Context = NewContext();
        Context.Database.EnsureCreated();
    }

    public AppDbContext Context { get; }

    // Reads what is really stored, past the first context's tracked rows.
    public AppDbContext NewContext() =>
        new(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(_connection).Options);

    public UserRow AddUser(string username, bool confirmed = true)
    {
        var email = $"{username.ToLowerInvariant()}@example.com";
        var user = new UserRow
        {
            Username = username,
            UsernameNormalized = username.ToUpperInvariant(),
            Email = email,
            EmailNormalized = email.ToUpperInvariant(),
            EmailConfirmed = confirmed,
            CreatedUtc = DateTime.UtcNow
        };
        Context.Users.Add(user);
        Context.SaveChanges();
        return user;
    }

    public MapRow AddMap(UserRow owner, bool published = false, string name = "Isles")
    {
        var map = new MapRow { Id = Guid.NewGuid(), OwnerId = owner.Id, Name = name, Revision = 1, Width = 1000, Height = 800, IsPublished = published };
        Context.Maps.Add(map);
        Context.SaveChanges();
        return map;
    }

    public void Dispose()
    {
        Context.Dispose();
        _connection.Dispose();
    }
}
