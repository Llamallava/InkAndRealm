using System.Globalization;
using System.Text.Json;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Api;
using InkAndRealm.Shared.Document;

namespace InkAndRealm.Tests.Server;

// Feet and miles (D&D's units) for new maps; meters for maps made before units existed.
public sealed class UnitsTests : IDisposable
{
    private readonly TestDatabase _data = new();
    private readonly CultureInfo _culture = CultureInfo.CurrentCulture;

    // The formats use the reader's culture; these expect "1.5" and "1,000".
    public UnitsTests() => CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;

    public void Dispose()
    {
        CultureInfo.CurrentCulture = _culture;
        _data.Dispose();
    }

    [Fact]
    public async Task NewMapsUseFeetAndOldMapsKeepMeters()
    {
        var gm = _data.AddUser("Matt");
        var created = await new MapCatalogService(_data.NewContext()).CreateAsync(gm.Id, new CreateMapRequest { Name = "Sword Coast" });
        var fresh = (await new MapQueryService(_data.NewContext()).LoadAsync(created.Id, MapAccess.Owner))!.Settings;
        Assert.Equal(MapSettings.Imperial, fresh.Units);
        Assert.Equal(20f * MapScale.MetersPerFoot, fresh.Elevation.ContourIntervalMeters, 3);

        var old = _data.AddMap(gm);
        Assert.Equal(MapSettings.Metric, (await new MapQueryService(_data.NewContext()).LoadAsync(old.Id, MapAccess.Owner))!.Settings.Units);
    }

    [Fact]
    public async Task UnitsAreSavedWithTheMap()
    {
        var gm = _data.AddUser("Matt");
        var created = await new MapCatalogService(_data.NewContext()).CreateAsync(gm.Id, new CreateMapRequest { Name = "Waterdeep" });
        var settings = (await new MapQueryService(_data.NewContext()).LoadAsync(created.Id, MapAccess.Owner))!.Settings;
        var request = JsonSerializer.Deserialize<MapChangesRequest>(JsonSerializer.Serialize(
            new MapChangesRequest { BaseRevision = 1, Upserts = [settings with { Units = MapSettings.Metric }] }, MapJson.Options), MapJson.Options)!;
        var result = await new MapChangeService(_data.NewContext()).ApplyAsync(created.Id, gm.Id, request);
        Assert.True(result.Outcome == ChangeOutcome.Saved, string.Join("; ", result.Errors));
        Assert.Equal(MapSettings.Metric, (await new MapQueryService(_data.NewContext()).LoadAsync(created.Id, MapAccess.Owner))!.Settings.Units);
    }

    [Theory]
    [InlineData(1.524f, "5 ft")]
    [InlineData(0.1524f, "6 in")]
    [InlineData(91.44f, "300 ft")]
    [InlineData(2414.016f, "1.5 mi")]
    [InlineData(321868.8f, "200 mi")]
    public void DistancesInFeetAndMiles(float meters, string expected) =>
        Assert.Equal(expected, MapScale.FormatDistance(meters, MapSettings.Imperial));

    [Fact]
    public void MetricIsUnchanged()
    {
        Assert.Equal(MapScale.FormatDistance(1900f), MapScale.FormatDistance(1900f, MapSettings.Metric));
        Assert.Equal("1.9 km", MapScale.FormatDistance(1900f, MapSettings.Metric));
        Assert.Equal("12", MapScale.InputText(12f, MapSettings.Metric));
    }

    [Fact]
    public void HeightsStayInFeetAndInputsConvert()
    {
        Assert.Equal("1,000 ft", MapScale.FormatHeight(304.8f, MapSettings.Imperial));
        Assert.Equal("+30 ft", ElevationRules.FormatHeight(9.144f, MapSettings.Imperial));
        Assert.Equal("5", MapScale.InputText(1.524f, MapSettings.Imperial));
        Assert.Equal(1.524f, MapScale.FromInput(5f, MapSettings.Imperial), 4);
        Assert.Equal("ft", MapScale.InputUnit(MapSettings.Imperial));
        Assert.Equal("2 acres", MapScale.FormatArea(8093.72f, MapSettings.Imperial));
        Assert.Equal("900 sq ft", MapScale.FormatArea(83.6127f, MapSettings.Imperial));
    }
}
