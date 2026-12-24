// The slope cross-section editor in the elevation inspector: the edge of a region seen side-on,
// from its outline (left) inward to its flat top or floor (right). Drag a point to reshape the
// slope; double-click empty space to add a point; double-click or right-click a point to remove it.
// Dropping a point straight above or below a neighbour makes a sheer step; level with one makes a
// flat shelf. The curve is shown in meters (true proportions where they fit; otherwise the height
// is exaggerated and the label says by how much). Parts steep enough to be drawn as cliff faces
// are shown in the wall colour.
//
// C# (SlopeProfileEditor.razor) sends the state with update(); edits come back through
// OnProfileEdit(points, done) on the given DotNetObjectReference: done is false while dragging.

import { SlopeProfile } from "../shared/slopeProfile";
import { formatLength } from "../shared/units";

export interface ProfileEditorState {
  // Stored profile points (low side to high side, flat [s, e, ...]); null: the rounded curve.
  points: number[] | null;
  // The region is lowered: its outline is the top of the slope.
  lowered: boolean;
  heightMeters: number;
  widthMeters: number;
  editable: boolean;
  units?: string;
}

interface DotNetRef {
  invokeMethodAsync(method: string, ...args: unknown[]): Promise<unknown>;
}

const SVG = "http://www.w3.org/2000/svg";
const W = 280;
const PAD_L = 34, PAD_R = 12, PAD_T = 12, PAD_B = 26;
const CLIFF_SLOPE = Math.tan((60 * Math.PI) / 180);
const SNAP = 0.02;
const DOUBLE_PRESS_MS = 400;
// The rounded curve's points, used when it is first edited (smoothstep at quarters).
const ROUNDED_SEED = [0.25, 0.15625, 0.5, 0.5, 0.75, 0.84375];

const el = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
};


export class ProfileEditor {
  private fmt(m: number): string { return formatLength(m, this.state.units); }
  private readonly svg: SVGSVGElement;
  private readonly status: HTMLDivElement;
  private state: ProfileEditorState;
  // Interior points while editing (low → high); null while the profile is the rounded curve.
  private points: number[] | null;
  private drag: { index: number; pointerId: number; moved: boolean } | null = null;
  // The last press on a handle that didn't move it: a second press soon after removes the point.
  // (Pressing a handle captures the pointer and redraws it, so the browser sends no dblclick.)
  private lastPress: { index: number; time: number } | null = null;
  private hover: number | null = null;
  private pending = false;
  private H = 120;

  constructor(private readonly host: HTMLElement, state: ProfileEditorState, private dotnet: DotNetRef | null) {
    this.state = state;
    this.points = state.points ? state.points.slice() : null;
    this.svg = el("svg", { class: "profile-editor-svg", role: "img" });
    this.status = document.createElement("div");
    this.status.className = "profile-editor-status";
    host.replaceChildren(this.svg, this.status);
    this.svg.addEventListener("pointerdown", (e) => this.onDown(e));
    this.svg.addEventListener("pointermove", (e) => this.onMove(e));
    this.svg.addEventListener("pointerup", (e) => this.onUp(e));
    this.svg.addEventListener("pointercancel", (e) => this.onUp(e));
    this.svg.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    this.svg.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    this.svg.addEventListener("pointerleave", () => { if (!this.drag) { this.hover = null; this.render(); } });
    this.render();
  }

  update(state: ProfileEditorState): void {
    this.state = state;
    // A drag in progress owns the points until it ends.
    if (!this.drag) this.points = state.points ? state.points.slice() : null;
    this.render();
  }

  dispose(): void {
    this.dotnet = null;
    this.host.replaceChildren();
  }

  // ── Coordinates ──────────────────────────────────────────────────────────────

  // Display x runs from the outline (0) inward (1); s runs from the low side to the high side.
  private sToX(s: number): number {
    return this.state.lowered ? 1 - s : s;
  }

  private toPx(x: number, e: number): [number, number] {
    return [PAD_L + x * (W - PAD_L - PAD_R), PAD_T + (1 - e) * (this.H - PAD_T - PAD_B)];
  }

