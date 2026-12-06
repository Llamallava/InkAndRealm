// Mirrors InkAndRealm.Tests/Elevation/SlopeProfileTests.cs.
import { describe, expect, it } from "vitest";
import { SlopeProfile, normalizeProfile } from "../src/shared/slopeProfile";

describe("slope profile", () => {
  it("is smoothstep when missing", () => {
    const p = SlopeProfile.from(null);
    expect(p.isRounded).toBe(true);
    expect(p.maxSlope).toBe(1.5);
    expect(p.evaluate(0.2)).toBeCloseTo(0.104, 9);
  });

  it("is straight with no points", () => {
    const p = SlopeProfile.from([]);
    expect(p.isEven).toBe(true);
    expect(p.maxSlope).toBeCloseTo(1, 9);
    expect(p.evaluate(0.37)).toBeCloseTo(0.37, 9);
  });

  it("steps where two points share s", () => {
    const p = SlopeProfile.from([0.5, 0.2, 0.5, 0.8]);
    expect(p.evaluate(0.4999)).toBeLessThan(0.21);
    expect(p.evaluate(0.5001)).toBeGreaterThan(0.79);
    expect(p.maxSlope).toBeGreaterThan(0.39);
    expect(p.maxSlope).toBeLessThan(0.61);
  });

  it("never falls", () => {
    const p = SlopeProfile.from([0.15, 0.32, 0.35, 0.35, 0.5, 0.65, 0.7, 0.68, 0.85, 1]);
    let last = 0;
    for (let i = 0; i <= 400; i++) {
      const e = p.evaluate(i / 400);
      expect(e).toBeGreaterThanOrEqual(last - 1e-9);
      last = e;
    }
  });

  it("normalizes like C#", () => {
    expect(normalizeProfile([0.8, 0.5, 0.2, 0.6, 1.4, -1, NaN, 0.5])).toEqual([0.2, 0.6, 0.8, 0.6, 1, 0.6]);
  });
});
