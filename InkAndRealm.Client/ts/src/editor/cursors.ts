// Pointer cursors for the map canvas. The system cursors are thin and one- or two-toned, and get
// lost on a map that can be any color. These are drawn in three layers: a light outer edge, a dark
// band, then a white core (or a colored one), so some layer always stands out from the ground.
// Each falls back to the system cursor of the same name.

type Mark =
  | { kind: "fill"; d: string; color?: string } // a closed shape, filled
  | { kind: "line"; d: string; color?: string; width?: number }; // an open path, stroked (round caps)

const EDGE = "#ffffff";
const EDGE_OPACITY = 0.9;
const DARK = "#12161c";
const CORE = "#ffffff";
const LINE = 1.5;

const fill = (d: string, color?: string): Mark => ({ kind: "fill", d, color });
const line = (d: string, width = LINE, color?: string): Mark => ({ kind: "line", d, width, color });

const roundRect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}`
  + `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;

// One group: every mark's edge, then every mark's dark band, then every core, so overlapping marks
// read as one outline (a hand is fingers and a palm).
function group(marks: Mark[]): string {
  const join = 'stroke-linejoin="round" stroke-linecap="round"';
  const edge = marks.map((m) => m.kind === "fill"
    ? `<path d="${m.d}" fill="${EDGE}" stroke="${EDGE}" stroke-width="5" ${join}/>`
    : `<path d="${m.d}" fill="none" stroke="${EDGE}" stroke-width="${(m.width ?? LINE) + 4}" ${join}/>`).join("");
  const dark = marks.map((m) => m.kind === "fill"
    ? `<path d="${m.d}" fill="${DARK}" stroke="${DARK}" stroke-width="3" ${join}/>`
    : `<path d="${m.d}" fill="none" stroke="${DARK}" stroke-width="${(m.width ?? LINE) + 2}" ${join}/>`).join("");
  const core = marks.map((m) => m.kind === "fill"
    ? `<path d="${m.d}" fill="${m.color ?? CORE}"/>`
    : `<path d="${m.d}" fill="none" stroke="${m.color ?? CORE}" stroke-width="${m.width ?? LINE}" ${join}/>`).join("");
  return `<g opacity="${EDGE_OPACITY}">${edge}</g>${dark}${core}`;
}

export function cursorSvg(groups: Mark[][]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${groups.map(group).join("")}</svg>`;
}

function css(groups: Mark[][], hotX: number, hotY: number, fallback: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(cursorSvg(groups))}") ${hotX} ${hotY}, ${fallback}`;
}

// ── Shapes ────────────────────────────────────────────────────────────────────────

const arrow = [fill("M6 3.5V24L11 19.5L14.5 27.5L18 26L14.5 18H21Z")];

const crosshairAt = (cx: number, cy: number, inner: number, outer: number): Mark[] => [
  line(`M${cx} ${cy - outer}V${cy - inner}M${cx} ${cy + inner}V${cy + outer}M${cx - outer} ${cy}H${cx - inner}M${cx + inner} ${cy}H${cx + outer}`),
  fill(circle(cx, cy, 1.1)),
];

// Fingers are thick round-capped lines; the palm a rounded block under them.
const finger = (x: number, top: number, bottom: number, width = 4.5) => line(`M${x} ${top}V${bottom}`, width);

const pointingHand = [
  finger(13, 5, 17),
  finger(17.5, 11.5, 18),
  finger(22, 12.5, 19),
  finger(26, 14.5, 20, 4),
  line("M7 15.5L11 20.5", 4.5),
  fill(roundRect(10.75, 14, 17.25, 15, 5)),
];

const openHand = [
  finger(10, 8, 17),
  finger(14.5, 5.5, 17),
  finger(19, 6.5, 17),
  finger(23.5, 9.5, 17),
  line("M5.5 14L10 20", 4.5),
  fill(roundRect(7.75, 13, 18, 14, 5)),
];

const closedHand = [
  finger(10, 12, 16),
  finger(14.5, 11, 16),
  finger(19, 11, 16),
  finger(23.5, 12.5, 16),
  line("M7.5 17L10.5 20", 4.5),
  fill(roundRect(7.75, 13.5, 18, 13, 5)),
];

const iBeam = [line("M16 7V25M12.5 5Q16 5 16 7Q16 5 19.5 5M12.5 27Q16 27 16 25Q16 27 19.5 27")];

const fourWay = [
  line("M16 6V26M6 16H26"),
  fill("M16 3.5L20 8H12Z"),
  fill("M16 28.5L12 24H20Z"),
  fill("M3.5 16L8 12V20Z"),
  fill("M28.5 16L24 20V12Z"),
];

const plusBadge = [
  fill(circle(24.5, 24.5, 5), "#2f7d4a"),
  line("M24.5 21.5V27.5M21.5 24.5H27.5", 1.6),
];

const RED = "#d23f31";
const noSign = [
  line(circle(16, 16, 9), 2.5, RED),
  line("M9.6 9.6L22.4 22.4", 2.5, RED),
];

const drop = [fill("M23 14.5C23 14.5 18.5 20 18.5 23.5A4.5 4.5 0 0 0 27.5 23.5C27.5 20 23 14.5 23 14.5Z", "#6fa8d6")];

// ── The cursors ───────────────────────────────────────────────────────────────────

const CURSORS: Record<string, string> = {
  default: css([arrow], 6, 4, "default"),
  pointer: css([pointingHand], 13, 3, "pointer"),
  crosshair: css([crosshairAt(16, 16, 3.5, 13)], 16, 16, "crosshair"),
  // Fill a region: a crosshair at the point it fills from, and a drop beside it.
  cell: css([crosshairAt(9, 9, 2.5, 7), drop], 9, 9, "cell"),
  text: css([iBeam], 16, 16, "text"),
  grab: css([openHand], 16, 16, "grab"),
  grabbing: css([closedHand], 16, 16, "grabbing"),
  move: css([fourWay], 16, 16, "move"),
  copy: css([arrow, plusBadge], 6, 4, "copy"),
  "not-allowed": css([noSign], 16, 16, "not-allowed"),
};

// The CSS cursor value for a cursor name (the CSS keywords); names without a drawn cursor ("none"
// for the brushes, which draw their own) are passed through.
export function cursorCss(name: string): string {
  return CURSORS[name] ?? name;
}

export const CURSOR_NAMES = Object.keys(CURSORS);