  private fromEvent(ev: PointerEvent | MouseEvent): { s: number; e: number } {
    const rect = this.svg.getBoundingClientRect();
    const scale = W / Math.max(1, rect.width);
    const px = (ev.clientX - rect.left) * scale, py = (ev.clientY - rect.top) * scale;
    const x = Math.min(1, Math.max(0, (px - PAD_L) / (W - PAD_L - PAD_R)));
    const e = Math.min(1, Math.max(0, 1 - (py - PAD_T) / (this.H - PAD_T - PAD_B)));
    return { s: this.state.lowered ? 1 - x : x, e };
  }

  private profile(): SlopeProfile {
    return SlopeProfile.from(this.points);
  }

  private handles(): number[] {
    return this.points ?? ROUNDED_SEED;
  }

  // ── Input ────────────────────────────────────────────────────────────────────

  private hitHandle(ev: PointerEvent | MouseEvent): number | null {
    const rect = this.svg.getBoundingClientRect();
    const scale = W / Math.max(1, rect.width);
    const px = (ev.clientX - rect.left) * scale, py = (ev.clientY - rect.top) * scale;
    const pts = this.handles();
    let best: number | null = null, bestD = 9;
    for (let i = 0; i < pts.length; i += 2) {
      const [hx, hy] = this.toPx(this.sToX(pts[i]), pts[i + 1]);
      const d = Math.hypot(hx - px, hy - py);
      if (d < bestD) { bestD = d; best = i / 2; }
    }
    return best;
  }

  private onDown(ev: PointerEvent): void {
    if (!this.state.editable || ev.button !== 0) return;
    const index = this.hitHandle(ev);
    if (index === null) return;
    ev.preventDefault();
    const now = performance.now();
    if (this.lastPress?.index === index && now - this.lastPress.time < DOUBLE_PRESS_MS) {
      this.lastPress = null;
      this.remove(index);
      return;
    }
    this.lastPress = { index, time: now };
    this.points ??= ROUNDED_SEED.slice();
    this.drag = { index, pointerId: ev.pointerId, moved: false };
    this.svg.setPointerCapture(ev.pointerId);
    this.render();
  }

  private onMove(ev: PointerEvent): void {
    if (!this.drag || ev.pointerId !== this.drag.pointerId || !this.points) {
      const hover = this.state.editable ? this.hitHandle(ev) : null;
      if (hover !== this.hover) { this.hover = hover; this.render(); }
      return;
    }
    const pts = this.points;
    const i = this.drag.index;
    let { s, e } = this.fromEvent(ev);
    // Stay between the neighbours (the curve only rises), snapping to make steps and shelves.
    const prevS = i > 0 ? pts[(i - 1) * 2] : 0, prevE = i > 0 ? pts[(i - 1) * 2 + 1] : 0;
    const nextS = i * 2 + 2 < pts.length ? pts[i * 2 + 2] : 1, nextE = i * 2 + 2 < pts.length ? pts[i * 2 + 3] : 1;
    s = Math.min(nextS, Math.max(prevS, s));
    e = Math.min(nextE, Math.max(prevE, e));
    if (Math.abs(s - prevS) < SNAP) s = prevS; else if (Math.abs(s - nextS) < SNAP) s = nextS;
    if (Math.abs(e - prevE) < SNAP) e = prevE; else if (Math.abs(e - nextE) < SNAP) e = nextE;
    s = Math.round(s * 10000) / 10000;
    e = Math.round(e * 10000) / 10000;
    if (s === pts[i * 2] && e === pts[i * 2 + 1]) return;
    pts[i * 2] = s;
    pts[i * 2 + 1] = e;
    this.drag.moved = true;
    this.lastPress = null;
    this.render();
    this.send(false);
  }

  private onUp(ev: PointerEvent): void {
    if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
    if (this.svg.hasPointerCapture(ev.pointerId)) this.svg.releasePointerCapture(ev.pointerId);
    const moved = this.drag.moved;
    this.drag = null;
    // A press that didn't move anything changes nothing (and adds no undo step).
    if (moved) this.send(true);
    else this.render();
  }

