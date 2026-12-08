import { readFileSync } from "node:fs";
import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import {
  byte,
  check,
  compound,
  decode,
  encode,
  strict,
  type DecodeError,
  type Endian,
  type Result,
} from "../src/index.js";
import { decoded, fixture, fixtures, named, ok, root, utf } from "./nbt.js";

const keys = (names: readonly string[]): number[] => names.flatMap((name) => named(1, name, 0));
const many = Array.from({ length: 20 }, (_, i) => `key${i}`);

it.each(fixtures)("accepts the %s fixture with and without its codec", (name) => {
  const bytes = fixture(name);
  expect(check(bytes)).toEqual({ ok: true, value: undefined });
  expect(check(bytes, decoded(bytes).codec)).toEqual({ ok: true, value: undefined });
});

it.each([
  ["a small compound", ["a", "b", "a"]],
  ["a wide compound", [...many, "key3"]],
  ["two keys with the same hash", ["k32728", "k261234", "k32728"]],
  ["a wide compound after a hash collision", [...many, "k32728", "k261234", "key7"]],
  [
    "a hash collision found while switching to a map",
    [...many.slice(0, 15), "k32728", "k261234", "k32728"],
  ],
])("finds a duplicate key in %s, like decode", (_name, names) => {
  const bytes = root(...keys(names));
  const result = check(bytes);
  expect(result).toMatchObject({ ok: false, error: { kind: "DuplicateKey" } });
  expect(result).toEqual({ ok: false, error: errorOf(bytes) });
});

it.each([
  ["distinct keys with the same hash", ["k32728", "k261234"]],
  ["a wide compound with a hash collision", [...many, "k32728", "k261234"]],
])("accepts %s", (_name, names) => {
  expect(check(root(...keys(names)))).toEqual({ ok: true, value: undefined });
});

it("treats keys that decode to the same text as duplicates", () => {
  const fourByte = [0, 4, 0xf0, 0x9f, 0x98, 0x80];
  const surrogates = [0, 6, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80];
  const bytes = root(1, ...fourByte, 0, 1, ...surrogates, 0);
  expect(check(bytes)).toEqual({ ok: false, error: errorOf(bytes) });
  expect(errorOf(bytes)).toMatchObject({ kind: "DuplicateKey", path: ["😀"] });
});

it("reports codec errors with their paths", () => {
  const codec = strict(compound({ a: byte }));
  expect(check(root(...named(1, "b", 0)), codec)).toEqual({
    ok: false,
    error: { kind: "UnknownKey", offset: 3, path: ["b"] },
  });
});

it.each([
  ["a missing key", compound({ "Ã©": byte }), { kind: "MissingKey", offset: 9, path: ["Ã©"] }],
  [
    "an unknown key",
    strict(compound({ "Ã©": byte })),
    { kind: "UnknownKey", offset: 3, path: ["é"] },
  ],
])("matches non-ASCII keys by their text, like decode, giving %s", (_name, codec, error) => {
  const bytes = root(1, 0, 2, 0xc3, 0xa9, 5, 0);
  expect(check(bytes, codec)).toEqual({ ok: false, error });
  expect(decode(bytes, codec)).toEqual({ ok: false, error });
});

it("reads little-endian data", () => {
  expect(check(new Uint8Array([8, 0, 0, 2, 0, 0x68, 0x69]), { endian: "little" }).ok).toBe(true);
  expect(check(new Uint8Array([8, 0, 0, ...utf("hi")])).ok).toBe(true);
});

test.prop([fc.uint8Array({ maxLength: 64 })])("agrees with decode on random bodies", (body) => {
  const bytes = new Uint8Array([10, 0, 0, ...body]);
  const result = check(bytes);
  expect(result.ok ? undefined : result.error).toEqual(errorOf(bytes));
});

function errorOf(bytes: Uint8Array): unknown {
  const result = decode(bytes);
  return result.ok ? undefined : result.error;
}

const bigtest = new Uint8Array(readFileSync(new URL("fixtures/bigtest.nbt", import.meta.url)));
const damageable = [bigtest, ok(encode({ ...decoded(bigtest), endian: "little-varint" }))].map(
  (bytes, i) => {
    const endian: Endian = i === 0 ? "big" : "little-varint";
    return { bytes, endian, codec: decoded(bytes, endian).codec };
  },
);
const damage = fc.record({ cut: fc.boolean(), at: fc.nat(), value: fc.nat({ max: 255 }) });

const failure = (result: Result<unknown, DecodeError>): DecodeError | undefined =>
  result.ok ? undefined : result.error;

test.prop([damage], { numRuns: 300 })(
  "agrees with decode on damaged real files",
  ({ cut, at, value }) => {
    for (const { bytes, endian, codec } of damageable) {
      const damaged = cut ? bytes.slice(0, at % bytes.length) : bytes.slice();
      if (!cut) damaged[at % damaged.length] = value;
      expect(failure(check(damaged, { endian }))).toEqual(failure(decode(damaged, { endian })));
      expect(failure(check(damaged, codec, { endian }))).toEqual(
        failure(decode(damaged, codec, { endian })),
      );
    }
  },
);
