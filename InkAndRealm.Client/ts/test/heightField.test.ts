// Parity with the C# height field: the same fixture is checked by
// InkAndRealm.Tests/Elevation/HeightFieldParityTests.cs.
import { describe, expect, it } from "vitest";
import fixture from "../../../InkAndRealm.Tests/Fixtures/heightfield.json";
import { buildTerrain } from "../src/shared/heightField";
import type { ElevationSource } from "../src/shared/types";

const TOLERANCE = 1e-3;

describe("height field parity with C#", () => {
  const model = buildTerrain(fixture.sources as ElevationSource[], () => true, 1);

  it("builds every region", () => {
    expect(model.regions.length).toBe(fixture.sources.length);
  });

  it("matches heights and regions at every sample", () => {
    const bad: string[] = [];
    for (const s of fixture.samples) {
      const height = model.heightAt(s.x, s.y);
      if (Math.abs(height - s.height) > TOLERANCE) bad.push(`height at (${s.x}, ${s.y}): ${height} vs ${s.height}`);
      const region = model.regionAt(s.x, s.y)?.id ?? null;
      if (region !== s.region) bad.push(`region at (${s.x}, ${s.y}): ${region} vs ${s.region}`);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it("picks the same ground under a drawn point", () => {
    for (const p of fixture.picks) {
      const pick = model.pick(p.x, p.projectedY, p.tolerance);
      expect(Math.abs(pick.y - p.y)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(pick.z - p.z)).toBeLessThanOrEqual(0.01);
    }
  });
});
