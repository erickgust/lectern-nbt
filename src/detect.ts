import type { Compression, Endian } from "./codec.js";
import { decompress } from "./compression.js";
import type { ReadOptions } from "./file.js";
import { toBrand, type Int } from "./internal/brand.js";
import { ReadFailure, cursor, uvarint32 } from "./internal/checks.js";
import { isValidString } from "./internal/mutf8.js";
import { LAST_TAG } from "./internal/tags.js";
import type { DecompressError, DetectError, Result } from "./result.js";

type Body = { readonly endian: Endian; readonly storageVersion?: Int };

export type Format =
  | { readonly compression: "gzip" | "zlib" }
  | { readonly compression: "none"; readonly endian: Endian; readonly storageVersion?: Int };

export type Resolved = Body & { readonly compression: Compression; readonly payload: Uint8Array };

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
  if (type < 1 || type > LAST_TAG) return false;
  const end = plausibleString(bytes, 1, little);
  if (end === undefined) return false;
  if (type !== 10) return true;
  const first = bytes[end];
  if (first === undefined || first > LAST_TAG) return false;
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
  if (first === undefined || first > LAST_TAG) return false;
  if (type === 9) {
    const length = uvarintAt(bytes, end + 1);
    if (length === undefined) return false;
    return length[0] % 2 === 0 && (first !== 0 || length[0] === 0);
  }
  if (first === 0) return end + 1 === bytes.length;
  return plausibleVarintString(bytes, end + 1) !== undefined;
}

function headerOf(bytes: Uint8Array): Int | undefined {
  const length = u16(bytes, 4, true) + u16(bytes, 6, true) * 0x1_0000;
  if (bytes.length < 8 || length !== bytes.length - 8) return undefined;
  if (!plausible(bytes.subarray(8), true)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return toBrand<Int>(view.getInt32(0, true));
}

function startsLittle(bytes: Uint8Array): boolean {
  const firstLength = bytes[0] === 10 && u16(bytes, 1, false) === 0 ? 4 : 1;
  return bytes[firstLength] !== 0 && bytes[firstLength + 1] === 0;
}

function endianOf(bytes: Uint8Array): Endian | undefined {
  if (startsLittle(bytes) && plausible(bytes, true)) return "little";
  if (plausible(bytes, false)) return "big";
  if (plausible(bytes, true)) return "little";
  return plausibleVarint(bytes) ? "little-varint" : undefined;
}

export function withHeader(
  body: Uint8Array,
  endian: Endian,
  storageVersion: number | undefined,
): Uint8Array {
  if (storageVersion === undefined || endian !== "little") return body;
  const bytes = new Uint8Array(body.length + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, storageVersion, true);
  view.setUint32(4, body.length, true);
  bytes.set(body, 8);
  return bytes;
}

function bodyOf(bytes: Uint8Array, endian?: Endian): Body | undefined {
  const storageVersion = endian === undefined || endian === "little" ? headerOf(bytes) : undefined;
  if (storageVersion !== undefined) return { endian: "little", storageVersion };
  const found = endian ?? endianOf(bytes);
  return found === undefined ? undefined : { endian: found };
}

function compressionOf(bytes: Uint8Array): "gzip" | "zlib" | undefined {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "gzip";
  const flags = bytes[1];
  if (bytes[0] === 0x78 && flags !== undefined && (0x7800 + flags) % 31 === 0) return "zlib";
  return undefined;
}

export function detect(bytes: Uint8Array): Result<Format, DetectError> {
  const compression = compressionOf(bytes);
  if (compression !== undefined) return { ok: true, value: { compression } };
  const body = bodyOf(bytes);
  if (body === undefined) return { ok: false, error: { kind: "UnknownFormat", path: [] } };
  return { ok: true, value: { compression: "none", ...body } };
}

export async function resolveFormat(
  bytes: Uint8Array,
  options: Partial<ReadOptions>,
): Promise<Result<Resolved, DetectError | DecompressError>> {
  const nameless = options.nameless === true;
  const format = options.compression === undefined && !nameless ? detect(bytes) : undefined;
  if (format?.ok === false) return format;
  const compression =
    options.compression ?? format?.value.compression ?? compressionOf(bytes) ?? "none";
  const raw = await decompress(bytes, compression, options);
  if (!raw.ok) return raw;
  const { endian } = options;
  const body = nameless
    ? { endian: endian ?? "big" }
    : (bodyOf(raw.value, endian) ?? { endian: "big" });
  const payload = body.storageVersion === undefined ? raw.value : raw.value.subarray(8);
  return { ok: true, value: { ...body, compression, payload } };
}
