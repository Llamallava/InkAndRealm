using InkAndRealm.Server.Auth;
using InkAndRealm.Server.Data;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Dev;

// Development-only helpers (404 in any other environment).
[ApiController]
[ApiExplorerSettings(IgnoreApi = true)]
[Route("api/dev")]
public sealed class DevController : ControllerBase
{
    private const string BenchUsername = "benchmark";
    private const string BenchPassword = "benchmark";

    private readonly AppDbContext _db;
    private readonly MapCatalogService _catalog;
    private readonly IWebHostEnvironment _environment;

    public DevController(AppDbContext db, MapCatalogService catalog, IWebHostEnvironment environment)
    {
        _db = db;
        _catalog = catalog;
        _environment = environment;
    }

    public sealed record BenchmarkMapResponse(Guid MapId, int UserId, string Username, string SessionToken, int Objects, int Characters, int Regions);

    // POST api/dev/benchmark-map?objects=20000 → a new map owned by the "benchmark" user.
    [HttpPost("benchmark-map")]
    public async Task<ActionResult<BenchmarkMapResponse>> CreateBenchmarkMap([FromQuery] int objects = 1000)
    {
        if (!_environment.IsDevelopment())
        {
            return NotFound();
        }

        objects = Math.Clamp(objects, 1, 200_000);
        var user = await EnsureConfirmedUserAsync(BenchUsername, BenchPassword);
        var token = await SessionTokens.CreateSessionAsync(_db, user.Id);
        var spec = BenchmarkMapGenerator.Generate(objects);
        var summary = await _catalog.CreateAsync(user.Id, new CreateMapRequest
        {
            Name = spec.Name,
            Width = spec.Width,
            Height = spec.Height,
            BaseIsLand = true
        });

        var layers = await _db.Layers.AsNoTracking().Where(l => l.MapId == summary.Id).ToListAsync();
        Guid LayerNamed(string name) => layers.First(l => l.Name == name).Id;
        var terrain = LayerNamed("Terrain");
        var settlements = LayerNamed("Settlements");
        var people = LayerNamed("Characters");

        _db.ChangeTracker.AutoDetectChangesEnabled = false;
        foreach (var region in spec.Regions)
        {
            // The generator's ids are the same for every map of this size; each map needs its own.
            var source = RegionSource.Create(region.Points, region.HeightMeters, region.SlopeAngle).ToEntity(Guid.NewGuid(), terrain);
            var row = new ElevationSourceRow { Id = source.Id, MapId = summary.Id };
            row.CopyFrom(source);
            _db.ElevationSources.Add(row);
        }

        var rng = new Random(objects);
        foreach (var item in spec.Objects)
        {
            var row = new PlacedObjectRow { Id = Guid.NewGuid(), MapId = summary.Id };
            row.CopyFrom(new PlacedObject(row.Id, item.AssetType == "house" ? settlements : terrain, item.AssetType, item.Style,
                "default", 0, item.X, item.Y, item.Size, 0f, rng.NextDouble() < 0.5, item.Seed));
            _db.PlacedObjects.Add(row);
        }

        var index = 0;
        foreach (var item in spec.Characters)
        {
            index += 1;
            var row = new CharacterRow { Id = Guid.NewGuid(), MapId = summary.Id };
            row.CopyFrom(new Character(row.Id, people, item.Style, 0, item.X, item.Y, 1f, item.Seed,
                $"Bench character {index}", string.Empty, string.Empty, string.Empty));
            _db.Characters.Add(row);
        }

        await _db.SaveChangesAsync();
        return Ok(new BenchmarkMapResponse(summary.Id, user.Id, user.Username, token,
            spec.Objects.Count, spec.Characters.Count, spec.Regions.Count));
    }

    // POST api/dev/test-user?username=e2e123 → a signed-in session for a confirmed user (created if
    // missing, email <username>@dev.inkandrealm.local), skipping the emailed confirmation link.
    [HttpPost("test-user")]
    public async Task<ActionResult<AuthResponse>> CreateTestUser([FromQuery] string username, [FromQuery] string password = "dev-password-123")
    {
        if (!_environment.IsDevelopment())
        {
            return NotFound();
        }

        if (string.IsNullOrWhiteSpace(username) || username.Length > 40 || username.Contains('@'))
        {
            return BadRequest("Pass ?username= (up to 40 characters, no @).");
        }

        var user = await EnsureConfirmedUserAsync(username.Trim(), password);
        var token = await SessionTokens.CreateSessionAsync(_db, user.Id);
        return Ok(new AuthResponse { UserId = user.Id, Username = user.Username, Email = user.Email, SessionToken = token });
    }

    private async Task<UserRow> EnsureConfirmedUserAsync(string username, string password)
    {
        var normalized = username.ToUpperInvariant();
        var user = await _db.Users.FirstOrDefaultAsync(u => u.UsernameNormalized == normalized);
        if (user is not null)
        {
            return user;
        }

        var email = $"{new string(username.Where(char.IsLetterOrDigit).ToArray()).ToLowerInvariant()}-{Guid.NewGuid().ToString("N")[..6]}@dev.inkandrealm.local";
        user = new UserRow
        {
            Username = username,
            UsernameNormalized = normalized,
            Email = email,
            EmailNormalized = email.ToUpperInvariant(),
            EmailConfirmed = true,
            PasswordHash = Passwords.Hash(password),
            CreatedUtc = DateTime.UtcNow
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }
}
