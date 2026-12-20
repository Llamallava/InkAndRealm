using System.Collections.Immutable;
using InkAndRealm.Server.Services;
using InkAndRealm.Shared.Document;
using InkAndRealm.Shared.Structures;

namespace InkAndRealm.Tests.Document;

// Walls and fences: style expressions, the built-in styles, shapes (normalize, validate, JSON),
// inspector edits, the document and server validation.
public sealed class StructureTests
{
    private static StructureShape Square(float size = 40f, float x = 100f, float y = 100f) =>
        StructureShape.Create(new[] { new MapPoint(x, y), new MapPoint(x + size, y), new MapPoint(x + size, y + size), new MapPoint(x, y + size) }, closed: true, 10f, 2.5f);

    private static StructureShape Line(params float[] xy) =>
        StructureShape.Create(Enumerable.Range(0, xy.Length / 2).Select(i => new MapPoint(xy[i * 2], xy[i * 2 + 1])), closed: false, 10f, 2.5f);

    // ── Expressions ───────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("3", 0, 0, 3)]
    [InlineData("h + 1", 10, 2, 11)]
    [InlineData("t / 2 - 0.6", 10, 2.5, 0.65)]
    [InlineData("max(t * 1.9, 4.5)", 10, 2.5, 4.75)]
    [InlineData("min(h, 4) * -1", 10, 1, -4)]
    [InlineData("-(h - t) * 2", 5, 1, -8)]
    [InlineData("1 / 0", 0, 0, 0)]
    public void ExpressionsEvaluate(string text, float h, float t, float expected)
    {
        Assert.True(StructureExpr.IsValid(text));
        Assert.Equal(expected, StructureExpr.Eval(text, h, t), 3);
    }

    [Theory]
    [InlineData("h +")]
    [InlineData("foo")]
    [InlineData("max(1)")]
    [InlineData("(h")]
    public void BadExpressionsGiveTheFallback(string text)
    {
        Assert.False(StructureExpr.IsValid(text));
        Assert.Equal(7f, StructureExpr.Eval(text, 1, 1, 7f));
    }

    // ── Styles ────────────────────────────────────────────────────────────────────

    [Fact]
    public void BuiltInStylesLoadWithTrueScaleSizes()
    {
        var all = StructureStyles.Latest.ToList();
        Assert.Contains(all, s => s.Id == "castle-wall");
        Assert.Contains(all, s => s.Family == StructureStyles.FenceFamily);
        Assert.Equal(all.Count, all.Select(s => s.Id).Distinct().Count());
        foreach (var style in all)
        {
            Assert.InRange(style.Height.Default, style.Height.Min, style.Height.Max);
            Assert.InRange(style.Thickness.Default, style.Thickness.Min, style.Thickness.Max);
            Assert.InRange(style.Height.Min, StructureRules.MinHeight, StructureRules.MaxHeight);
            Assert.InRange(style.Thickness.Max, StructureRules.MinThickness, StructureRules.MaxThickness);
            foreach (var node in style.Nodes)
            {
                Assert.True(StructureNodeKinds.IsKnown(node.Kind), $"{style.Id}: {node.Kind}");
                foreach (var e in new[] { node.R, node.W, node.D, node.H, node.Gw, node.Gh }.Where(e => e is not null))
                {
                    Assert.True(StructureExpr.IsValid(e), $"{style.Id} {node.Kind}: {e}");
                }
            }
        }
        // A castle wall is a real castle wall: about 10 m to the walkway, meters thick, a gate a
        // cart passes and a man stands in.
        var castle = StructureStyles.Find("castle-wall")!;
        Assert.InRange(castle.Height.Default, 6f, 15f);
        Assert.InRange(castle.Thickness.Default, 1.5f, 4f);
        var gatehouse = castle.Node(StructureNodeKinds.Gatehouse)!;
        Assert.InRange(StructureExpr.Eval(gatehouse.Gw, castle.Height.Default, castle.Thickness.Default), 2.5f, 5f);
        Assert.InRange(StructureExpr.Eval(gatehouse.Gh, castle.Height.Default, castle.Thickness.Default), 3f, 6f);
        // A picket fence comes to about the hip.
        Assert.InRange(StructureStyles.Find("picket-fence")!.Height.Default, 0.8f, 1.3f);
    }

