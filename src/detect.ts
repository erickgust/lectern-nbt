import type { Endian } from "./codec.js";
import { toBrand, type Int } from "./internal/brand.js";
import { ReadFailure, cursor, uvarint32 } from "./internal/checks.js";
import { isValidString } from "./internal/mutf8.js";
import type { DetectError, Result } from "./result.js";

export type Format =
  | { readonly compression: "gzip" | "zlib" }
  | { readonly compression: "none"; readonly endian: Endian; readonly storageVersion?: Int };

function u16(bytes: Uint8Array, at: number, little: boolean): number {
  const a = bytes[at] ?? 0;
  const b = bytes[at + 1] ?? 0;
  return little ? a | (b << 8) : (a << 8) | b;
}

function plausibleString(bytes: Uint8Array, at: number, little: boolean): number | undefined {
  if (at + 2 > bytes.length) return undefined;
  const end = at + 2 + u16(bytes, at, little);
  return end <= bytes.length && isValidString(bytes, at + 2, end) ? end : undefined;
}

function plausible(bytes: Uint8Array, little: boolean): boolean {
  const type = bytes[0] ?? 0;
  if (type < 1 || type > 12) return false;
  const end = plausibleString(bytes, 1, little);
  if (end === undefined) return false;
  if (type !== 10) return true;
  const first = bytes[end];
  if (first === undefined || first > 12) return false;
  if (first === 0) return end + 1 === bytes.length;
  return plausibleString(bytes, end + 1, little) !== undefined;
}

function uvarintAt(bytes: Uint8Array, at: number): [value: number, end: number] | undefined {
  try {
    return [uvarint32(bytes, at), cursor];
  } catch (error) {
    if (error instanceof ReadFailure) return undefined;
    throw error;
  }
}

function plausibleVarintString(bytes: Uint8Array, at: number): number | undefined {
  const length = uvarintAt(bytes, at);
  if (length === undefined) return undefined;
  const end = length[1] + length[0];
  return end <= bytes.length && isValidString(bytes, length[1], end) ? end : undefined;
}

function plausibleVarint(bytes: Uint8Array): boolean {
  const type = bytes[0];
  if (type !== 9 && type !== 10) return false;
  const end = plausibleVarintString(bytes, 1);
  if (end === undefined) return false;
  const first = bytes[end];
  if (first === undefined || first > 12) return false;
  if (type === 9) {
    const length = uvarintAt(bytes, end + 1);
    if (length === undefined) return false;
    return length[0] % 2 === 0 && (first !== 0 || length[0] === 0);
  }
  if (first === 0) return end + 1 === bytes.length;
  return plausibleVarintString(bytes, end + 1) !== undefined;
}

export function headerOf(bytes: Uint8Array): Int | undefined {
  if (bytes.length < 8) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.length - 8) return undefined;
  return plausible(bytes.subarray(8), true) ? toBrand<Int>(view.getInt32(0, true)) : undefined;
}

export function endianOf(bytes: Uint8Array): Endian | undefined {
  if (plausible(bytes, false)) return "big";
  if (plausible(bytes, true)) return "little";
  return plausibleVarint(bytes) ? "little-varint" : undefined;
}

export function compressionOf(bytes: Uint8Array): "gzip" | "zlib" | undefined {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "gzip";
  const flags = bytes[1];
  if (bytes[0] === 0x78 && flags !== undefined && (0x7800 + flags) % 31 === 0) return "zlib";
  return undefined;
}

export function detect(bytes: Uint8Array): Result<Format, DetectError> {
  const compression = compressionOf(bytes);
  if (compression !== undefined) return { ok: true, value: { compression } };
  const storageVersion = headerOf(bytes);
  if (storageVersion !== undefined) {
    return { ok: true, value: { compression: "none", endian: "little", storageVersion } };
  }
  const endian = endianOf(bytes);
  if (endian === undefined) return { ok: false, error: { kind: "UnknownFormat", path: [] } };
  return { ok: true, value: { compression: "none", endian } };
}
