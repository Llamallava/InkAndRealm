using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace InkAndRealm.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddElevationRegions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Existing maps get the same elevation display defaults as new ones
            // (walls, hatching and rim outline on, contours off at 10 m).
            migrationBuilder.AddColumn<float>(
                name: "ElevationContourIntervalMeters",
                table: "Maps",
                type: "real",
                nullable: false,
                defaultValue: 10f);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowContours",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowHatching",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowRimOutline",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowWallFaces",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<float>(
                name: "ElevationContourIntervalMeters",
                table: "Features",
                type: "real",
                nullable: true);

            migrationBuilder.AddColumn<float>(
                name: "ElevationHeightMeters",
                table: "Features",
                type: "real",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowContours",
                table: "Features",
                type: "bit",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowHatching",
                table: "Features",
                type: "bit",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowRimOutline",
                table: "Features",
                type: "bit",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ElevationShowWallFaces",
                table: "Features",
                type: "bit",
                nullable: true);

            migrationBuilder.AddColumn<float>(
                name: "ElevationSlopeAngle",
                table: "Features",
                type: "real",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ElevationWallStyle",
                table: "Features",
                type: "nvarchar(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<float>(
                name: "SlopeAngle",
                table: "FeaturePoints",
                type: "real",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ElevationContourIntervalMeters",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "ElevationShowContours",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "ElevationShowHatching",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "ElevationShowRimOutline",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "ElevationShowWallFaces",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "ElevationContourIntervalMeters",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationHeightMeters",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationShowContours",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationShowHatching",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationShowRimOutline",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationShowWallFaces",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationSlopeAngle",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "ElevationWallStyle",
                table: "Features");

            migrationBuilder.DropColumn(
                name: "SlopeAngle",
                table: "FeaturePoints");
        }
    }
}