    [Fact]
    public void FindFallsBackToTheLatestVersion()
    {
        var latest = StructureStyles.Find("castle-wall")!;
        Assert.Equal(latest, StructureStyles.Find("castle-wall", 999));
        Assert.Null(StructureStyles.Find("no-such-style"));
    }

    // ── Shapes ────────────────────────────────────────────────────────────────────

    [Fact]
    public void NormalizeDropsRepeatsAndPadsSettings()
    {
        var raw = new StructureShape(
            ImmutableArray.Create(new MapPoint(0, 0), new MapPoint(0, 0), new MapPoint(10, 0), new MapPoint(10, 10), new MapPoint(0, 0)),
            Closed: true, 999f, -1f,
            ImmutableArray.Create(0f, 0.3f, 5f),
            ImmutableArray<StructureSegment?>.Empty,
            ImmutableArray.Create<StructureNode?>(null, null, new StructureNode("bogus"), new StructureNode(StructureNodeKinds.RoundTower, R: 1000f)));
        var s = raw.Normalize();
        Assert.Equal(3, s.Points.Length); // the repeat and the closing repeat are gone
        Assert.Equal(3, s.Bulges.Length);
        Assert.Equal(3, s.Segments.Length);
        Assert.Equal(3, s.Nodes.Length);
        Assert.Equal(StructureRules.MaxHeight, s.Height);
        Assert.Equal(StructureRules.MinThickness, s.Thickness);
        Assert.Equal(StructureRules.MaxBulge, s.Bulges[1]); // the segment from (10,0) kept its bulge, clamped
        Assert.Null(s.Nodes[1]);                              // an unknown kind is dropped
        Assert.Equal(StructureRules.MaxNodeSize, s.Nodes[2]!.R);
        Assert.Equal(s.ToJson(), s.Normalize().ToJson());
    }

    [Fact]
    public void JsonRoundTrips()
    {
        var s = Square().WithNode(0, new StructureNode(StructureNodeKinds.RoundTower, R: 6f, Roof: "cone"))
            .WithSegment(1, new StructureSegment(H: 12f))
            .WithSegment(2, new StructureSegment(Gap: true))
            .WithBulge(3, -0.25f) with { Flip = true };
        var json = s.ToJson();
        var back = StructureShape.FromJson(json)!;
        Assert.Equal(json, back.ToJson());
        Assert.True(back.Closed);
        Assert.True(back.Flip);
        Assert.Equal(6f, back.NodeOf(0)!.R);
        Assert.Equal("cone", back.NodeOf(0)!.Roof);
        Assert.Equal(12f, back.HeightOf(1));
        Assert.True(back.SegmentOf(2)!.Gap);
        Assert.Equal(-0.25f, back.BulgeOf(3));
        // Keys are the short ones the canvas reads.
        Assert.Contains("\"pts\":", json);
        Assert.Contains("\"k\":\"tower-round\"", json);
    }

    [Fact]
    public void ValidateRefusesBadShapes()
    {
        Assert.Null(Square().Validate(1000, 800));
        Assert.NotNull(Line(0, 0).Validate(1000, 800));                       // one point
        Assert.NotNull(Line(0, 0, 5000, 0).Validate(1000, 800));              // far outside the map
        Assert.Null(Line(-50, 10, 20, 10).Validate(1000, 800));               // a little outside is fine
        Assert.NotNull((Square() with { Height = 500f }).Validate(1000, 800)); // not normalized
        Assert.NotNull(StructureShape.FromJson("{\"pts\":[0,0,10,0],\"bulge\":[3]}")!.Validate(1000, 800));
    }

    [Fact]
    public void FromJsonRefusesJunk()
    {
        Assert.Null(StructureShape.FromJson(null));
        Assert.Null(StructureShape.FromJson("not json"));
        Assert.Null(StructureShape.FromJson("{\"pts\":[1,2,3]}"));
        Assert.Null(StructureShape.FromJson(new string(' ', StructureRules.MaxDataLength + 1)));
    }

    [Fact]
    public void LengthsAndAreasAreInMeters()
    {
        var square = Square(40f);
        Assert.Equal(160f, square.Length, 2);
        Assert.Equal(1600f, square.EnclosedArea, 0);
        // A half circle of diameter 20: a bulge of 1.
        var arc = Line(0, 0, 20, 0).WithBulge(0, 1f);
        Assert.Equal(MathF.PI * 10f, arc.Length, 2);
        Assert.Equal(0f, Line(0, 0, 20, 0).EnclosedArea);
    }

