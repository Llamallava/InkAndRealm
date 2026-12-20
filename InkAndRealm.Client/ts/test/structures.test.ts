// Walls and fences (src/shared/structures.ts, structureEdits.ts, structureStyles.ts): expressions
// (same results as C# StructureExpr), arcs, building pieces, picking and the canvas's shape edits.
import { describe, expect, it } from "vitest";
import {
  circlePoints, closeShape, extendShape, insertVertex, moveShape, newShape, rectPoints, removeVertex, shapeJson, splitBulge,
} from "../src/shared/structureEdits";
import { ALL_STRUCTURE_STYLES, evalExpr, structureStyle } from "../src/shared/structureStyles";
import {
  Shape, arcOf, bulgeThrough, buildShape, centreLine, hitStructures, nearestOnShape, parseShape, repeatCentres, segmentLength, skinnedStyle,
} from "../src/shared/structures";

const flat = { ground: () => 0 };
const square = (size = 40, h = 10, t = 2.5): Shape => newShape(rectPoints(100, 100, 100 + size, 100 + size), true, h, t);

describe("structure expressions", () => {
  // The same cases as InkAndRealm.Tests StructureTests.ExpressionsEvaluate.
  it.each([
    ["3", 0, 0, 3],
    ["h + 1", 10, 2, 11],
    ["t / 2 - 0.6", 10, 2.5, 0.65],
    ["max(t * 1.9, 4.5)", 10, 2.5, 4.75],
    ["min(h, 4) * -1", 10, 1, -4],
    ["-(h - t) * 2", 5, 1, -8],
    ["1 / 0", 0, 0, 0],
  ] as const)("%s", (text, h, t, expected) => {
    expect(evalExpr(text, h, t, 99)).toBeCloseTo(expected, 3);
  });

  it("gives the fallback for bad expressions", () => {
    for (const bad of ["h +", "foo", "max(1)", "(h"]) expect(evalExpr(bad, 1, 1, 7)).toBe(7);
  });

  it("finds styles, falling back to the latest version and then the first style", () => {
    expect(structureStyle("castle-wall").id).toBe("castle-wall");
    expect(structureStyle("castle-wall", 999).id).toBe("castle-wall");
    expect(structureStyle("nope").id).toBe(ALL_STRUCTURE_STYLES[0].id);
  });
});

describe("arcs", () => {
  it("bulges to the left of the segment's direction", () => {
    const a = arcOf(0, 0, 20, 0, 1)!;
    expect(a.r).toBeCloseTo(10);
    expect(a.my).toBeCloseTo(10); // (-dy, dx) = +y
    expect(a.sweep).toBeCloseTo(Math.PI);
    expect(arcOf(0, 0, 20, 0, 0)).toBeNull();
  });

  it("finds the bulge through a point", () => {
    expect(bulgeThrough(0, 0, 20, 0, 10, 10)).toBeCloseTo(1);
    expect(bulgeThrough(0, 0, 20, 0, 10, -5)).toBeCloseTo(-0.5);
    expect(bulgeThrough(0, 0, 20, 0, 10, 0)).toBe(0);
  });

  it("measures arcs along the curve", () => {
    const s = newShape([0, 0, 20, 0], false, 3, 1, [1]);
    expect(segmentLength(s, 0)).toBeCloseTo(Math.PI * 10, 3);
    const line = centreLine(s);
    for (let i = 0; i < line.length; i += 2) expect(Math.hypot(line[i] - 10, line[i + 1])).toBeCloseTo(10, 3);
  });

  it("splits an arc into two arcs of the same circle", () => {
    const [b1, b2] = splitBulge(0, 0, 20, 0, 1, 10, 10);
    expect(Math.atan(b1) * 4 + Math.atan(b2) * 4).toBeCloseTo(Math.PI);
    expect(b1).toBeCloseTo(Math.tan(Math.PI / 8));
  });
});

describe("repeats", () => {
  it("fits blocks so both ends get one", () => {
    const c = repeatCentres(0, 10, 0.2, 2.6);
    expect(c[0]).toBeCloseTo(0.1);
    expect(c[c.length - 1]).toBeCloseTo(9.9);
    for (let i = 1; i < c.length; i++) expect(c[i] - c[i - 1]).toBeGreaterThan(2);
  });
});

