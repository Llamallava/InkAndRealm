// The geometry encoding shared with C# (InkAndRealm.Tests/Document/GeometryFixtureTests.cs writes
// the fixture): decoding gives the same rings, encoding gives the same bytes.
import { describe, expect, it } from "vitest";
import fixture from "../../../InkAndRealm.Tests/Fixtures/geometry.json";
import { base64ToBytes, bytesToBase64, decode, encodeBytes } from "../src/shared/geometryBlob";

const asFloat32 = (rings: number[][]) => rings.map((ring) => Array.from(ring, Math.fround));

describe("geometry blobs shared with C#", () => {
  it("decodes area chunks", () => {
    const { stride, rings } = decode(fixture.chunk.geometry);
    expect(stride).toBe(2);
    expect(rings.map((r) => Array.from(r))).toEqual(asFloat32(fixture.chunkRings));
  });

  it("decodes stride-3 river paths", () => {
    const { stride, rings } = decode(fixture.river.path);
    expect(stride).toBe(3);
    expect(rings.map((r) => Array.from(r))).toEqual(asFloat32(fixture.riverRings));
  });

  it("encodes byte for byte like C#", () => {
    expect(bytesToBase64(encodeBytes(fixture.chunkRings, 2))).toBe(fixture.chunk.geometry);
    expect(bytesToBase64(encodeBytes(fixture.riverRings, 3))).toBe(fixture.river.path);
  });

  it("handles empty and short input", () => {
    expect(decode(null).rings).toEqual([]);
    expect(decode("").rings).toEqual([]);
    expect(base64ToBytes(bytesToBase64(new Uint8Array([1, 2, 3])))).toEqual(new Uint8Array([1, 2, 3]));
  });
});
