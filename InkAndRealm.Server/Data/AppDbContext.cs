using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace InkAndRealm.Server.Data;

public sealed class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options)
        : base(options)
    {
    }

    public DbSet<UserRow> Users => Set<UserRow>();
    public DbSet<SessionRow> Sessions => Set<SessionRow>();
    public DbSet<AccountTokenRow> AccountTokens => Set<AccountTokenRow>();
    public DbSet<MapRow> Maps => Set<MapRow>();
    public DbSet<MapShareRow> MapShares => Set<MapShareRow>();
    public DbSet<MapLikeRow> MapLikes => Set<MapLikeRow>();
    public DbSet<MapPlayerRow> MapPlayers => Set<MapPlayerRow>();
    public DbSet<MapThumbnailRow> MapThumbnails => Set<MapThumbnailRow>();
    public DbSet<LayerRow> Layers => Set<LayerRow>();
    public DbSet<PlacedObjectRow> PlacedObjects => Set<PlacedObjectRow>();
    public DbSet<CharacterRow> Characters => Set<CharacterRow>();
    public DbSet<RelationshipRow> Relationships => Set<RelationshipRow>();
    public DbSet<TitleRow> Titles => Set<TitleRow>();
    public DbSet<RegionChunkRow> RegionChunks => Set<RegionChunkRow>();
    public DbSet<BiomeRow> Biomes => Set<BiomeRow>();
    public DbSet<RiverRow> Rivers => Set<RiverRow>();
    public DbSet<StructureRow> Structures => Set<StructureRow>();
    public DbSet<ElevationSourceRow> ElevationSources => Set<ElevationSourceRow>();
    public DbSet<TreeNodeRow> TreeNodes => Set<TreeNodeRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<UserRow>(user =>
        {
            user.ToTable("Users");
            user.HasIndex(u => u.UsernameNormalized).IsUnique();
            user.HasIndex(u => u.EmailNormalized).IsUnique();
            user.HasIndex(u => u.GoogleSubject).IsUnique().HasFilter("[GoogleSubject] IS NOT NULL");
            user.Property(u => u.Username).HasMaxLength(64);
            user.Property(u => u.UsernameNormalized).HasMaxLength(64);
            user.Property(u => u.Email).HasMaxLength(254);
            user.Property(u => u.EmailNormalized).HasMaxLength(254);
            user.Property(u => u.PasswordHash).HasMaxLength(128);
            user.Property(u => u.GoogleSubject).HasMaxLength(64);
        });

        modelBuilder.Entity<AccountTokenRow>(token =>
        {
            token.ToTable("AccountTokens");
            token.HasIndex(t => t.TokenHash).IsUnique();
            token.HasIndex(t => new { t.UserId, t.Purpose });
            token.Property(t => t.TokenHash).HasMaxLength(32);
            token.HasOne(t => t.User).WithMany().HasForeignKey(t => t.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<SessionRow>(session =>
        {
            session.ToTable("Sessions");
            session.HasIndex(s => s.TokenHash).IsUnique();
            session.Property(s => s.TokenHash).HasMaxLength(32);
            session.HasOne(s => s.User).WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MapRow>(map =>
        {
            map.ToTable("Maps");
            map.HasKey(m => m.Id);
            map.HasIndex(m => m.OwnerId);
            map.HasIndex(m => new { m.IsPublished, m.PublishedUtc });
            map.Property(m => m.Name).HasMaxLength(128);
            map.Property(m => m.Background).HasMaxLength(16);
            map.Property(m => m.MapStyle).HasMaxLength(16);
            map.Property(m => m.Units).HasMaxLength(16).HasDefaultValue(InkAndRealm.Shared.Document.MapSettings.Metric);
            map.HasOne(m => m.Owner).WithMany().HasForeignKey(m => m.OwnerId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MapShareRow>(share =>
        {
            share.ToTable("MapShares");
            share.HasKey(s => s.MapId);
            share.HasIndex(s => s.ShareCode).IsUnique();
            share.Property(s => s.ShareCode).HasMaxLength(16);
            share.HasOne<MapRow>().WithOne().HasForeignKey<MapShareRow>(s => s.MapId).OnDelete(DeleteBehavior.Cascade);
        });

        // Both go with their map. SQL Server allows only one cascade path from Users (it already runs
        // through Maps), so deleting an account removes that user's rows itself.
        modelBuilder.Entity<MapLikeRow>(like =>
        {
            like.ToTable("MapLikes");
            like.HasKey(l => new { l.MapId, l.UserId });
            like.HasOne(l => l.Map).WithMany().HasForeignKey(l => l.MapId).OnDelete(DeleteBehavior.Cascade);
            like.HasOne(l => l.User).WithMany().HasForeignKey(l => l.UserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<MapPlayerRow>(player =>
        {
            player.ToTable("MapPlayers");
            player.HasKey(p => new { p.MapId, p.UserId });
            player.HasOne(p => p.Map).WithMany().HasForeignKey(p => p.MapId).OnDelete(DeleteBehavior.Cascade);
            player.HasOne(p => p.User).WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<MapThumbnailRow>(thumbnail =>
        {
            thumbnail.ToTable("MapThumbnails");
            thumbnail.HasKey(t => t.MapId);
            thumbnail.Property(t => t.ContentType).HasMaxLength(32);
            thumbnail.HasOne(t => t.Map).WithOne().HasForeignKey<MapThumbnailRow>(t => t.MapId).OnDelete(DeleteBehavior.Cascade);
        });

        Content<LayerRow>(modelBuilder, "Layers", e => e.Property(r => r.Name).HasMaxLength(128));
        Content<PlacedObjectRow>(modelBuilder, "PlacedObjects", e =>
        {
            e.Property(r => r.AssetType).HasMaxLength(64);
            e.Property(r => r.Style).HasMaxLength(64);
            e.Property(r => r.Variant).HasMaxLength(64);
        });
        Content<CharacterRow>(modelBuilder, "Characters", e =>
        {
            e.Property(r => r.Style).HasMaxLength(64);
            e.Property(r => r.Name).HasMaxLength(128);
            e.Property(r => r.Occupation).HasMaxLength(128);
            e.Property(r => r.Background).HasMaxLength(4000);
            e.Property(r => r.Personality).HasMaxLength(4000);
        });
        Content<RelationshipRow>(modelBuilder, "Relationships", e =>
        {
            e.Property(r => r.Type).HasMaxLength(256);
            e.Property(r => r.Description).HasMaxLength(1000);
        });
        Content<TitleRow>(modelBuilder, "Titles", e =>
        {
            e.Property(r => r.Name).HasMaxLength(128);
            e.Property(r => r.Note).HasMaxLength(4000);
            e.Property(r => r.GmNote).HasMaxLength(4000);
        });
        Content<RegionChunkRow>(modelBuilder, "RegionChunks", e => e.HasIndex(r => new { r.MapId, r.OwnerId }));
        Content<BiomeRow>(modelBuilder, "Biomes", e => e.Property(r => r.Style).HasMaxLength(64));
        Content<RiverRow>(modelBuilder, "Rivers", e => e.Property(r => r.Style).HasMaxLength(64));
        Content<ElevationSourceRow>(modelBuilder, "ElevationSources", e => e.Property(r => r.SourceKind).HasMaxLength(32));
        Content<TreeNodeRow>(modelBuilder, "TreeNodes", _ => { });
        Content<StructureRow>(modelBuilder, "Structures", e => e.Property(r => r.Style).HasMaxLength(64));
    }

    // GUID primary key, nonclustered; rows are clustered by map (every query is per map, and random
    // GUIDs would fragment a clustered primary key). Deleting a map deletes its content.
    private static void Content<TRow>(ModelBuilder modelBuilder, string table, Action<EntityTypeBuilder<TRow>> configure)
        where TRow : ContentRow
    {
        modelBuilder.Entity<TRow>(entity =>
        {
            entity.ToTable(table);
            entity.HasKey(r => r.Id).IsClustered(false);
            entity.HasIndex(r => r.MapId).IsClustered();
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.HasOne<MapRow>().WithMany().HasForeignKey(r => r.MapId).OnDelete(DeleteBehavior.Cascade);
            configure(entity);
        });
    }
}