describe("building", () => {
  it("builds a castle ring into short pieces sorted by where they stand", () => {
    const style = structureStyle("castle-wall");
    const built = buildShape("w", "l", square(80), style, flat)!;
    expect(built).not.toBeNull();
    expect(built.drawables.length).toBeGreaterThan(8);
    for (const d of built.drawables) {
      expect(d.ops.length).toBeGreaterThan(0);
      const [x0, y0, x1, y1] = d.bounds;
      expect(x1).toBeGreaterThan(x0);
      expect(y1).toBeGreaterThan(y0);
      // No piece is drawn more than 10 m along the wall plus its thickness and height.
      expect(Math.min(x1 - x0, y1 - y0)).toBeLessThan(10 + 2.5 + 12 + 1);
    }
    // True scale: the top of the wall stands 10 m (plus battlements) above the ground on screen.
    expect(built.bounds[1]).toBeLessThan(100 - 10);
    expect(built.bounds[1]).toBeGreaterThan(100 - 10 - 4);
    expect(built.maxGround).toBe(0);
  });

  it("puts towers at nodes and makes them taller than the wall", () => {
    const style = structureStyle("castle-wall");
    const s = square(80);
    s.nodes = [{ k: "tower-round" }, null, null, null];
    const built = buildShape("w", "l", s, style, flat)!;
    const tower = built.drawables.find((d) => d.vertex === 0)!;
    expect(tower).toBeDefined();
    expect(tower.bounds[1]).toBeLessThan(100 - 14); // h + 5 above the ground
  });

  it("builds every style, open and closed", () => {
    for (const style of ALL_STRUCTURE_STYLES) {
      const h = style.height.default, t = style.thickness.default;
      expect(buildShape("a", "l", newShape([0, 0, 30, 0, 30, 20], false, h, t), style, flat)?.drawables.length).toBeGreaterThan(0);
      expect(buildShape("b", "l", newShape(rectPoints(0, 0, 30, 20), true, h, t), style, flat)?.drawables.length).toBeGreaterThan(0);
    }
  });

  it("follows the ground it stands on", () => {
    const style = structureStyle("dry-stone-wall");
    const low = buildShape("a", "l", newShape([0, 0, 20, 0], false, 1.3, 0.7), style, flat)!;
    const high = buildShape("a", "l", newShape([0, 0, 20, 0], false, 1.3, 0.7), style, { ground: () => 30 })!;
    expect(high.bounds[1]).toBeCloseTo(low.bounds[1] - 30, 3);
  });

  it("picks the front-most piece under a point", () => {
    const style = structureStyle("castle-wall");
    const built = buildShape("w", "l", square(80), style, flat)!;
    // The south wall's face, a few meters up.
    const hit = hitStructures([built], 140, 180 - 4, 0, () => true);
    expect(hit?.built.id).toBe("w");
    expect(hitStructures([built], 140, 140, 0, () => true)).toBeNull(); // the courtyard
    expect(hitStructures([built], 140, 180 - 4, 0, () => false)).toBeNull();
  });

  it("finds the nearest point of the centre line", () => {
    const n = nearestOnShape(square(40), 120, 95)!;
    expect(n.seg).toBe(0);
    expect(n.dist).toBeCloseTo(5);
    expect(n.x).toBeCloseTo(120);
  });
});

