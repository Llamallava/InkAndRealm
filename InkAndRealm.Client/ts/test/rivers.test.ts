// River math (src/shared/rivers.ts): drawing, centerline, outline, snapping and the water test.
import { describe, expect, it } from "vitest";
import { bytesToBase64, encodeBytes } from "../src/shared/geometryBlob";
import { MapMirror } from "../src/shared/mirror";
import { bounds, centerline, isWater, nearestOn, outline, riverAt, simplify, taper } from "../src/shared/rivers";

const straight = (n: number, length: number) => {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) pts.push((length * i) / (n - 1), 0);
  return pts;
};

describe("rivers", () => {
  it("simplifies a wobbly line but keeps its ends and real bends", () => {
    const pts = [...straight(20, 100)];
    for (let i = 1; i < pts.length; i += 2) pts[i] = (i % 4 === 1 ? 0.05 : -0.05);
    pts.push(100, 50);
    const s = simplify(pts, 0.5);
    expect(s.slice(0, 2)).toEqual([0, 0.05]);
    expect(s.slice(-2)).toEqual([100, 50]);
    expect(s.length / 2).toBeLessThanOrEqual(4);
  });

  it("tapers from source to mouth, widening downstream", () => {
    const t = taper(straight(11, 100), 2, 8);
    expect(t[2]).toBeCloseTo(2);
    expect(t[t.length - 1]).toBeCloseTo(8);
    for (let i = 5; i < t.length; i += 3) expect(t[i]).toBeGreaterThanOrEqual(t[i - 3]);
  });

  it("passes the centerline through every point, with widths interpolated", () => {
    const pts = [0, 0, 2, 50, 30, 4, 100, 0, 6];
    const c = centerline(pts);
    const has = (x: number, y: number) => {
      for (let i = 0; i < c.length; i += 3) if (Math.hypot(c[i] - x, c[i + 1] - y) < 1e-6) return true;
      return false;
    };
    expect(has(0, 0) && has(50, 30) && has(100, 0)).toBe(true);
    expect(c[2]).toBe(2);
    expect(c[c.length - 1]).toBe(6);
    expect(c.length / 3).toBeGreaterThan(20);
  });

  it("outlines the water at its width, closed and rounded at both ends", () => {
    const c = centerline([0, 0, 4, 100, 0, 4], 2);
    const ring = outline(c);
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      minX = Math.min(minX, ring[i]); maxX = Math.max(maxX, ring[i]);
      minY = Math.min(minY, ring[i + 1]); maxY = Math.max(maxY, ring[i + 1]);
    }
    expect(maxY - minY).toBeCloseTo(4, 5);
    expect(minX).toBeLessThan(-1.9); // the source cap
    expect(maxX).toBeGreaterThan(101.9); // the mouth cap
    // Narrow water is drawn at least minWidth wide.
    const thin = outline(centerline([0, 0, 0.1, 10, 0, 0.1], 1), 3);
    let top = -Infinity;
    for (let i = 1; i < thin.length; i += 2) top = Math.max(top, thin[i]);
    expect(top).toBeCloseTo(1.5, 5);
    expect(bounds(c)).toEqual([-2, -2, 102, 2]);
  });

  it("finds the nearest point and width on a river", () => {
    const c = [0, 0, 2, 100, 0, 6];
    const n = nearestOn(c, 50, 10)!;
    expect(n.x).toBeCloseTo(50);
    expect(n.y).toBeCloseTo(0);
    expect(n.distance).toBeCloseTo(10);
    expect(n.width).toBeCloseTo(4);
  });

  it("hits rivers on visible layers and tells water from land", () => {
    const mirror = new MapMirror();
    const square = (x0: number, y0: number, x1: number, y1: number) => bytesToBase64(encodeBytes([[x0, y0, x1, y0, x1, y1, x0, y1]], 2));
    mirror.load({
      settings: { id: "m", name: "", width: 200, height: 200, background: "#fff", showGrid: false, mapStyle: "FullColor", baseIsLand: true,
        coastRoughness: 0, seed: 1, landMaskId: "mask", chunkSize: 100, elevation: { showWallFaces: true, showHatching: true, showContours: false, showRimOutline: true, contourIntervalMeters: 10 } },
      layers: [{ id: "l1", parentId: null, name: "Rivers", order: 1, visible: true, locked: false }],
      // A lake in the first cell.
      chunks: [{ id: "c1", ownerId: "mask", cx: 0, cy: 0, geometry: square(20, 20, 80, 80) }],
      rivers: [{ id: "r1", layerId: "l1", path: bytesToBase64(encodeBytes([[0, 150, 2, 200, 150, 6]], 3)), style: "river", seed: 1, joinsRiver: null }],
    });
    expect(riverAt(mirror, 100, 151, 0.5)?.id).toBe("r1");
    expect(riverAt(mirror, 100, 160, 0.5)).toBeNull();
    expect(riverAt(mirror, 100, 151, 0.5, "r1")).toBeNull();
    expect(isWater(mirror, 50, 50)).toBe(true);
    expect(isWater(mirror, 10, 10)).toBe(false);
    expect(isWater(mirror, 150, 150)).toBe(false);
    expect(isWater(mirror, -5, 50)).toBe(true);
  });
});
