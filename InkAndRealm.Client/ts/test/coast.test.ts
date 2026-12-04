// Coast detail (src/shared/coast.ts): repeatable, direction-free, and refined (not redrawn) on zoom.
import { describe, expect, it } from "vitest";
import { detailRing, displaceEdge } from "../src/shared/coast";

const edge = (minLength: number, ax = 0, ay = 0, bx = 100, by = 30) => {
  const out: number[] = [];
  displaceEdge(out, ax, ay, bx, by, 1234, 0.3, minLength);
  return out;
};

describe("coast detail", () => {
  it("is the same every time", () => {
    expect(edge(2)).toEqual(edge(2));
    expect(edge(2).length).toBeGreaterThan(50);
  });

  it("is the same in both directions (shared edges agree)", () => {
    const forward = edge(2);
    const backward: number[] = [];
    displaceEdge(backward, 100, 30, 0, 0, 1234, 0.3, 2);
    const reversed: number[] = [];
    for (let i = backward.length - 2; i >= 0; i -= 2) reversed.push(backward[i], backward[i + 1]);
    expect(reversed.length).toBe(forward.length);
    reversed.forEach((v, i) => expect(v).toBeCloseTo(forward[i], 9));
  });

  it("keeps the coarser points when zooming in", () => {
    const coarse = edge(16);
    const fine = edge(2);
    const finePoints = new Set<string>();
    for (let i = 0; i < fine.length; i += 2) finePoints.add(`${fine[i].toFixed(9)},${fine[i + 1].toFixed(9)}`);
    for (let i = 0; i < coarse.length; i += 2) expect(finePoints.has(`${coarse[i].toFixed(9)},${coarse[i + 1].toFixed(9)}`)).toBe(true);
    expect(fine.length).toBeGreaterThan(coarse.length * 4);
  });

  it("stays near the edge and stops at the minimum length", () => {
    const pts = edge(2);
    for (let i = 0; i < pts.length; i += 2) {
      // Distance from the line through (0,0)-(100,30): bounded by the sum of 25% offsets per level.
      const d = Math.abs(30 * pts[i] - 100 * pts[i + 1]) / Math.hypot(100, 30);
      expect(d).toBeLessThan(0.2 * Math.hypot(100, 30));
    }
    expect(edge(200)).toEqual([]);
  });

  it("leaves internal edges straight and edges far from the tile alone", () => {
    const ring = [0, 0, 50, 0, 50, 50, 0, 50];
    const internalTop = detailRing(ring, { seed: 1, roughness: 0.3, minLength: 1, isInternal: (_ax, ay, _bx, by) => ay === 0 && by === 0 });
    expect(internalTop.slice(0, 4)).toEqual([0, 0, 50, 0]);
    expect(internalTop.length).toBeGreaterThan(8);
    const farAway = detailRing(ring, { seed: 1, roughness: 0.3, minLength: 1, isInternal: () => false, near: [500, 500, 600, 600] });
    expect(farAway).toEqual(ring);
  });
});