  private onDoubleClick(ev: MouseEvent): void {
    if (!this.state.editable) return;
    ev.preventDefault();
    // Double-pressing a handle is handled in onDown (removes it); here only empty space adds one.
    if (this.hitHandle(ev) !== null) return;
    const pts = (this.points ??= ROUNDED_SEED.slice());
    if (pts.length / 2 >= 16) return;
    const { s, e } = this.fromEvent(ev);
    let at = 0;
    while (at < pts.length && pts[at] < s) at += 2;
    const prevE = at > 0 ? pts[at - 1] : 0, nextE = at < pts.length ? pts[at + 1] : 1;
    pts.splice(at, 0, Math.round(s * 10000) / 10000, Math.round(Math.min(nextE, Math.max(prevE, e)) * 10000) / 10000);
    this.render();
    this.send(true);
  }

  private onContextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    if (!this.state.editable) return;
    const hit = this.hitHandle(ev);
    if (hit !== null) this.remove(hit);
  }

  private remove(index: number): void {
    const pts = (this.points ??= ROUNDED_SEED.slice());
    pts.splice(index * 2, 2);
    this.hover = null;
    this.render();
    this.send(true);
  }

  private send(done: boolean): void {
    if (!this.dotnet || !this.points) return;
    if (!done) {
      // At most one live edit per frame.
      if (this.pending) return;
      this.pending = true;
      requestAnimationFrame(() => {
        this.pending = false;
        if (this.drag && this.points) void this.dotnet?.invokeMethodAsync("OnProfileEdit", this.points.slice(), false);
      });
      return;
    }
    void this.dotnet.invokeMethodAsync("OnProfileEdit", this.points.slice(), true);
  }

  // ── Drawing ──────────────────────────────────────────────────────────────────

  private render(): void {
    const { heightMeters, widthMeters, lowered, editable } = this.state;
    const h = Math.abs(heightMeters);
    const sheer = widthMeters <= 1e-6;
    // True proportions where they fit, else exaggerated (or flattened) to a usable box.
    const inner = W - PAD_L - PAD_R;
    const trueH = sheer ? inner : (inner * h) / widthMeters;
    const innerH = Math.min(150, Math.max(64, trueH));
    const exaggeration = sheer ? 1 : innerH / trueH;
    this.H = innerH + PAD_T + PAD_B;
    const svg = this.svg;
    svg.setAttribute("viewBox", `0 0 ${W} ${this.H}`);
    svg.classList.toggle("is-editable", editable);
    svg.replaceChildren();

    const profile = this.profile();
    const [x0, yBottom] = this.toPx(0, 0);
    const [x1, yTop] = this.toPx(1, 1);

    // Frame and quarter lines.
    const grid = el("g", { class: "profile-grid" });
    for (let q = 0; q <= 4; q++) {
      const [gx] = this.toPx(q / 4, 0);
      const [, gy] = this.toPx(0, q / 4);
      grid.append(el("line", { x1: gx, y1: yTop, x2: gx, y2: yBottom }), el("line", { x1: x0, y1: gy, x2: x1, y2: gy }));
    }
    svg.append(grid);

    // The ground, sampled across the slope (the sample count keeps steps crisp).
    const N = 160;
    const line: [number, number][] = [];
    const steep: boolean[] = [];
    for (let i = 0; i <= N; i++) {
      const x = i / N;
      const s = lowered ? 1 - x : x;
      line.push(this.toPx(x, profile.evaluate(s)));
      if (i > 0) {
        const ds = 1 / N;
        const rise = Math.abs(profile.evaluate(lowered ? 1 - x : x) - profile.evaluate(lowered ? 1 - (x - ds) : x - ds));
        steep.push(sheer || (rise * h) / (ds * widthMeters) > CLIFF_SLOPE);
      }
    }
    const outsideE = lowered ? 1 : 0, insideE = lowered ? 0 : 1;
    const area = [`M ${x0} ${yBottom + 6}`, `L ${x0} ${this.toPx(0, outsideE)[1]}`];
    if (sheer) {
      area.push(`L ${x0} ${this.toPx(0, insideE)[1]}`, `L ${x1} ${this.toPx(1, insideE)[1]}`);
    } else {
      for (const [px, py] of line) area.push(`L ${px.toFixed(2)} ${py.toFixed(2)}`);
    }
    area.push(`L ${x1} ${yBottom + 6}`, "Z");
    svg.append(el("path", { class: "profile-ground", d: area.join(" ") }));

    // The curve, with cliff-face parts in the wall colour.
    if (sheer) {
      svg.append(el("line", { class: "profile-curve profile-curve--cliff", x1: x0, y1: this.toPx(0, outsideE)[1], x2: x0, y2: this.toPx(0, insideE)[1] }));
      svg.append(el("line", { class: "profile-curve", x1: x0, y1: this.toPx(0, insideE)[1], x2: x1, y2: this.toPx(1, insideE)[1] }));
    } else {
      let run: string[] = [];
      let runSteep = steep[0];
      const flush = () => {
        if (run.length > 1) svg.append(el("path", { class: `profile-curve${runSteep ? " profile-curve--cliff" : ""}`, d: run.join(" ") }));
      };
      run.push(`M ${line[0][0].toFixed(2)} ${line[0][1].toFixed(2)}`);
      for (let i = 1; i < line.length; i++) {
        if (steep[i - 1] !== runSteep) {
          flush();
          runSteep = steep[i - 1];
          run = [`M ${line[i - 1][0].toFixed(2)} ${line[i - 1][1].toFixed(2)}`];
        }
        run.push(`L ${line[i][0].toFixed(2)} ${line[i][1].toFixed(2)}`);
      }
      flush();
    }

    // Labels: height up the side, width along the bottom.
    const text = (x: number, y: number, value: string, anchor: string, cls = "profile-label") => {
      const t = el("text", { x, y, "text-anchor": anchor, class: cls });
      t.textContent = value;
      svg.append(t);
    };
    text(PAD_L - 5, yTop + 4, this.fmt(h), "end");
    text(PAD_L - 5, yBottom + 3, "0", "end");
    text(x0, this.H - 8, "outline", "start");
    text(x1, this.H - 8, sheer ? "" : formatLength(widthMeters, this.state.units), "end");
    text((x0 + x1) / 2, this.H - 8, lowered ? "down to the floor →" : "up to the top →", "middle", "profile-label profile-label--muted");

    // Handles.
    if (!sheer) {
      const pts = this.handles();
      for (let i = 0; i < pts.length; i += 2) {
        const [hx, hy] = this.toPx(this.sToX(pts[i]), pts[i + 1]);
        const index = i / 2;
        const active = this.drag?.index === index || this.hover === index;
        svg.append(el("circle", {
          class: `profile-handle${this.points ? "" : " profile-handle--seed"}${active ? " is-active" : ""}`,
          cx: hx, cy: hy, r: active ? 5.5 : 4.5,
        }));
      }
    }

    // Status line: the steepest angle, and what the pointer is on.
    const steepest = sheer ? 90 : (Math.atan((profile.maxSlope * h) / widthMeters) * 180) / Math.PI;
    let message = sheer
      ? "Sheer all the way. Lower the slope angle to shape the edge."
      : `Steepest part ${Math.round(steepest)}°`;
    if (!sheer && exaggeration > 1.05) message += ` · height drawn ×${exaggeration.toFixed(exaggeration < 10 ? 1 : 0)}`;
    else if (!sheer && exaggeration < 0.95) message += ` · height drawn ×${exaggeration.toFixed(2)}`;
    const focus = this.drag?.index ?? this.hover;
    if (focus !== null && focus !== undefined && !sheer) {
      const pts = this.handles();
      const s = pts[focus * 2], e = pts[focus * 2 + 1];
      const across = this.sToX(s) * widthMeters;
      const up = lowered ? (1 - e) * h : e * h;
      message = `${this.fmt(across)} in, ${lowered ? this.fmt(up) + " down" : this.fmt(up) + " up"}`;
    } else if (editable && !sheer) {
      message += this.points ? " · double-click to add a point" : " · drag a point to reshape";
    }
    this.status.textContent = message;
  }
}

export function createProfileEditor(host: HTMLElement, state: ProfileEditorState, dotnet: DotNetRef | null): ProfileEditor {
  return new ProfileEditor(host, state, dotnet);
}
