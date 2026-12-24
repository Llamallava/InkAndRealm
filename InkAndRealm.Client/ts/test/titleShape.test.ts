import { describe, expect, it } from "vitest";
import type { Title } from "../src/shared/types";
import { isReadable, titleBox } from "../src/editor/titleShape";

const title = (over: Partial<Title> = {}): Title => ({
  id: "t", layerId: "l", name: "Old well", x: 0, y: 0, size: 1, targetId: null, area: null, ...over
});

describe("titleShape", () => {
  it("puts a title's text on its anchor", () => {
    const box = titleBox(title(), 80);
    expect(box).toEqual({ x0: -40, y0: -16, x1: 40, y1: 3 });
  });

  it("stands a pin on its anchor with the name below", () => {
    const box = titleBox(title({ pin: true }), 80);
    expect(box.y0).toBeLessThan(-20); // the marker rises above the spot
    expect(box.y1).toBeGreaterThan(16); // the name hangs below it
    expect(box.x0).toBe(-40);
    // A pin without a name is just the marker, still wide enough to click.
    const bare = titleBox(title({ pin: true, name: "" }), 0);
    expect(bare.x1 - bare.x0).toBeGreaterThan(10);
    expect(bare.y1).toBeLessThan(5);
  });

  it("scales with size", () => {
    expect(titleBox(title({ pin: true, size: 2 }), 0).y0).toBeLessThan(titleBox(title({ pin: true }), 0).y0);
  });

  it("lets players open pins and titles with notes", () => {
    expect(isReadable(title())).toBe(false);
    expect(isReadable(title({ note: "  " }))).toBe(false);
    expect(isReadable(title({ note: "Smells of iron" }))).toBe(true);
    expect(isReadable(title({ pin: true }))).toBe(true);
  });
});
