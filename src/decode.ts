import type { Codec, Endian, NbtDocument } from "./codec.js";
import { ReadFailure, toError, trailingBytes } from "./internal/checks.js";
import { codecOrOptions } from "./internal/overload.js";
import { locate } from "./internal/path.js";
import { readTree } from "./internal/reader.js";
import type { DecodeError, DecodeFirstError, Result } from "./result.js";

export interface DecodeOptions {
  readonly endian?: Endian;
  readonly nameless?: boolean;
}

export interface Decoded<C extends Codec = Codec> {
  readonly doc: NbtDocument<C>;
  readonly length: number;
}

export function decode<C extends Codec>(
  bytes: Uint8Array,
  codec: C,
  options?: DecodeOptions,
): Result<NbtDocument<C>, DecodeError>;
export function decode(
  bytes: Uint8Array,
  options?: DecodeOptions,
): Result<NbtDocument, DecodeError>;
export function decode(
  bytes: Uint8Array,
  first?: Codec | DecodeOptions,
  second?: DecodeOptions,
): Result<NbtDocument, DecodeError> {
  const { codec: expected, options } = codecOrOptions(first, second);
  return decodeWith(bytes, expected, options.endian ?? "big", options.nameless === true);
}

export function decodeFirst<C extends Codec>(
  bytes: Uint8Array,
  codec: C,
  options?: DecodeOptions,
): Result<Decoded<C>, DecodeFirstError>;
export function decodeFirst(
  bytes: Uint8Array,
  options?: DecodeOptions,
): Result<Decoded, DecodeFirstError>;
export function decodeFirst(
  bytes: Uint8Array,
  first?: Codec | DecodeOptions,
  second?: DecodeOptions,
): Result<Decoded, DecodeFirstError> {
  const { codec, options } = codecOrOptions(first, second);
  return decodeStart(bytes, codec, options.endian ?? "big", options.nameless === true);
}

function decodeStart(
  bytes: Uint8Array,
  expected: Codec | undefined,
  endian: Endian,
  nameless: boolean = false,
): Result<Decoded, DecodeFirstError> {
  try {
    const { name, root, codec, end } = readTree(bytes, endian, expected, nameless);
    return { ok: true, value: { doc: { name, root, codec, endian }, length: end } };
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    const located = locate(bytes, endian, expected, nameless);
    return { ok: false, error: toError(error, typeof located === "number" ? [] : located.path) };
  }
}

export function decodeWith(
  bytes: Uint8Array,
  expected: Codec | undefined,
  endian: Endian,
  nameless: boolean = false,
): Result<NbtDocument, DecodeError> {
  const result = decodeStart(bytes, expected, endian, nameless);
  if (!result.ok) return result;
  const { doc, length } = result.value;
  return length === bytes.length
    ? { ok: true, value: doc }
    : { ok: false, error: trailingBytes(length) };
}
