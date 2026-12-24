// The units distances are shown in. The map is always in meters; a map's settings.units says whether
// people see feet and miles ("Imperial", D&D's units, the default for new maps) or meters ("Metric").
// Mirrors MapScale in InkAndRealm.Shared.

export const METERS_PER_FOOT = 0.3048;
export const METERS_PER_MILE = 1609.344;

export const isImperial = (units: string | undefined): boolean => units === "Imperial";

// A length typed in the map's units (feet or meters), in meters.
export const inputToMeters = (value: number, units: string | undefined): number => (isImperial(units) ? value * METERS_PER_FOOT : value);
export const inputUnit = (units: string | undefined): string => (isImperial(units) ? "ft" : "m");

const group = (n: number, digits = 0): string => n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

// Lengths on the canvas while drawing: "12.5 m", "1.25 km"; or "41 ft", "1.25 mi".
export function formatLength(meters: number, units: string | undefined): string {
  if (!isImperial(units)) {
    if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
    if (meters >= 100) return `${Math.round(meters)} m`;
    return `${meters.toFixed(1)} m`;
  }
  const feet = meters / METERS_PER_FOOT;
  if (feet >= 5280) return `${group(meters / METERS_PER_MILE, 2)} mi`;
  if (feet >= 100) return `${group(feet)} ft`;
  return `${feet.toFixed(1)} ft`;
}

export function formatArea(m2: number, units: string | undefined): string {
  if (!isImperial(units)) {
    if (m2 >= 10000) return `${(m2 / 10000).toFixed(m2 >= 1e6 ? 0 : 2)} ha`;
    return `${Math.round(m2).toLocaleString()} m²`;
  }
  const sqft = m2 / (METERS_PER_FOOT * METERS_PER_FOOT);
  if (sqft >= 43560) return `${group(sqft / 43560, sqft >= 4356000 ? 0 : 2)} acres`;
  return `${group(sqft)} sq ft`;
}

// Grid spacings, in meters, from finest to coarsest. In feet the finest is the 5-foot square D&D
// fights on, and every coarser step is a whole number of them up to a mile.
const METRIC_STEPS = [1, 2, 5];
const FEET_STEPS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500];
const MILE_STEPS = [1, 2, 5];

// The finest grid step at least minStep meters (lines at least that far apart).
export function gridStep(minStep: number, units: string | undefined): number {
  if (!isImperial(units)) {
    const magnitude = Math.pow(10, Math.floor(Math.log10(minStep)));
    return [...METRIC_STEPS, 10].map((m) => m * magnitude).find((s) => s >= minStep) ?? 10 * magnitude;
  }
  for (const feet of FEET_STEPS) if (feet * METERS_PER_FOOT >= minStep) return feet * METERS_PER_FOOT;
  const miles = minStep / METERS_PER_MILE;
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(1, miles))));
  const step = [...MILE_STEPS, 10].map((m) => m * magnitude).find((s) => s >= miles) ?? 10 * magnitude;
  return step * METERS_PER_MILE;
}