    [Fact]
    public void ArcsBulgeToTheLeftOfTheirDirection()
    {
        // From (0,0) to (20,0) a positive bulge bends toward (-dy, dx) = +y.
        var pts = Line(0, 0, 20, 0).WithBulge(0, 1f).Tessellate();
        Assert.Contains(pts, p => p.Y > 9.9f && MathF.Abs(p.X - 10f) < 0.5f);
        Assert.All(pts, p => Assert.True(p.Y >= -1e-3f));
    }

    // ── Inspector edits ───────────────────────────────────────────────────────────

    [Fact]
    public void ClosingAndOpeningKeepSettingsInStep()
    {
        var open = Line(0, 0, 50, 0, 50, 50).WithBulge(1, 0.2f);
        var closed = open.WithClosed(true);
        Assert.True(closed.Closed);
        Assert.Equal(3, closed.SegmentCount);
        Assert.Equal(0.2f, closed.BulgeOf(1));
        Assert.Equal(0f, closed.BulgeOf(2));
        var reopened = closed.WithClosed(false);
        Assert.Equal(open.ToJson(), reopened.ToJson());
        // Two points cannot close.
        Assert.False(Line(0, 0, 10, 0).WithClosed(true).Closed);
    }

    [Fact]
    public void TowersGoOnCornersButNotOnSmoothCurvesOrCrowdedOnes()
    {
        var castle = StructureStyles.Find("castle-wall")!;
        var square = Square(80f).WithNodesAtCorners(castle, StructureNodeKinds.RoundTower);
        Assert.Equal(4, square.CountNodes(n => n.Kind == StructureNodeKinds.RoundTower));

        // A ring of arcs flows smoothly through its vertices: no corners there.
        var n = 8;
        var b = -MathF.Tan(MathF.PI / (2 * n));
        var ring = StructureShape.Create(Enumerable.Range(0, n).Select(i => new MapPoint(500 + 100 * MathF.Cos(i * 2 * MathF.PI / n), 400 + 100 * MathF.Sin(i * 2 * MathF.PI / n))),
            closed: true, 10f, 2.5f, Enumerable.Repeat(b, n));
        Assert.Empty(ring.Corners());

        // Corners 3 m apart can't both have a 9 m tower.
        var tight = Line(0, 0, 50, 0, 50, 3, 100, 3).WithNodesAtCorners(castle, StructureNodeKinds.RoundTower);
        Assert.Equal(3, tight.CountNodes(_ => true)); // both ends, and one of the two close corners

        var cleared = square.WithoutNodes(_ => true);
        Assert.Equal(0, cleared.CountNodes(_ => true));
    }

    [Fact]
    public void RestylingFitsSizesAndDropsNodesTheStyleLacks()
    {
        var castle = StructureStyles.Find("castle-wall")!;
        var picket = StructureStyles.Find("picket-fence")!;
        var walled = Square(80f).WithNodesAtCorners(castle, StructureNodeKinds.RoundTower).WithSegment(0, new StructureSegment(H: 20f));
        var fence = walled.Restyled(picket);
        Assert.InRange(fence.Height, picket.Height.Min, picket.Height.Max);
        Assert.InRange(fence.Thickness, picket.Thickness.Min, picket.Thickness.Max);
        Assert.Equal(0, fence.CountNodes(_ => true));
        Assert.InRange(fence.HeightOf(0), picket.Height.Min, picket.Height.Max);
    }

    [Fact]
    public void MovingShiftsEveryPoint()
    {
        var moved = Square(40f, 100f, 100f).Moved(5f, -3f);
        Assert.Equal(new MapPoint(105f, 97f), moved.Points[0]);
        Assert.Equal(new MapPoint(105f, 137f), moved.Points[3]);
    }

    // ── Document and server ───────────────────────────────────────────────────────

