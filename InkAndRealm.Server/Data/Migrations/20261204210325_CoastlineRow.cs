using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace InkAndRealm.Server.Data.Migrations
{
    /// <inheritdoc />
    public partial class CoastlineRow : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "CoastLocked",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "CoastVisible",
                table: "Maps",
                type: "bit",
                nullable: false,
                defaultValue: true); // existing maps keep their coastline shown
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CoastLocked",
                table: "Maps");

            migrationBuilder.DropColumn(
                name: "CoastVisible",
                table: "Maps");
        }
    }
}