describe("shape edits", () => {
  it("writes JSON C# reads, and reads it back", () => {
    const s = square(40);
    s.nodes[0] = { k: "tower-round", r: 6 };
    s.bulge[1] = 0.25;
    s.segs[2] = { gap: true };
    const back = parseShape(shapeJson(s))!;
    expect(back.closed).toBe(true);
    expect(back.pts).toEqual(s.pts);
    expect(back.nodes[0]).toMatchObject({ k: "tower-round", r: 6 });
    expect(back.bulge[1]).toBeCloseTo(0.25);
    expect(back.segs[2]?.gap).toBe(true);
    // Plain shapes leave the optional arrays out.
    expect(JSON.parse(shapeJson(newShape([0, 0, 1, 0], false, 3, 1)))).toEqual({ pts: [0, 0, 1, 0], h: 3, t: 1 });
  });

  it("inserts a corner keeping the arc and settings of the run", () => {
    const s = newShape([0, 0, 20, 0, 20, 20], false, 3, 1, [1, 0]);
    s.segs[0] = { h: 5 };
    const out = insertVertex(s, 0, 10, 12, { k: "gate" });
    expect(out.pts.length).toBe(8);
    expect(out.pts[2]).toBeCloseTo(10);
    expect(out.pts[3]).toBeCloseTo(10); // projected onto the arc
    expect(out.bulge.length).toBe(3);
    expect(out.segs[0]?.h).toBe(5);
    expect(out.segs[1]?.h).toBe(5);
    expect(out.nodes[1]).toEqual({ k: "gate" });
    expect(segmentLength(out, 0) + segmentLength(out, 1)).toBeCloseTo(segmentLength(s, 0), 3);
  });

  it("removes corners and keeps arrays in step", () => {
    const ring = square(40);
    ring.nodes = [{ k: "a" }, { k: "b" }, { k: "c" }, { k: "d" }];
    const three = removeVertex(ring, 0)!;
    expect(three.pts.length).toBe(6);
    expect(three.bulge.length).toBe(3);
    expect(three.nodes.map((n) => n?.k)).toEqual(["b", "c", "d"]);
    expect(removeVertex(three, 1)).toBeNull(); // a ring needs three corners

    const line = newShape([0, 0, 10, 0, 20, 0], false, 3, 1, [0.2, 0.3]);
    const end = removeVertex(line, 2)!;
    expect(end.pts).toEqual([0, 0, 10, 0]);
    expect(end.bulge).toEqual([0.2]);
    const start = removeVertex(line, 0)!;
    expect(start.bulge).toEqual([0.3]);
  });

  it("extends from either end and closes", () => {
    const line = newShape([0, 0, 10, 0], false, 3, 1);
    const atEnd = extendShape(line, true, [10, 0, 10, 10, 0, 10], "tower-round");
    expect(atEnd.pts).toEqual([0, 0, 10, 0, 10, 10, 0, 10]);
    expect(atEnd.bulge.length).toBe(3);
    expect(atEnd.nodes[3]).toEqual({ k: "tower-round" });
    const atStart = extendShape(line, false, [0, 0, -10, 0], null);
    expect(atStart.pts).toEqual([-10, 0, 0, 0, 10, 0]);
    const closed = closeShape(atEnd);
    expect(closed.closed).toBe(true);
    expect(closed.bulge.length).toBe(4);
  });

  it("moves and makes rectangles and circles", () => {
    expect(moveShape(square(10), 1, 2).pts.slice(0, 2)).toEqual([101, 102]);
    expect(rectPoints(5, 5, 0, 0)).toEqual([0, 0, 5, 0, 5, 5, 0, 5]);
    const c = circlePoints(0, 0, 100);
    const n = c.pts.length / 2;
    expect(n).toBe(Math.min(16, Math.round((2 * Math.PI * 100) / 35))); // one corner per ~35 m, at most 16
    const ring = newShape(c.pts, true, 7, 1.8, c.bulge);
    // Every point of the arcs lies on the circle.
    const line = centreLine(ring);
    for (let i = 0; i < line.length; i += 2) expect(Math.hypot(line[i], line[i + 1])).toBeCloseTo(100, 1);
  });
});

describe("surface assets (skins)", () => {
  const castle = structureStyle("castle-wall");
  const skinned = (): Shape => ({ ...square(), skin: { stone: { s: "weathered-ashlar", v: 1 } } });

  it("round-trips in the JSON C# writes", () => {
    const json = shapeJson(skinned());
    expect(json).toContain('"skin":{"stone":{"s":"weathered-ashlar","v":1}}');
    expect(parseShape(json)?.skin).toEqual({ stone: { s: "weathered-ashlar", v: 1 } });
    // Version 0 (follow the latest) is left out, as C# leaves it out.
    expect(shapeJson({ ...square(), skin: { stone: { s: "blackstone", v: 0 } } })).toContain('"skin":{"stone":{"s":"blackstone"}}');
    expect(parseShape(shapeJson(square()))?.skin).toBeUndefined();
  });

  it("changes the material, never the geometry", () => {
    const plain = buildShape("w", "l", square(), castle, flat)!;
    const worn = buildShape("w", "l", skinned(), castle, flat)!;
    expect(worn.bounds).toEqual(plain.bounds);
    expect(worn.drawables.length).toBe(plain.drawables.length);
    const geometry = (b: typeof plain) => JSON.stringify(b.drawables.map((d) => ({ key: d.key, shadow: d.shadow, ops: d.ops.map((op) => ({ ...op, mat: undefined, topMat: undefined })) })));
    expect(geometry(worn)).toBe(geometry(plain));
    const mats = worn.drawables.flatMap((d) => d.ops.map((op) => ("mat" in op ? op.mat : null))).filter((m) => m);
    expect(mats.some((m) => m!.skin?.style === "weathered-ashlar" && m!.skin.type === "masonry")).toBe(true);
    // Only the material it names: slate roofs and oak doors stay drawn.
    expect(mats.every((m) => !m!.skin || m!.texture === "masonry")).toBe(true);
  });

  it("ignores a skin on a material that can't take one", () => {
    const style = skinnedStyleOf({ slate: { s: "anything", v: 1 } });
    expect(style).toBe(castle);
  });

  function skinnedStyleOf(skin: Record<string, { s: string; v: number }>) {
    return skinnedStyle(castle, skin);
  }
});
