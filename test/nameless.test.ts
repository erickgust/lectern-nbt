import { Float32, Int16, Int32, Int8, write as nbtifyWrite, type RootTagLike } from "nbtify";
import { expect, it } from "vitest";
import { byte, check, decode, encode } from "../src/index.js";
import { firstDifference, ok, unwrap } from "./nbt.js";

const nameless = (root: RootTagLike): Promise<Uint8Array> =>
  nbtifyWrite(root, { rootName: null, endian: "big", compression: null });

const every = {
  byte: new Int8(-128),
  short: new Int16(-300),
  ints: [new Int32(-(2 ** 31)), new Int32(300)],
  longs: [-(2n ** 63n), 2n ** 63n - 1n],
  float: new Float32(1.5),
  double: -2.25,
  bytes: new Int8Array([1, -2, 3]),
  string: "hi ✓ 😀",
  empty: [],
  nested: [[new Int8(1)], []],
  intArray: new Int32Array([1, -2]),
  longArray: new BigInt64Array([5n, -(2n ** 63n)]),
  compound: { a: new Int32(-1), b: {} },
};

const options = { nameless: true } as const;

const errorOf = (bytes: Uint8Array): unknown => {
  const result = decode(bytes, options);
  return result.ok ? undefined : result.error;
};

const checkErrorOf = (bytes: Uint8Array): unknown => {
  const result = check(bytes, options);
  return result.ok ? undefined : result.error;
};

it("matches NBTify's nameless bytes both ways", async () => {
  const theirs = await nameless(every);
  const doc = ok(decode(theirs, options));
  expect(doc.name).toBeUndefined();
  expect(firstDifference(doc.root, unwrap(every))).toBeUndefined();
  expect(Buffer.from(ok(encode(doc))).equals(Buffer.from(theirs))).toBe(true);
  expect(check(theirs, options).ok).toBe(true);
});

it("decodes a nameless root that is not a compound", () => {
  const doc = ok(decode(new Uint8Array([8, 0, 2, 0x68, 0x69]), options));
  expect(doc.root).toBe("hi");
  expect(doc.name).toBeUndefined();
});

it("encodes without a name when the name is undefined", () => {
  expect([...ok(encode({ name: undefined, root: byte(5), codec: byte, endian: "big" }))]).toEqual([
    1, 5,
  ]);
  expect([...ok(encode({ name: "", root: byte(5), codec: byte, endian: "big" }))]).toEqual([
    1, 0, 0, 5,
  ]);
});

it("shifts error offsets by the missing name length", () => {
  const bytes = new Uint8Array([10, 3, 0, 1, 0x61, 0, 0]);
  const expected = { kind: "UnexpectedEnd", offset: 5, path: ["a"] };
  expect(errorOf(bytes)).toEqual(expected);
  expect(checkErrorOf(bytes)).toEqual(expected);
});

it("decodes a nameless varint compound", () => {
  const doc = ok(decode(new Uint8Array([10, 0]), { endian: "little-varint", nameless: true }));
  expect(doc.root).toEqual({});
});

it("still rejects leftover bytes in decode", () => {
  expect(errorOf(new Uint8Array([1, 5, 9]))).toEqual({
    kind: "TrailingBytes",
    offset: 2,
    path: [],
  });
});
