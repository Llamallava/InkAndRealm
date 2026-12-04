using InkAndRealm.Server.Data;
using InkAndRealm.Shared;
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

    private readonly AppDbContext _context;
    private readonly IWebHostEnvironment _environment;

    public DevController(AppDbContext context, IWebHostEnvironment environment)
    {
        _context = context;
        _environment = environment;
    }

    public sealed record BenchmarkMapResponse(int MapId, int UserId, string Username, string SessionToken, int Objects, int Characters, int Regions);

    // POST api/dev/benchmark-map?objects=20000 → a new map owned by the "benchmark" user.
    [HttpPost("benchmark-map")]
    public async Task<ActionResult<BenchmarkMapResponse>> CreateBenchmarkMap([FromQuery] int objects = 1000)
    {
        if (!_environment.IsDevelopment())
        {
            return NotFound();
        }

        objects = Math.Clamp(objects, 1, 200_000);
        var user = await _context.Users.FirstOrDefaultAsync(u => u.UsernameNormalized == BenchUsername.ToUpperInvariant());
        if (user is null)
        {
            user = new UserEntity
            {
                Username = BenchUsername,
                UsernameNormalized = BenchUsername.ToUpperInvariant(),
                PasswordHash = BCrypt.Net.BCrypt.HashPassword(BenchPassword)
            };
            _context.Users.Add(user);
            await _context.SaveChangesAsync();
        }

        var session = new SessionEntity
        {
            UserId = user.Id,
            Token = Guid.NewGuid().ToString("N"),
            CreatedUtc = DateTime.UtcNow,
            ExpiresUtc = DateTime.UtcNow.AddDays(14)
        };
        _context.Sessions.Add(session);

        var spec = BenchmarkMapGenerator.Generate(objects);
        var map = new MapEntity
        {
            UserId = user.Id,
            Name = spec.Name,
            Width = spec.Width,
            Height = spec.Height
        };

        var land = new LandFeatureEntity { LandType = "plains" };
        AddPoints(land, spec.Land);
        map.Features.Add(land);

        foreach (var region in spec.Regions)
        {
            var feature = new ElevationFeatureEntity { HeightMeters = region.HeightMeters, SlopeAngle = region.SlopeAngle };
            AddPoints(feature, region.Points);
            map.Features.Add(feature);
        }

        foreach (var item in spec.Objects)
        {
            PointFeatureEntity feature = item.AssetType == "house"
                ? new HouseFeatureEntity { HouseType = item.Style, Size = item.Size }
                : new TreeFeatureEntity { TreeType = item.Style, Size = item.Size };
            feature.Seed = item.Seed;
            feature.Points.Add(new FeaturePointEntity { X = item.X, Y = item.Y });
            map.Features.Add(feature);
        }

        var index = 0;
        foreach (var item in spec.Characters)
        {
            index += 1;
            var character = new CharacterFeatureEntity
            {
                CharacterType = item.Style,
                Name = $"Bench character {index}",
                Seed = item.Seed
            };
            character.Points.Add(new FeaturePointEntity { X = item.X, Y = item.Y });
            map.Features.Add(character);
        }

        _context.ChangeTracker.AutoDetectChangesEnabled = false;
        _context.Maps.Add(map);
        await _context.SaveChangesAsync();

        return Ok(new BenchmarkMapResponse(map.Id, user.Id, user.Username, session.Token,
            spec.Objects.Count, spec.Characters.Count, spec.Regions.Count));
    }

    private static void AddPoints(FeatureEntity feature, List<MapPointDto> points)
    {
        for (var i = 0; i < points.Count; i += 1)
        {
            feature.Points.Add(new FeaturePointEntity { X = points[i].X, Y = points[i].Y, SortOrder = i });
        }
    }
}
