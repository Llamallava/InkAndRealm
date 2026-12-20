// Structure styles (InkAndRealm.Shared/Structures/structure-styles.json, read by C# too): what a
// wall or fence is made of, as data. Each style lists materials (three washes and a drawn pattern)
// and parts laid along the line (bands and rows of blocks), plus the node kinds it offers (towers,
// gatehouses, gates). Sizes may be expressions of h (the wall's height) and t (its thickness).

import stylesJson from "../../../../InkAndRealm.Shared/Structures/structure-styles.json";

export type Expr = number | string;

export type Pattern = "none" | "ashlar" | "rubble" | "flags" | "planks" | "logs" | "wattle" | "slates" | "tiles" | "thatch";

export interface Material {
  lit: string;
  mid: string;
  shade: string;
  top: string;
  pattern: Pattern;
  course: number; // pattern row height, m
  block: number;  // pattern block length, m
  texture?: string; // registry texture type a user may apply instead of the drawn pattern
  skin?: SkinRef;   // set at build time when a structure applies one (structures.ts, skinnedStyle)
}

// A registry texture drawn on a material's faces in place of its drawn pattern (structurePaint.ts).
export interface SkinRef { type: string; style: string; version: number }

export interface PartDef {
  kind: "band" | "repeat";
  material: string;
  topMaterial?: string;
  across: [Expr, Expr];
  z: [Expr, Expr];
  length?: Expr;
  spacing?: Expr;
  shape?: "box" | "log" | "picket";
  tip?: Expr;
}

export interface CrownDef {
  material: string;
  thick: number;
  low: number;
  high: number;
  merlon: number;
  spacing: number;
}

export interface NodeDef {
  kind: "tower-round" | "tower-square" | "gatehouse" | "gate";
  name: string;
  material?: string;
  r?: Expr;
  w?: Expr;
  d?: Expr;
  h?: Expr;
  gw?: Expr;
  gh?: Expr;
  roof?: "flat" | "cone" | "pyramid";
  roofMaterial?: string;
  leaf?: string;
  leafPattern?: "planks" | "rails" | "pickets" | "wattle";
  cut?: boolean;
  post?: { material: string; size: number; h: Expr };
}

export interface StyleRange { default: number; min: number; max: number }

export interface StructureStyle {
  id: string;
  version: number;
  family: "wall" | "fence" | string;
  name: string;
  description?: string;
  height: StyleRange;
  thickness: StyleRange;
  materials: Record<string, Material>;
  parts: PartDef[];
  crown?: CrownDef;
  nodes: NodeDef[];
}

const STYLES = (stylesJson as unknown as { styles: StructureStyle[] }).styles;

export const ALL_STRUCTURE_STYLES: readonly StructureStyle[] = STYLES;

// The style a structure names: its exact version, else the latest of that id, else the first
// style (an unknown id still draws, as a plain wall).
export function structureStyle(id: string, version?: number): StructureStyle {
  let latest: StructureStyle | null = null;
  for (const s of STYLES) {
    if (s.id !== id) continue;
    if (version !== undefined && s.version === version) return s;
    if (!latest || s.version > latest.version) latest = s;
  }
  return latest ?? STYLES[0];
}

const FALLBACK_MATERIAL: Material = { lit: "#c9c1ae", mid: "#a59d8b", shade: "#7b7465", top: "#d6cfbd", pattern: "none", course: 0, block: 1 };

export function materialOf(style: StructureStyle, name: string | undefined): Material {
  return (name && style.materials[name]) || Object.values(style.materials)[0] || FALLBACK_MATERIAL;
}

// ── Expressions ────────────────────────────────────────────────────────────────
// Numbers, h, t, + - * / ( ), unary minus, min(a, b), max(a, b). Same grammar as C#
// StructureExpr; an unreadable expression gives the fallback.

const cache = new Map<string, ((h: number, t: number) => number) | null>();

export function evalExpr(e: Expr | undefined, h: number, t: number, fallback = 0): number {
  if (e === undefined || e === null) return fallback;
  if (typeof e === "number") return Number.isFinite(e) ? e : fallback;
  let fn = cache.get(e);
  if (fn === undefined) {
    fn = compile(e);
    cache.set(e, fn);
  }
  if (!fn) return fallback;
  const v = fn(h, t);
  return Number.isFinite(v) ? v : fallback;
}

type Node = (h: number, t: number) => number;

function compile(text: string): Node | null {
  let i = 0;
  const skip = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const eat = (c: string) => { skip(); if (text[i] === c) { i++; return true; } return false; };
  const expect = (c: string) => { if (!eat(c)) throw new Error(`expected ${c}`); };

  const expression = (): Node => {
    let left = term();
    for (;;) {
      if (eat("+")) { const a = left, b = term(); left = (h, t) => a(h, t) + b(h, t); }
      else if (eat("-")) { const a = left, b = term(); left = (h, t) => a(h, t) - b(h, t); }
      else return left;
    }
  };
  const term = (): Node => {
    let left = unary();
    for (;;) {
      if (eat("*")) { const a = left, b = unary(); left = (h, t) => a(h, t) * b(h, t); }
      else if (eat("/")) { const a = left, b = unary(); left = (h, t) => { const d = b(h, t); return d === 0 ? 0 : a(h, t) / d; }; }
      else return left;
    }
  };
  const unary = (): Node => {
    if (eat("-")) { const a = unary(); return (h, t) => -a(h, t); }
    if (eat("+")) return unary();
    return atom();
  };
  const atom = (): Node => {
    skip();
    if (eat("(")) { const inner = expression(); expect(")"); return inner; }
    const num = /^[0-9.]+/.exec(text.slice(i));
    if (num) { i += num[0].length; const v = parseFloat(num[0]); if (!Number.isFinite(v)) throw new Error("number"); return () => v; }
    const name = /^[a-zA-Z]+/.exec(text.slice(i));
    if (name) {
      i += name[0].length;
      switch (name[0]) {
        case "h": return (h) => h;
        case "t": return (_h, t) => t;
        case "min":
        case "max": {
          expect("(");
          const a = expression();
          expect(",");
          const b = expression();
          expect(")");
          return name[0] === "min" ? (h, t) => Math.min(a(h, t), b(h, t)) : (h, t) => Math.max(a(h, t), b(h, t));
        }
        default: throw new Error(`unknown ${name[0]}`);
      }
    }
    throw new Error("value");
  };

  try {
    const fn = expression();
    skip();
    if (i < text.length) return null;
    return fn;
  } catch {
    return null;
  }
}
