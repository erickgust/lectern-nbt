import { readFileSync } from "node:fs";
import { fc } from "@fast-check/vitest";
import { Float32, Int16, Int32, Int8, write, type RootTagLike, type Tag } from "nbtify";
import {
  decode,
  type Codec,
  type DecodeError,
  type Endian,
  type NbtDocument,
  type Result,
} from "../src/index.js";

export const fixtures: readonly string[] = ["entities", "chunks", "strings"];

export const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../bench/fixtures/${name}.nbt`, import.meta.url)));

export const nbtify = (root: RootTagLike, endian: Endian = "big"): Promise<Uint8Array> =>
  write(root, { rootName: "", endian, compression: null });

export function decoded(bytes: Uint8Array, endian: Endian = "big"): NbtDocument {
  const result = decode(bytes, { endian });
  if (!result.ok) throw new Error(`${result.error.kind} at ${result.error.offset ?? "?"}`);
  return result.value;
}

export function decodedWith<C extends Codec>(bytes: Uint8Array, codec: C): NbtDocument<C> {
  const result = decode(bytes, codec);
  if (!result.ok) throw new Error(`${result.error.kind} at ${result.error.path.join(".")}`);
  return result.value;
}

export function ok<T>(result: Result<T, { readonly kind: string }>): T {
  if (!result.ok) throw new Error(result.error.kind);
  return result.value;
}

export function errorOf(bytes: readonly number[] | Uint8Array): DecodeError | undefined {
  const result = decode(new Uint8Array(bytes));
  return result.ok ? undefined : result.error;
}

type Entry = readonly [key: string, codec: Codec, optional: boolean];

export const fields = (codec: Codec | undefined): readonly Entry[] =>
  codec?.tag === 10
    ? codec.codecs.map((item, i): Entry => [codec.keys[i] ?? "", item, codec.optionals[i] === true])
    : [];

export const items = (codec: Codec | undefined): readonly Codec[] =>
  codec !== undefined && "items" in codec ? codec.items : [];

export const itemOf = (codec: Codec | undefined): Codec | undefined =>
  codec !== undefined && "item" in codec ? codec.item : undefined;

export const utf = (text: string): number[] => [0, text.length, ...new TextEncoder().encode(text)];
export const named = (tag: number, name: string, ...payload: number[]): number[] => [
  tag,
  ...utf(name),
  ...payload,
];
export const root = (...entries: number[]): Uint8Array => new Uint8Array([10, 0, 0, ...entries, 0]);
export const int32 = (n: number): number[] => [
  (n >> 24) & 0xff,
  (n >> 16) & 0xff,
  (n >> 8) & 0xff,
  n & 0xff,
];

export function unwrap(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => unwrap(item));
  if (ArrayBuffer.isView(value)) return value;
  if (typeof value === "object" && value !== null) {
    if (value.constructor !== Object) return value.valueOf();
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unwrap(item)]));
  }
  return value;
}

function sameBytes(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (a.constructor !== b.constructor || a.byteLength !== b.byteLength) return false;
  const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return left.every((byte, i) => byte === right[i]);
}

export function firstDifference(a: unknown, b: unknown, path = "$"): string | undefined {
  if (Object.is(a, b)) return undefined;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) return sameBytes(a, b) ? undefined : path;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return path;
  const keys = Object.keys(a);
  if (keys.join() !== Object.keys(b).join()) return `${path} keys`;
  for (const key of keys) {
    const found = firstDifference(Reflect.get(a, key), Reflect.get(b, key), `${path}.${key}`);
    if (found !== undefined) return found;
  }
  return undefined;
}

const long64 = fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n });
const leaves: fc.Arbitrary<Tag>[] = [
  fc.integer({ min: -128, max: 127 }).map((n) => new Int8(n)),
  fc.integer({ min: -32_768, max: 32_767 }).map((n) => new Int16(n)),
  fc.integer().map((n) => new Int32(n)),
  long64,
  fc.float({ noNaN: true }).map((n) => new Float32(n)),
  fc.double({ noNaN: true }),
  fc.string(),
  fc.array(fc.integer({ min: -128, max: 127 })).map((n) => Int8Array.from(n)),
  fc.array(fc.integer()).map((n) => Int32Array.from(n)),
  fc.array(long64).map((n) => BigInt64Array.from(n)),
];
const lists = (elements: readonly fc.Arbitrary<Tag>[]): fc.Arbitrary<Tag>[] =>
  elements.map((item) => fc.array(item, { maxLength: 4 }));

function tree(depth: number, key: fc.Arbitrary<string>): fc.Arbitrary<Tag> {
  if (depth === 0) return fc.oneof(...leaves, ...lists(leaves));
  const record: fc.Arbitrary<Tag> = fc.dictionary(key, tree(depth - 1, key), { maxKeys: 4 });
  const elements = [...leaves, record, ...lists(leaves)];
  return fc.oneof(...elements, ...lists(elements));
}

export const rootOf = (key: fc.Arbitrary<string>): fc.Arbitrary<RootTagLike> =>
  fc.dictionary(key, tree(2, key), { maxKeys: 6 });
