// What the canvas tells C#: user intents in world meters. Plain pointer movement never crosses
// interop; strokes are batched to at most one message per animation frame.

import type { GeometryEdit } from "../workers/geometryProtocol";

export interface GroundPoint {
  x: number;
  y: number;
}

export type Intent =
  | { type: "select"; ids: string[]; mode: "replace" | "add" | "toggle" }
  | { type: "open"; id: string; kind: string }
  | { type: "move"; moves: { id: string; kind: string; x: number; y: number }[] }
  | { type: "place"; x: number; y: number; onCliff: boolean }
  | { type: "stroke"; phase: "begin" | "segment" | "end"; points: number[]; radius: number; erase: boolean }
  | { type: "polygon"; points: number[] }
  | { type: "click"; x: number; y: number; hitId: string | null; hitKind: string | null }
  | { type: "shapeEdit"; points: number[] }
  | { type: "vertex"; index: number }
  // Land, water and biome edits computed by geometry.worker; C# applies them as one change.
  | { type: "region"; op: "land" | "water" | "biome" | "biomeErase"; biomeId: string | null; shape: string; edits: GeometryEdit[] }
  // A river drawn, extended or reshaped: its whole path (x, y, width from source to mouth).
  | { type: "river"; id: string | null; op: "draw" | "extend" | "edit"; path: number[]; joinsRiver: string | null }
  // A wall or fence drawn or reshaped: its whole shape (StructureShape JSON). vertex / segment: what
  // the inspector should show afterwards.
  | { type: "structure"; id: string | null; op: "draw" | "edit"; data: string; vertex: number | null; segment: number | null }
  // A run of the edited wall chosen (as "vertex" chooses a corner).
  | { type: "segment"; index: number }
  // Something the status bar should say (e.g. why a fill did nothing).
  | { type: "notice"; message: string }
  | { type: "view"; x: number; y: number; zoom: number; width: number }
  | { type: "key"; key: string; code: string; ctrl: boolean; shift: boolean; alt: boolean }
  | { type: "cancel" };

export type IntentSink = (intent: Intent) => Promise<unknown>;
