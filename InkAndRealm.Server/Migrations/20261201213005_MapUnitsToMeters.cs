using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace InkAndRealm.Server.Migrations
{
    /// <inheritdoc />
    // Map coordinates become meters (see InkAndRealm.Shared/MapScale.cs). Older maps used arbitrary
    // units in which a tree was drawn 48 units tall; the oak placeholder is 15 m tall, so one old unit
    // becomes 0.3125 m. That keeps trees (the most common object) the same size relative to the layout.
    // Relationship-graph node positions (TreeNodePositions) are not map coordinates and are untouched.
    public partial class MapUnitsToMeters : Migration
    {
        private const string MetersPerOldUnit = "0.3125";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Maps that never stored a size used the old default (2000 x 1200 units).
            migrationBuilder.Sql($@"
UPDATE Maps SET Width = CASE WHEN Width > 0 THEN Width ELSE 2000 END * {MetersPerOldUnit},
                Height = CASE WHEN Height > 0 THEN Height ELSE 1200 END * {MetersPerOldUnit};
UPDATE FeaturePoints SET X = X * {MetersPerOldUnit}, Y = Y * {MetersPerOldUnit};
UPDATE TownStructures SET RelativeX = RelativeX * {MetersPerOldUnit}, RelativeY = RelativeY * {MetersPerOldUnit};");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql($@"
UPDATE Maps SET Width = Width / {MetersPerOldUnit}, Height = Height / {MetersPerOldUnit};
UPDATE FeaturePoints SET X = X / {MetersPerOldUnit}, Y = Y / {MetersPerOldUnit};
UPDATE TownStructures SET RelativeX = RelativeX / {MetersPerOldUnit}, RelativeY = RelativeY / {MetersPerOldUnit};");
        }
    }
}