    [Fact]
    public void DocumentIndexesAndCountsStructures()
    {
        var (doc, layer) = TestMaps.WithLayer();
        var wall = new Structure(Guid.NewGuid(), layer.Id, "castle-wall", 1, 42, Square().ToJson());
        doc.Create(wall);
        Assert.Same(wall, doc.Get<Structure>(wall.Id));
        Assert.Single(doc.Structures);
        Assert.Equal(1, doc.CountsOf(layer.Id).Structures);

        var history = new History(doc);
        // Deleting a layer takes its members with it (LayerPanel collects them).
        Assert.Contains(wall.Id, doc.MembersOf(layer.Id));
        history.Execute("Delete", doc.DeleteWithCascade(new[] { layer.Id }.Concat(doc.MembersOf(layer.Id)).ToList()));
        Assert.Empty(doc.Structures);
        history.Undo();
        Assert.NotNull(doc.Get<Structure>(wall.Id));
    }

    [Fact]
    public void ServerValidatesStructures()
    {
        var settings = TestMaps.Settings(1000, 800);
        var layer = Guid.NewGuid();
        var good = new Structure(Guid.NewGuid(), layer, "castle-wall", 1, 1, Square().ToJson());
        Assert.Empty(MapValidation.Check(good, settings));
        Assert.NotEmpty(MapValidation.Check(good with { Style = "Not An Id!" }, settings));
        Assert.NotEmpty(MapValidation.Check(good with { StyleVersion = -1 }, settings));
        Assert.NotEmpty(MapValidation.Check(good with { Data = "{" }, settings));
        Assert.NotEmpty(MapValidation.Check(good with { Data = Line(0, 0, 9000, 0).ToJson() }, settings));
        Assert.NotEmpty(MapValidation.Check(good with { Data = "{\"pts\":[0,0,10,0],\"h\":500}" }, settings));
    }

    // ── Surface assets (skins) ────────────────────────────────────────────────────

    [Fact]
    public void StylesKnowWhichMaterialsTakeASurfaceAsset()
    {
        var castle = StructureStyles.Find("castle-wall")!;
        Assert.Equal("masonry", castle.TextureOf("stone"));
        Assert.Null(castle.TextureOf("slate"));
        Assert.Contains(castle.SkinnableMaterials, m => m.Material == "stone" && m.Type == "masonry");
    }

    [Fact]
    public void SkinsRoundTripWithoutChangingTheShape()
    {
        var plain = Square();
        var skinned = plain.WithSkin("stone", new StructureSkin("weathered-ashlar", 1));
        Assert.Equal(new StructureSkin("weathered-ashlar", 1), skinned.SkinOf("stone"));
        Assert.Contains("\"skin\":{\"stone\":{\"s\":\"weathered-ashlar\",\"v\":1}}", skinned.ToJson());

        var back = StructureShape.FromJson(skinned.ToJson())!.Normalize();
        Assert.Equal(skinned.ToJson(), back.ToJson());
        Assert.Null(back.Validate(1000, 1000));
        // Geometry, size and settings are untouched.
        Assert.Equal(plain.Points.ToArray(), back.Points.ToArray());
        Assert.Equal(plain.Height, back.Height);
        Assert.Equal(plain.Thickness, back.Thickness);

        var drawn = back.WithSkin("stone", null);
        Assert.Null(drawn.Skins);
        Assert.Equal(plain.ToJson(), drawn.ToJson());
    }

    [Fact]
    public void NormalizeDropsBadSkins()
    {
        var shape = Square() with
        {
            Skins = ImmutableSortedDictionary.CreateRange(StringComparer.Ordinal, new[]
            {
                KeyValuePair.Create("stone", new StructureSkin("Not An Id", 1)),
                KeyValuePair.Create("walk", new StructureSkin("flagstones", 0)),
            })
        };
        var normalized = shape.Normalize();
        Assert.Null(normalized.SkinOf("stone"));
        Assert.Equal(new StructureSkin("flagstones", null), normalized.SkinOf("walk"));
        Assert.NotNull(shape.Validate(1000, 1000));
    }

    [Fact]
    public void RestylingKeepsOnlySkinsTheNewStyleTakes()
    {
        var castle = StructureStyles.Find("castle-wall")!;
        var skinned = Square().WithSkin("stone", new StructureSkin("blackstone", 1));
        Assert.NotNull(skinned.Restyled(StructureStyles.Find("town-wall")!, castle).SkinOf("stone"));
        Assert.Null(skinned.Restyled(StructureStyles.Find("palisade")!, castle).Skins);
    }
}
