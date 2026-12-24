import { describe, expect, it } from "vitest";
import { METERS_PER_FOOT, METERS_PER_MILE, formatArea, formatLength, gridStep, inputToMeters } from "../src/shared/units";

const ft = (n: number) => n * METERS_PER_FOOT;
const mi = (n: number) => n * METERS_PER_MILE;

describe("units", () => {
  it("steps a feet grid from the 5-foot square up to miles", () => {
    expect(gridStep(0.5, "Imperial")).toBeCloseTo(ft(5));
    expect(gridStep(2, "Imperial")).toBeCloseTo(ft(10));
    expect(gridStep(100, "Imperial")).toBeCloseTo(ft(500));
    expect(gridStep(1000, "Imperial")).toBeCloseTo(mi(1));
    expect(gridStep(3000, "Imperial")).toBeCloseTo(mi(2));
    expect(gridStep(20000, "Imperial")).toBeCloseTo(mi(20));
  });

  it("keeps the metric grid", () => {
    expect(gridStep(3, "Metric")).toBe(5);
    expect(gridStep(40, undefined)).toBe(50);
    expect(gridStep(0.15, "Metric")).toBeCloseTo(0.2);
  });

  it("formats lengths in the map's units", () => {
    expect(formatLength(ft(5), "Imperial")).toBe("5.0 ft");
    expect(formatLength(ft(1200), "Imperial")).toBe("1,200 ft");
    expect(formatLength(mi(2), "Imperial")).toBe("2 mi");
    expect(formatLength(12.34, "Metric")).toBe("12.3 m");
    expect(formatLength(1500, undefined)).toBe("1.50 km");
    expect(formatArea(ft(30) * ft(30), "Imperial")).toBe("900 sq ft");
    expect(formatArea(2 * 4046.8564, "Imperial")).toBe("2 acres");
  });

  it("reads typed lengths in the map's units", () => {
    expect(inputToMeters(10, "Imperial")).toBeCloseTo(3.048);
    expect(inputToMeters(10, "Metric")).toBe(10);
  });
});
