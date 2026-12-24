using System.Collections.Immutable;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Elevation;
using InkAndRealm.Tests.Document;

namespace InkAndRealm.Tests.Server;

public sealed class MapValidationTests
{
    private static readonly MapSettings Settings = TestMaps.Settings(1000, 800);
    private static readonly Guid LayerId = Guid.NewGuid();

    private static List<string> Check(IMapEntity entity) => MapValidation.Check(entity, Settings).ToList();

    [Theory]
    [InlineData("Oak Tree", "oak-tree")]
    [InlineData("  stone__well!! ", "stone-well")]
    [InlineData("---", "fallback")]
    [InlineData(null, "fallback")]
    public void NormalizesAssetIds(string? input, string expected) =>
        Assert.Equal(expected, MapValidation.NormalizeAssetId(input, "fallback"));

    [Fact]
    public void AssetIdsAreCapped()
    {
        var id = MapValidation.NormalizeAssetId(new string('a', 100), "x");
        Assert.Equal(MapValidation.MaxAssetIdLength, id.Length);
        Assert.True(MapValidation.IsAssetId(id));
        Assert.False(MapValidation.IsAssetId("Oak"));
    }

    [Fact]
    public void MapNamesAreTrimmedAndDefaulted()
    {
        Assert.Equal("Untitled realm", MapValidation.NormalizeMapName("   "));
        Assert.Equal("Isles", MapValidation.NormalizeMapName("  Isles "));
        Assert.Equal(MapValidation.MaxNameLength, MapValidation.NormalizeMapName(new string('n', 300)).Length);
    }

    [Fact]
    public void WhatTheEditorCreatesIsValid()
    {
        // The editor's defaults (see Placement.Create and TitleTool) must pass the server's checks.
        Assert.Empty(Check(Settings));
        Assert.Empty(Check(Settings with { Units = MapSettings.Imperial }));
        Assert.NotEmpty(Check(Settings with { Units = "Cubits" }));
        Assert.Empty(Check(new Layer(LayerId, null, "Layer 1", 1, true, false)));
        Assert.Empty(Check(new PlacedObject(Guid.NewGuid(), LayerId, "tree", "oak", "default", 1, 10, 10, 1f, 0f, false, 42)));
        Assert.Empty(Check(TestMaps.Person(LayerId, 10, 10)));
        Assert.Empty(Check(TestMaps.Label(LayerId, 10, 10)));
        Assert.Empty(Check(new Relationship(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "friend, rival", "Old friends.")));
        var region = RegionSource.Create(new[] { new MapPoint(10, 10), new MapPoint(100, 10), new MapPoint(50, 90) }).Normalize();
        Assert.Empty(Check(region.ToEntity(Guid.NewGuid(), LayerId)));
    }

    [Fact]
    public void PositionsMayUseTheMarginButNoMore()
    {
        var margin = 1000 * 0.1f + 10f;
        Assert.Empty(Check(TestMaps.Tree(LayerId, -margin, 800 + margin)));
        Assert.NotEmpty(Check(TestMaps.Tree(LayerId, -margin - 1, 10)));
        Assert.NotEmpty(Check(TestMaps.Tree(LayerId, float.NaN, 10)));
        Assert.NotEmpty(Check(TestMaps.Label(LayerId, 10, 800 + margin + 1)));
    }

    [Fact]
    public void RejectsOutOfRangeFields()
    {
        var tree = TestMaps.Tree(LayerId, 10, 10);
        Assert.NotEmpty(Check(tree with { Size = 6f }));
        Assert.NotEmpty(Check(tree with { Size = 0.05f }));
        Assert.NotEmpty(Check(tree with { Rotation = 360f }));
        Assert.NotEmpty(Check(tree with { Style = "Oak" }));
        Assert.NotEmpty(Check(tree with { AssetVersion = -1 }));

        var person = TestMaps.Person(LayerId, 10, 10);
        Assert.NotEmpty(Check(person with { Name = new string('x', MapValidation.MaxNameLength + 1) }));
        Assert.NotEmpty(Check(person with { Background = new string('x', MapValidation.MaxLongTextLength + 1) }));
        Assert.Empty(Check(person with { Background = new string('x', MapValidation.MaxLongTextLength) }));

        var title = TestMaps.Label(LayerId, 10, 10);
        Assert.NotEmpty(Check(title with { Size = 3.1f }));
        Assert.NotEmpty(Check(title with { Size = 0.4f }));
        Assert.NotEmpty(Check(title with { Note = new string('x', MapValidation.MaxLongTextLength + 1) }));
        Assert.NotEmpty(Check(title with { GmNote = new string('x', MapValidation.MaxLongTextLength + 1) }));
        Assert.Empty(Check(title with { Pin = true, Note = new string('x', MapValidation.MaxLongTextLength), GmNote = "Trap" }));

        var id = Guid.NewGuid();
        Assert.NotEmpty(Check(new Relationship(Guid.NewGuid(), id, id, "self", string.Empty)));
        Assert.NotEmpty(Check(new Relationship(Guid.NewGuid(), id, Guid.NewGuid(), new string('t', 257), string.Empty)));

        var layer = new Layer(LayerId, LayerId, "Loop", 1, true, false);
        Assert.NotEmpty(Check(layer));
        Assert.NotEmpty(Check(layer with { ParentId = null, Name = string.Empty }));
    }

