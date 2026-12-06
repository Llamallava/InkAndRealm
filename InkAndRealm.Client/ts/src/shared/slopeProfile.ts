// The shape of a region's edge seen side-on: the height fraction e from the slope's low side
// (s = 0) to its high side (s = 1). Same code as InkAndRealm.Shared/Elevation/SlopeProfile.cs
// (keep the two in step; Fixtures/heightfield.json checks parity). Stored as the points between
// (0, 0) and (1, 1); a monotone cubic (Steffen) joins them, equal s makes a sheer step, no points is
// a straight slope, and a missing profile (null) is the rounded smoothstep curve.

export const MAX_PROFILE_POINTS = 16;
const STEP_EPSILON = 1e-6;

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Same rules as SlopeProfile.Normalize (stored data is already normalized by C#; this keeps
// hand-edited or older data safe).
export function normalizeProfile(points: ArrayLike<number>): number[] {
  const pairs: { s: number; e: number; i: number }[] = [];
  for (let i = 0; i + 1 < points.length && pairs.length < MAX_PROFILE_POINTS; i += 2) {
    const s = +points[i], e = +points[i + 1];
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    pairs.push({ s: round4(clamp01(s)), e: round4(clamp01(e)), i: pairs.length });
  }
  pairs.sort((a, b) => a.s - b.s || a.e - b.e || a.i - b.i);
  const out: number[] = [];
  let floor = 0;
  for (const p of pairs) {
    floor = Math.max(floor, p.e);
    out.push(p.s, floor);
  }
  return out;
}

export class SlopeProfile {
  static readonly ROUNDED = new SlopeProfile(null);

  readonly isRounded: boolean;
  readonly isEven: boolean;
  readonly maxSlope: number;
  readonly key: string;
  private readonly s: Float64Array;
  private readonly e: Float64Array;
  private readonly m: Float64Array;

  private constructor(normalized: number[] | null) {
    this.isRounded = normalized === null;
    const count = normalized ? normalized.length / 2 : 0;
    this.s = new Float64Array(count + 2);
    this.e = new Float64Array(count + 2);
    this.s[count + 1] = 1;
    this.e[count + 1] = 1;
    for (let i = 0; i < count; i++) {
      this.s[i + 1] = normalized![i * 2];
      this.e[i + 1] = normalized![i * 2 + 1];
    }
    this.isEven = !this.isRounded && count === 0;
    this.m = tangents(this.s, this.e);
    this.maxSlope = this.isRounded ? 1.5 : this.findMaxSlope();
    this.key = normalized === null ? "r" : normalized.join(",");
  }

  static from(points: ArrayLike<number> | null | undefined): SlopeProfile {
    if (points === null || points === undefined || !Array.isArray(points) && !(points instanceof Float32Array)) return SlopeProfile.ROUNDED;
    return new SlopeProfile(normalizeProfile(points));
  }

  // Height fraction at s.
  evaluate(s: number): number {
    if (this.isRounded) {
      const t = clamp01(s);
      return t * t * (3 - 2 * t);
    }
    if (this.isEven) return clamp01(s);
    if (s <= 0) return 0;
    if (s >= 1) return 1;
    const i = this.intervalAt(s);
    if (i < 0) return 1;
    const S = this.s, E = this.e, M = this.m;
    const h = S[i + 1] - S[i];
    const u = (s - S[i]) / h;
    const u2 = u * u, u3 = u2 * u;
    return E[i] * (2 * u3 - 3 * u2 + 1) + h * M[i] * (u3 - 2 * u2 + u) + E[i + 1] * (-2 * u3 + 3 * u2) + h * M[i + 1] * (u3 - u2);
  }

  // de/ds at s.
  derivative(s: number): number {
    if (this.isRounded) {
      const t = clamp01(s);
      return 6 * t * (1 - t);
    }
    if (s < 0 || s > 1) return 0;
    if (this.isEven) return 1;
    const i = this.intervalAt(Math.min(s, 1 - 1e-12));
    if (i < 0) return 0;
    const h = this.s[i + 1] - this.s[i];
    return this.segmentDerivative(i, h, (s - this.s[i]) / h);
  }

  // The interior points (for the editor), flat [s, e, ...].
  points(): number[] {
    const out: number[] = [];
    for (let i = 1; i < this.s.length - 1; i++) out.push(this.s[i], this.e[i]);
    return out;
  }

  private segmentDerivative(i: number, h: number, u: number): number {
    const E = this.e, M = this.m;
    const u2 = u * u;
    return (E[i] * (6 * u2 - 6 * u) + h * M[i] * (3 * u2 - 4 * u + 1) + E[i + 1] * (-6 * u2 + 6 * u) + h * M[i + 1] * (3 * u2 - 2 * u)) / h;
  }

  private intervalAt(s: number): number {
    const S = this.s;
    let last = -1;
    for (let i = 0; i + 1 < S.length; i++) {
      if (S[i + 1] - S[i] <= STEP_EPSILON) continue;
      last = i;
      if (s < S[i + 1]) return i;
    }
    return last;
  }

  private findMaxSlope(): number {
    const S = this.s, E = this.e, M = this.m;
    let best = 0;
    for (let i = 0; i + 1 < S.length; i++) {
      const h = S[i + 1] - S[i];
      if (h <= STEP_EPSILON) continue;
      best = Math.max(best, this.segmentDerivative(i, h, 0), this.segmentDerivative(i, h, 1));
      const a = (6 * E[i] + 3 * h * M[i] - 6 * E[i + 1] + 3 * h * M[i + 1]) / h;
      const b = (-6 * E[i] - 4 * h * M[i] + 6 * E[i + 1] - 2 * h * M[i + 1]) / h;
      if (Math.abs(a) > 1e-12) {
        const u = -b / (2 * a);
        if (u > 0 && u < 1) best = Math.max(best, this.segmentDerivative(i, h, u));
      }
    }
    return best > 1e-6 ? best : 1;
  }
}

function tangents(s: Float64Array, e: Float64Array): Float64Array {
  const n = s.length;
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const hasLeft = i > 0 && s[i] - s[i - 1] > STEP_EPSILON;
    const hasRight = i + 1 < n && s[i + 1] - s[i] > STEP_EPSILON;
    const h0 = hasLeft ? s[i] - s[i - 1] : 0;
    const h1 = hasRight ? s[i + 1] - s[i] : 0;
    const d0 = hasLeft ? (e[i] - e[i - 1]) / h0 : 0;
    const d1 = hasRight ? (e[i + 1] - e[i]) / h1 : 0;
    if (hasLeft && hasRight) m[i] = d0 > 0 && d1 > 0 ? Math.min(2 * d0, 2 * d1, (d0 * h1 + d1 * h0) / (h0 + h1)) : 0;
    else if (hasLeft) m[i] = d0;
    else if (hasRight) m[i] = d1;
  }
  return m;
}
