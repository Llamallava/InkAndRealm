// The object pack shared with C# (InkAndRealm.Tests/Document/ObjectPackTests.cs writes the
// fixture): packing the same objects gives the same bytes.
import { describe, expect, it } from "vitest";
import fixture from "../../../InkAndRealm.Tests/Fixtures/objectPack.json";
import { bytesToBase64 } from "../src/shared/geometryBlob";
import { packObjects, splitSnapshot } from "../src/shared/objectPack";
import type { PlacedObject } from "../src/shared/types";

const objects = fixture.objects as unknown as PlacedObject[];

describe("object packs shared with C#", () => {
  it("packs byte for byte like C#", () => {
    expect(bytesToBase64(packObjects(objects))).toBe(fixture.pack);
  });

  it("packs nothing into a 12-byte header", () => {
    expect(packObjects([]).length).toBe(12);
  });

  it("splits a snapshot into the rest JSON and the pack", () => {
    const json = JSON.stringify({ revision: 7, settings: { name: "x" }, objects, titles: [] });
    const out = splitSnapshot(new TextEncoder().encode(json));
    const restLength = new DataView(out.buffer).getUint32(0, true);
    const rest = JSON.parse(new TextDecoder().decode(out.subarray(4, 4 + restLength)));
    expect(rest).toEqual({ revision: 7, settings: { name: "x" }, objects: [], titles: [] });
    expect(bytesToBase64(out.subarray(4 + restLength))).toBe(fixture.pack);
  });

  it("rejects ids that aren't GUIDs", () => {
    expect(() => packObjects([{ ...objects[0], id: "nope" }])).toThrow();
  });
});