    [Fact]
    public void RejectsBadSettings()
    {
        Assert.NotEmpty(Check(Settings with { Width = MapScale.MinMapSizeMeters - 1 }));
        Assert.NotEmpty(Check(Settings with { Height = MapScale.MaxMapSizeMeters + 1 }));
        Assert.NotEmpty(Check(Settings with { Background = "blue" }));
        Assert.NotEmpty(Check(Settings with { MapStyle = "Neon" }));
        Assert.NotEmpty(Check(Settings with { CoastRoughness = 2f }));
        Assert.NotEmpty(Check(Settings with { Name = string.Empty }));
        Assert.Empty(Check(Settings with { Background = "#AABBCC80", MapStyle = MapSettings.Parchment }));
    }

    [Fact]
    public void RejectsBadElevationSources()
    {
        Assert.NotEmpty(Check(new ElevationSource(Guid.NewGuid(), LayerId, "noise", 1, "{}")));
        Assert.NotEmpty(Check(new ElevationSource(Guid.NewGuid(), LayerId, RegionSource.Kind, 1, "not json")));
        var two = RegionSource.Create(new[] { new MapPoint(1, 1), new MapPoint(2, 2) });
        Assert.NotEmpty(Check(two.ToEntity(Guid.NewGuid(), LayerId)));
        var outside = RegionSource.Create(new[] { new MapPoint(1, 1), new MapPoint(5000, 1), new MapPoint(1, 50) });
        Assert.NotEmpty(Check(outside.ToEntity(Guid.NewGuid(), LayerId)));
    }

    [Fact]
    public void ChecksChunkIdsAndGeometry()
    {
        var owner = Guid.NewGuid();
        var square = GeometryBlob.FromRing(new[] { new MapPoint(0, 0), new MapPoint(10, 0), new MapPoint(10, 10), new MapPoint(0, 10) });
        Assert.Empty(Check(new RegionChunk(RegionChunk.MakeId(owner, 0, 0), owner, 0, 0, square)));
        Assert.NotEmpty(Check(new RegionChunk(Guid.NewGuid(), owner, 0, 0, square)));
        var river = new River(Guid.NewGuid(), LayerId, square, "river", 1, null);
        Assert.NotEmpty(Check(river)); // rivers need stride 3
    }
}

public sealed class RegionSourceTests
{
    [Fact]
    public void RoundTripsThroughItsEntity()
    {
        var source = RegionSource.Create(new[] { new MapPoint(1, 2), new MapPoint(30, 2), new MapPoint(15, 40) }, height: -12f, angle: 35f) with
        {
            VertexSlopeAngles = ImmutableArray.Create<float?>(null, 80f, null),
            WallStyle = "granite",
            ShowContours = true,
            ContourIntervalMeters = 5f
        };
        var entity = source.ToEntity(Guid.NewGuid(), Guid.NewGuid());
        Assert.Equal(RegionSource.Kind, entity.SourceKind);

        var back = RegionSource.FromEntity(entity)!;
        Assert.Equal(source.Points, back.Points.AsEnumerable());
        Assert.Equal(source.VertexSlopeAngles, back.VertexSlopeAngles.AsEnumerable());
        Assert.Equal(-12f, back.HeightMeters);
        Assert.Equal(35f, back.SlopeAngle);
        Assert.Equal("granite", back.WallStyle);
        Assert.True(back.ShowContours);
        Assert.Null(back.ShowHatching);
        Assert.Equal(5f, back.ContourIntervalMeters);
    }

    [Fact]
    public void NormalizeClampsAndFillsAngles()
    {
        var points = Enumerable.Range(0, ElevationRules.MaxPoints + 10).Select(i => new MapPoint(i, i % 7)).ToImmutableArray();
        var source = new RegionSource(points, 1e9f, 500f, ImmutableArray.Create<float?>(0.1f), WallStyle: "  ")
            .Normalize();

        Assert.Equal(ElevationRules.MaxPoints, source.Points.Length);
        Assert.Equal(ElevationRules.MaxPoints, source.VertexSlopeAngles.Length);
        Assert.Equal(ElevationRules.ClampAngle(0.1f), source.VertexSlopeAngles[0]);
        Assert.Null(source.VertexSlopeAngles[1]);
        Assert.Equal(ElevationRules.MaxRelativeHeightMeters, source.HeightMeters);
        Assert.Equal(ElevationRules.MaxSlopeAngle, source.SlopeAngle);
        Assert.Null(source.WallStyle);
    }

    [Fact]
    public void UnknownKindsAndBadJsonAreNull()
    {
        Assert.Null(RegionSource.FromEntity(new ElevationSource(Guid.NewGuid(), Guid.NewGuid(), "noise", 1, "{}")));
        Assert.Null(RegionSource.FromJson("{"));
        Assert.Null(RegionSource.FromJson("{\"points\":[1,2,3]}"));
    }
}
