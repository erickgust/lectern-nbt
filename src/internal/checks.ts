import type { Codec, CompoundCodec } from "../codec.js";
import type { DecodeError, DecodeFirstError, Path, TagName } from "../result.js";
import { decodeString } from "./mutf8.js";

export type ReadKind =
  | "UnexpectedEnd"
  | "BadTag"
  | "NegativeLength"
  | "InvalidString"
  | "DuplicateKey"
  | "TooDeep"
  | "TagMismatch"
  | "MissingKey"
  | "UnknownKey"
  | "InvalidVarint";

export class ReadFailure extends Error {
  readonly kind: ReadKind;
  readonly offset: number;
  readonly expected: number;
  readonly found: number;
  readonly path: (string | number)[] = [];

  constructor(kind: ReadKind, offset: number, expected = 0, found = 0) {
    super(`${kind} at ${offset}`);
    this.kind = kind;
    this.offset = offset;
    this.expected = expected;
    this.found = found;
  }
}

export const HOST_LITTLE: boolean = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export const TAG_NAMES: readonly TagName[] = [
  "end",
  "byte",
  "short",
  "int",
  "long",
  "float",
  "double",
  "byteArray",
  "string",
  "list",
  "compound",
  "intArray",
  "longArray",
];

export function trailingBytes(offset: number): DecodeError {
  return { kind: "TrailingBytes", offset, path: [] };
}

export function toError(failure: ReadFailure, path: Path): DecodeFirstError {
  const { kind, offset } = failure;
  if (kind !== "TagMismatch") return { kind, offset, path };
  const expected = TAG_NAMES[failure.expected]!;
  return { kind, offset, path, expected, found: TAG_NAMES[failure.found]! };
}

export const MAX_DEPTH = 512;
export const MIN_SIZE: readonly number[] = [0, 1, 2, 4, 8, 4, 8, 4, 2, 5, 1, 4, 4];

export function fail(kind: ReadKind, offset: number): never {
  throw new ReadFailure(kind, offset);
}

export function expectTag(expected: number, found: number, offset: number): void {
  if (expected !== found) throw new ReadFailure("TagMismatch", offset, expected, found);
}

export function expectItem(item: Codec, type: number, length: number, offset: number): void {
  if (type !== 0 || length !== 0) expectTag(item.tag, type, offset);
}

export type Indexes = Map<CompoundCodec, Map<string, number>>;

export function fieldIndex(indexes: Indexes, codec: CompoundCodec, key: string): number {
  let index = indexes.get(codec);
  if (index === undefined) {
    index = new Map(codec.keys.map((name, i) => [name, i]));
    indexes.set(codec, index);
  }
  return index.get(key) ?? -1;
}

export function missingKey(codec: CompoundCodec, has: (index: number) => boolean): number {
  return codec.optionals.findIndex((optional, i) => !optional && !has(i));
}

export const MIN_SIZE_VARINT: readonly number[] = [0, 1, 2, 1, 1, 4, 8, 1, 1, 2, 1, 1, 1];

export let cursor = 0;

export function uvarint32(bytes: Uint8Array, pos: number): number {
  let result = 0;
  for (let at = pos, shift = 0; ; shift += 7) {
    const b = bytes[at++];
    if (b === undefined) fail("UnexpectedEnd", pos);
    if (shift === 28) {
      if (b > 0x0f) fail("InvalidVarint", pos);
      cursor = at;
      return result + b * 0x1000_0000;
    }
    result |= (b & 0x7f) << shift;
    if (b < 0x80) {
      cursor = at;
      return result;
    }
  }
}

export function zigzag32(bytes: Uint8Array, pos: number): number {
  const u = uvarint32(bytes, pos);
  return (u >>> 1) ^ -(u & 1);
}

export function zigzag64(bytes: Uint8Array, pos: number): bigint {
  let low = 0;
  let high = 0;
  for (let at = pos, i = 0; ; i++) {
    const b = bytes[at++];
    if (b === undefined) fail("UnexpectedEnd", pos);
    if (i === 9 && b > 1) fail("InvalidVarint", pos);
    if (i < 4) low |= (b & 0x7f) << (i * 7);
    else high += (b & 0x7f) * 2 ** ((i - 4) * 7);
    if (b < 0x80) {
      cursor = at;
      break;
    }
  }
  if (high === 0) return BigInt((low >>> 1) ^ -(low & 1));
  const u = (BigInt(high) << 28n) | BigInt(low);
  return BigInt.asIntN(64, (u >> 1n) ^ -(u & 1n));
}

export function stringAt(bytes: Uint8Array, view: DataView, pos: number, little: boolean): number {
  const end = pos + 2 + view.getUint16(pos, little);
  cursor = pos + 2;
  if (end > bytes.length) fail("UnexpectedEnd", pos);
  return end;
}

export function varintStringAt(bytes: Uint8Array, _view: DataView, pos: number): number {
  const end = uvarint32(bytes, pos) + cursor;
  if (end > bytes.length) fail("UnexpectedEnd", pos);
  return end;
}

export function textAt(bytes: Uint8Array, pos: number, start: number, end: number): string {
  return decodeString(bytes, start, end) ?? fail("InvalidString", pos);
}

export function arrayLength(
  _bytes: Uint8Array,
  view: DataView,
  pos: number,
  size: number,
  little: boolean,
): number {
  const length = view.getInt32(pos, little);
  if (length < 0) fail("NegativeLength", pos);
  cursor = pos + 4;
  if (cursor + length * size > view.byteLength) fail("UnexpectedEnd", pos);
  return length;
}

export function varintArrayLength(
  bytes: Uint8Array,
  _view: DataView,
  pos: number,
  size: number,
): number {
  const length = zigzag32(bytes, pos);
  if (length < 0) fail("NegativeLength", pos);
  if (cursor + length * size > bytes.length) fail("UnexpectedEnd", pos);
  return length;
}

function checkHeader(
  bytes: Uint8Array,
  pos: number,
  type: number,
  length: number,
  sizes: readonly number[],
): number {
  if (length < 0) fail("NegativeLength", pos);
  if (type > 12 || (type === 0 && length > 0)) fail("BadTag", pos);
  if (cursor + length * sizes[type]! > bytes.length) fail("UnexpectedEnd", pos);
  return length;
}

export function listHeader(
  bytes: Uint8Array,
  view: DataView,
  pos: number,
  little: boolean,
): number {
  if (pos + 5 > bytes.length) fail("UnexpectedEnd", pos);
  cursor = pos + 5;
  return checkHeader(bytes, pos, bytes[pos]!, view.getInt32(pos + 1, little), MIN_SIZE);
}

export function varintListHeader(bytes: Uint8Array, _view: DataView, pos: number): number {
  const type = bytes[pos];
  if (type === undefined) fail("UnexpectedEnd", pos);
  return checkHeader(bytes, pos, type, zigzag32(bytes, pos + 1), MIN_SIZE_VARINT);
}

export function entryTag(bytes: Uint8Array, pos: number): number {
  const type = bytes[pos];
  if (type === undefined) fail("UnexpectedEnd", pos);
  if (type > 12) fail("BadTag", pos);
  return type;
}

export function rootTag(bytes: Uint8Array): number {
  const type = entryTag(bytes, 0);
  if (type === 0) fail("BadTag", 0);
  return type;
}
