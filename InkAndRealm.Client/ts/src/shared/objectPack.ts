// The compact binary form of a snapshot's placed objects, read by C# (InkAndRealm.Shared/Api/
// ObjectPack.cs documents the layout). The browser parses snapshot JSON natively in milliseconds,
// while the WebAssembly interpreter needed seconds for the GUID and float text of a big map, so
// the editor hands C# the objects in this form.

import type { PlacedObject } from "./types";

export const RECORD_BYTES = 64;
const MAGIC = [0x49, 0x52, 0x4f, 0x31]; // "IRO1"

// Text-order byte i goes to GUID_SLOT[i]: .NET keeps the first three groups little-endian.
const GUID_SLOT = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];

function writeGuid(view: DataView, offset: number, guid: string): void {
  let byte = 0;
  let high = -1;
  for (let i = 0; i < guid.length && byte < 16; i++) {
    const code = guid.charCodeAt(i);
    let digit: number;
    if (code >= 48 && code <= 57) digit = code - 48;
    else if (code >= 97 && code <= 102) digit = code - 87;
    else if (code >= 65 && code <= 70) digit = code - 55;
    else continue; // dashes and braces
    if (high < 0) high = digit;
    else {
      view.setUint8(offset + GUID_SLOT[byte++], (high << 4) | digit);
      high = -1;
    }
  }
  if (byte !== 16) throw new Error(`Not a GUID: ${guid}`);
}

export function packObjects(objects: readonly PlacedObject[]): Uint8Array {
  const encoder = new TextEncoder();
  const strings: Uint8Array[] = [];
  const index = new Map<string, number>();
  const intern = (value: string): number => {
    let i = index.get(value);
    if (i === undefined) {
      if (strings.length > 0xffff) throw new Error("Too many distinct asset strings.");
      i = strings.length;
      const bytes = encoder.encode(value);
      if (bytes.length > 0xffff) throw new Error("Asset string too long.");
      strings.push(bytes);
      index.set(value, i);
    }
    return i;
  };
  const refs = new Uint16Array(objects.length * 3);
  for (let i = 0; i < objects.length; i++) {
    const o = objects[i];
    refs[i * 3] = intern(o.assetType ?? "");
    refs[i * 3 + 1] = intern(o.style ?? "");
    refs[i * 3 + 2] = intern(o.variant ?? "");
  }

  let head = 12;
  for (const s of strings) head += 2 + s.length;
  const start = (head + 3) & ~3;
  const out = new Uint8Array(start + objects.length * RECORD_BYTES);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint32(4, objects.length, true);
  view.setUint32(8, strings.length, true);
  let at = 12;
  for (const s of strings) {
    view.setUint16(at, s.length, true);
    out.set(s, at + 2);
    at += 2 + s.length;
  }

  for (let i = 0; i < objects.length; i++) {
    const o = objects[i];
    const r = start + i * RECORD_BYTES;
    writeGuid(view, r, o.id);
    writeGuid(view, r + 16, o.layerId);
    view.setUint16(r + 32, refs[i * 3], true);
    view.setUint16(r + 34, refs[i * 3 + 1], true);
    view.setUint16(r + 36, refs[i * 3 + 2], true);
    view.setUint8(r + 38, o.mirrorX ? 1 : 0);
    view.setInt32(r + 40, o.assetVersion | 0, true);
    view.setFloat32(r + 44, o.x, true);
    view.setFloat32(r + 48, o.y, true);
    view.setFloat32(r + 52, o.size, true);
    view.setFloat32(r + 56, o.rotation, true);
    view.setInt32(r + 60, o.seed | 0, true);
  }
  return out;
}

// Splits snapshot JSON for C#: uint32 restLength, the JSON without its objects, the object pack.
export function splitSnapshot(bytes: Uint8Array): Uint8Array {
  const snapshot = JSON.parse(new TextDecoder().decode(bytes)) as { objects?: PlacedObject[] };
  const pack = packObjects(snapshot.objects ?? []);
  snapshot.objects = [];
  const rest = new TextEncoder().encode(JSON.stringify(snapshot));
  const out = new Uint8Array(4 + rest.length + pack.length);
  new DataView(out.buffer).setUint32(0, rest.length, true);
  out.set(rest, 4);
  out.set(pack, 4 + rest.length);
  return out;
}
