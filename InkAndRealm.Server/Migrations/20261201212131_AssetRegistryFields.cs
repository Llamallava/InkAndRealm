using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace InkAndRealm.Server.Migrations
{
    /// <inheritdoc />
    public partial class AssetRegistryFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<float>(
                name: "AssetFeatureEntity_Size",
                table: "Features",
                type: "real",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "AssetType",
                table: "Features",
                type: "nvarchar(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "AssetVersion",
                table: "Features",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "MirrorX",
                table: "Features",
                type: "bit",
                nullable: true);

            migrationBuilder.AddColumn<float>(
                name: "Rotation",
                table: "Features",
                type: "real",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Seed",
                table: "Features",
                type: "int",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Style",
                table: "Features",
                type: "nvarchar(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Variant",
                table: "Features",
                type: "nvarchar(64)",
                maxLength: 64,
                nullable: true);

            // Existing placed objects: follow the latest asset version, no rotation, seed 0.
            // (TPH columns are nullable, but these properties are not, so NULL would fail to load.)
            migrationBuilder.Sql(@"
UPDATE Features SET AssetVersion = 0, Rotation = 0, MirrorX = 0, Seed = 0
WHERE FeatureType IN ('Tree', 'House', 'Character');");

            // Style values become asset-registry ids: 'Oak' -> 'oak'.
            migrationBuilder.Sql(@"
UPDATE Features SET TreeType = LOWER(TreeType) WHERE TreeType IS NOT NULL;
UPDATE Features SET HouseType = LOWER(HouseType) WHERE HouseType IS NOT NULL;
UPDATE Features SET CharacterType = LOWER(CharacterType) WHERE CharacterType IS NOT NULL;
UPDATE Features SET LandType = LOWER(LandType) WHERE LandType IS NOT NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Back to the old enum spelling ('oak' -> 'Oak'). Generic assets have no older equivalent.
            migrationBuilder.Sql(@"
DELETE FROM Features WHERE FeatureType = 'Asset';
UPDATE Features SET TreeType = UPPER(LEFT(TreeType, 1)) + SUBSTRING(TreeType, 2, 64) WHERE TreeType IS NOT NULL;
UPDATE Features SET HouseType = UPPER(LEFT(HouseType, 1)) + SUBSTRING(HouseType, 2, 64) WHERE HouseType IS NOT NULL;
UPDATE Features SET CharacterType = UPPER(LEFT(CharacterType, 1)) + SUBSTRING(CharacterType, 2, 64) WHERE CharacterType IS NOT NULL;
UPDATE Features SET LandType = UPPER(LEFT(LandType, 1)) + SUBSTRING(LandType, 2, 64) WHERE LandType IS NOT NULL;");

            migrationBuilder.DropColumn(
                name: "AssetFeatureEntity_Size",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "AssetType",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "AssetVersion",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "MirrorX",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "Rotation",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "Seed",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "Style",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "Variant",
                table: "Features");
        }
    }
}
