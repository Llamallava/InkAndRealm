// Packed geometry, the same format as InkAndRealm.Shared/Document/GeometryBlob.cs:
//   u8 version (1) | u8 stride | u16 reserved | i32 ringCount | i32 ringLength[ringCount] | f32 values
// little-endian. A ring is ringLength * stride floats (x, y[, width]).

export const FORMAT_VERSION = 1;
export const HEADER_BYTES = 8;

export interface Rings {
  stride: number;
  rings: Float32Array[];
}

export function decodeBytes(bytes: Uint8Array): Rings {
  if (bytes.byteLength < HEADER_BYTES) return { stride: 2, rings: [] };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stride = view.getUint8(1);
  const count = view.getInt32(4, true);
  const rings: Float32Array[] = [];
  let offset = HEADER_BYTES + count * 4;
  for (let r = 0; r < count; r++) {
    const length = view.getInt32(HEADER_BYTES + r * 4, true);
    const values = new Float32Array(length * stride);
    for (let i = 0; i < values.length; i++) {
      values[i] = view.getFloat32(offset, true);
      offset += 4;
    }
    rings.push(values);
  }
  return { stride, rings };
}

export function encodeBytes(rings: ArrayLike<number>[], stride: number): Uint8Array {
  let values = 0;
  for (const ring of rings) values += ring.length;
  const bytes = new Uint8Array(HEADER_BYTES + rings.length * 4 + values * 4);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, FORMAT_VERSION);
  view.setUint8(1, stride);
  view.setInt32(4, rings.length, true);
  let offset = HEADER_BYTES;
  for (const ring of rings) {
    view.setInt32(offset, ring.length / stride, true);
    offset += 4;
  }
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      view.setFloat32(offset, ring[i], true);
      offset += 4;
    }
  }
  return bytes;
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function decode(base64: string | null | undefined): Rings {
  return base64 ? decodeBytes(base64ToBytes(base64)) : { stride: 2, rings: [] };
}
