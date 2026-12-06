// Drag left or right inside any number box to change its value, as in design tools. Loaded once
// for the whole app (wwwroot/index.html), so every <input type="number"> gets it, including ones
// Blazor adds later.
//
//   - Press and drag sideways: one step (the input's step attribute) every few pixels, kept within
//     min and max. Shift moves ten times faster; Ctrl or Alt moves slower for fine control.
//   - Press and release without moving: the box gets focus with its text selected, to type.
//   - A box that already has focus behaves normally (select text, move the caret).
//   - The spin arrows still work, Escape during a drag puts the value back.
// While dragging, "input" events fire so live previews update; one "change" event fires on
// release, so Blazor's @onchange and @bind see a single edit (and undo gets one step).
// Opt out with data-no-scrub.

const THRESHOLD_PX = 3;
const PX_PER_STEP = 3;
const SPINNER_PX = 18;

interface Scrub {
  input: HTMLInputElement;
  original: string;
  baseValue: number;
  baseX: number;
  mode: number; // speed multiplier in effect since baseX
  dragging: boolean;
  changed: boolean;
}

let scrub: Scrub | null = null;
let lastPointerType = "mouse";

const isScrubbable = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && target.type === "number" && !target.disabled && !target.readOnly && !("noScrub" in target.dataset);

const stepOf = (input: HTMLInputElement): number => {
  const step = parseFloat(input.step);
  return Number.isFinite(step) && step > 0 ? step : 1;
};

const decimalsOf = (step: number): number => {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : Math.min(6, text.length - dot - 1);
};

const speed = (e: MouseEvent): number => (e.shiftKey ? 10 : e.ctrlKey || e.altKey ? 0.25 : 1);

function setValue(input: HTMLInputElement, value: number): boolean {
  const step = stepOf(input);
  const min = parseFloat(input.min), max = parseFloat(input.max);
  if (Number.isFinite(min)) value = Math.max(min, value);
  if (Number.isFinite(max)) value = Math.min(max, value);
  const text = value.toFixed(decimalsOf(step)).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  if (text === input.value) return false;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

function end(commit: boolean): void {
  const s = scrub;
  scrub = null;
  document.documentElement.classList.remove("is-number-scrubbing");
  if (!s) return;
  if (!s.dragging) {
    // A click: type into it.
    s.input.focus();
    s.input.select();
    return;
  }
  if (!commit) {
    if (s.input.value !== s.original) {
      s.input.value = s.original;
      s.input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return;
  }
  if (s.changed && s.input.value !== s.original) s.input.dispatchEvent(new Event("change", { bubbles: true }));
}

document.addEventListener("pointerdown", (e) => { lastPointerType = e.pointerType || "mouse"; }, true);

document.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || lastPointerType !== "mouse" || !isScrubbable(e.target)) return;
  const input = e.target;
  if (document.activeElement === input) return;
  // The spin arrows sit at the right edge.
  if (e.offsetX > input.clientWidth - SPINNER_PX) return;
  e.preventDefault();
  const value = parseFloat(input.value);
  scrub = {
    input,
    original: input.value,
    baseValue: Number.isFinite(value) ? value : 0,
    baseX: e.clientX,
    mode: speed(e),
    dragging: false,
    changed: false,
  };
}, true);

window.addEventListener("mousemove", (e) => {
  const s = scrub;
  if (!s) return;
  if (!s.input.isConnected) { scrub = null; return; }
  if (!s.dragging) {
    if (Math.abs(e.clientX - s.baseX) < THRESHOLD_PX) return;
    s.dragging = true;
    s.baseX = e.clientX;
    document.documentElement.classList.add("is-number-scrubbing");
  }
  e.preventDefault();
  // A modifier pressed or released mid-drag continues from where the value is now.
  const mode = speed(e);
  if (mode !== s.mode) {
    const now = parseFloat(s.input.value);
    s.baseValue = Number.isFinite(now) ? now : s.baseValue;
    s.baseX = e.clientX;
    s.mode = mode;
  }
  const step = stepOf(s.input);
  const steps = Math.trunc(((e.clientX - s.baseX) / PX_PER_STEP) * s.mode);
  if (setValue(s.input, s.baseValue + steps * step)) s.changed = true;
});

window.addEventListener("mouseup", (e) => {
  if (scrub && e.button === 0) end(true);
});

window.addEventListener("keydown", (e) => {
  if (scrub?.dragging && e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    end(false);
  }
}, true);

// Leaving the window mid-drag keeps what was dragged to; a pending click is dropped.
window.addEventListener("blur", () => {
  if (scrub?.dragging) end(true);
  else scrub = null;
});
