using Microsoft.EntityFrameworkCore;

namespace InkAndRealm.Server.Data;

public sealed class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options)
        : base(options)
    {
    }

    public DbSet<UserEntity> Users => Set<UserEntity>();
    public DbSet<SessionEntity> Sessions => Set<SessionEntity>();
    public DbSet<MapEntity> Maps => Set<MapEntity>();
    public DbSet<MapShareEntity> MapShares => Set<MapShareEntity>();
    public DbSet<MapLayerEntity> MapLayers => Set<MapLayerEntity>();
    public DbSet<FeatureEntity> Features => Set<FeatureEntity>();
    public DbSet<FeaturePointEntity> FeaturePoints => Set<FeaturePointEntity>();
    public DbSet<TownStructureEntity> TownStructures => Set<TownStructureEntity>();
    public DbSet<FeatureRelationshipEntity> FeatureRelationships => Set<FeatureRelationshipEntity>();
    public DbSet<TreeNodePositionEntity> TreeNodePositions => Set<TreeNodePositionEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<FeatureEntity>()
            .HasDiscriminator<string>("FeatureType")
            .HasValue<TitleFeatureEntity>("Title")
            .HasValue<TreeFeatureEntity>("Tree")
            .HasValue<HouseFeatureEntity>("House")
            .HasValue<LandFeatureEntity>("Land")
            .HasValue<WaterFeatureEntity>("Water")
            .HasValue<BridgeFeatureEntity>("Bridge")
            .HasValue<TownFeatureEntity>("Town")
            .HasValue<CharacterFeatureEntity>("Character")
            .HasValue<AssetFeatureEntity>("Asset")
            .HasValue<ElevationFeatureEntity>("Elevation");

        modelBuilder.Entity<MapEntity>()
            .HasMany(map => map.Features)
            .WithOne(feature => feature.Map)
            .HasForeignKey(feature => feature.MapId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<MapEntity>()
            .HasMany(map => map.Layers)
            .WithOne(layer => layer.Map)
            .HasForeignKey(layer => layer.MapId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<MapEntity>()
            .HasOne(map => map.Share)
            .WithOne(share => share.Map)
            .HasForeignKey<MapShareEntity>(share => share.MapId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<MapLayerEntity>()
            .HasIndex(layer => new { layer.MapId, layer.LayerIndex })
            .IsUnique();

        modelBuilder.Entity<UserEntity>()
            .HasMany(user => user.Maps)
            .WithOne(map => map.User)
            .HasForeignKey(map => map.UserId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<UserEntity>()
            .HasMany(user => user.Sessions)
            .WithOne(session => session.User)
            .HasForeignKey(session => session.UserId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<FeatureEntity>()
            .HasMany(feature => feature.Points)
            .WithOne(point => point.Feature)
            .HasForeignKey(point => point.FeatureId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<TownFeatureEntity>()
            .HasMany(town => town.Structures)
            .WithOne(structure => structure.Town)
            .HasForeignKey(structure => structure.TownFeatureId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<TitleFeatureEntity>()
            .Property(feature => feature.Size)
            .HasColumnName("TitleFeatureEntity_Size");

        // Several feature types have a Size; pin each to its column so adding a new type can't make
        // EF rename an existing one (which would orphan saved sizes).
        modelBuilder.Entity<HouseFeatureEntity>()
            .Property(feature => feature.Size)
            .HasColumnName("Size");

        modelBuilder.Entity<TreeFeatureEntity>()
            .Property(feature => feature.Size)
            .HasColumnName("TreeFeatureEntity_Size");

        modelBuilder.Entity<AssetFeatureEntity>()
            .Property(feature => feature.Size)
            .HasColumnName("AssetFeatureEntity_Size");

        modelBuilder.Entity<LandFeatureEntity>()
            .Property(feature => feature.ElevationType)
            .HasConversion<string>();

        modelBuilder.Entity<WaterFeatureEntity>()
            .Property(feature => feature.WaterType)
            .HasConversion<string>();

        modelBuilder.Entity<BridgeFeatureEntity>()
            .Property(feature => feature.BridgeType)
            .HasConversion<string>();

        modelBuilder.Entity<TownFeatureEntity>()
            .Property(feature => feature.TownType)
            .HasConversion<string>();

        modelBuilder.Entity<TownStructureEntity>()
            .Property(structure => structure.TownStructureType)
            .HasConversion<string>();

        // Generic placed assets: registry ids are short kebab-case strings.
        modelBuilder.Entity<AssetFeatureEntity>(asset =>
        {
            asset.Property(a => a.AssetType).HasMaxLength(64);
            asset.Property(a => a.Style).HasMaxLength(64);
            asset.Property(a => a.Variant).HasMaxLength(64);
        });

        // Elevation regions: every column is prefixed so it can't collide with another feature type's.
        modelBuilder.Entity<ElevationFeatureEntity>(elevation =>
        {
            elevation.Property(e => e.HeightMeters).HasColumnName("ElevationHeightMeters");
            elevation.Property(e => e.SlopeAngle).HasColumnName("ElevationSlopeAngle");
            elevation.Property(e => e.WallStyle).HasColumnName("ElevationWallStyle").HasMaxLength(64);
            elevation.Property(e => e.ShowWallFaces).HasColumnName("ElevationShowWallFaces");
            elevation.Property(e => e.ShowHatching).HasColumnName("ElevationShowHatching");
            elevation.Property(e => e.ShowContours).HasColumnName("ElevationShowContours");
            elevation.Property(e => e.ShowRimOutline).HasColumnName("ElevationShowRimOutline");
            elevation.Property(e => e.ContourIntervalMeters).HasColumnName("ElevationContourIntervalMeters");
        });

        modelBuilder.Entity<FeatureRelationshipEntity>()
            .HasOne(relationship => relationship.SourceCharacter)
            .WithMany(character => character.Relationships)
            .HasForeignKey(relationship => relationship.SourceCharacterId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<FeatureRelationshipEntity>()
            .HasOne(relationship => relationship.TargetFeature)
            .WithMany()
            .HasForeignKey(relationship => relationship.TargetFeatureId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<TreeNodePositionEntity>()
            .HasOne(position => position.Map)
            .WithMany()
            .HasForeignKey(position => position.MapId)
            .OnDelete(DeleteBehavior.Cascade);

        base.OnModelCreating(modelBuilder);
    }
}
