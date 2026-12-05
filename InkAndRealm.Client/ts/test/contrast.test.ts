// Overlay contrast (src/editor/contrast.ts) and the map cursors (src/editor/cursors.ts).
import { describe, expect, it } from "vitest";
import { alphaOf, haloFor, luminance } from "../src/editor/contrast";
import { CURSOR_NAMES, cursorCss } from "../src/editor/cursors";

describe("contrast", () => {
  it("reads hex and rgb colors", () => {
    expect(luminance("#ffffff")).toBeCloseTo(1);
    expect(luminance("#000")).toBeCloseTo(0);
    expect(luminance("rgb(255, 255, 255)")).toBeCloseTo(1);
    expect(alphaOf("rgba(246, 195, 67, 0.55)")).toBeCloseTo(0.55);
    expect(alphaOf("#f6c343")).toBe(1);
    expect(alphaOf("#ffffff80")).toBeCloseTo(128 / 255);
  });

  it("puts a dark halo under light marks and a light one under dark marks", () => {
    const dark = haloFor("#ffffff").color;
    const light = haloFor("#000000").color;
    expect(dark).not.toBe(light);
    // Selection gold, hover white, desert: dark halo.
    for (const c of ["#f6c343", "#ffffff", "rgba(255, 255, 255, 0.85)", "#d8b56a"]) expect(haloFor(c).color).toBe(dark);
    // Ink, erase red, water blue: light halo.
    for (const c of ["#2b3a4a", "#a33b2b", "#2f5d89", "#2f6f9f"]) expect(haloFor(c).color).toBe(light);
  });

  it("treats colors it cannot read as mid gray", () => {
    expect(luminance("not a color")).toBe(0.5);
    expect(alphaOf("not a color")).toBe(1);
  });
});

describe("cursors", () => {
  it("draws a cursor for every system cursor the canvas uses, falling back to it", () => {
    for (const name of ["default", "pointer", "crosshair", "cell", "text", "grab", "grabbing", "move", "copy", "not-allowed"]) {
      expect(CURSOR_NAMES).toContain(name);
      const css = cursorCss(name);
      expect(css).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) \d+ \d+, /);
      expect(css.endsWith(`, ${name}`)).toBe(true);
    }
  });

  it("passes other names through (the brushes hide the cursor and draw their own)", () => {
    expect(cursorCss("none")).toBe("none");
    expect(cursorCss("zoom-in")).toBe("zoom-in");
  });

  it("keeps hot spots inside the 32 px image", () => {
    for (const name of CURSOR_NAMES) {
      const m = /\) (\d+) (\d+), /.exec(cursorCss(name))!;
      expect(Number(m[1])).toBeLessThan(32);
      expect(Number(m[2])).toBeLessThan(32);
    }
  });
});
