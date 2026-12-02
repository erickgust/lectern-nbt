import { readFileSync } from "node:fs";
import { fc, test } from "@fast-check/vitest";
import { Float32, Int16, Int32, Int8, read as nbtifyRead } from "nbtify";
import { expect, it } from "vitest";
import {
  check,
  compound,
  decode,
  detect,
  encode,
  int,
  list,
  long,
  read,
  string,
  strict,
  write,
} from "../src/index.js";
import { decoded, firstDifference, nbtify, ok, unwrap } from "./nbt.js";

const biome = new Uint8Array(
  readFileSync(new URL("fixtures/biome_definitions.le.nbt", import.meta.url)),
);

const varint = { endian: "little-varint" } as const;

const errorOf = (bytes: readonly number[]): unknown => {
  const result = decode(new Uint8Array(bytes), varint);
  return result.ok ? undefined : result.error;
};

const every = {
  byte: new Int8(-128),
  short: new Int16(-300),
  ints: [new Int32(-(2 ** 31)), new Int32(2 ** 31 - 1), new Int32(300), new Int32(0)],
  longs: [-(2n ** 63n), 2n ** 63n - 1n, 0n, -1n, 2n ** 35n],
  float: new Float32(1.5),
  double: -2.25,
  bytes: new Int8Array([1, -2, 3]),
  string: "hi ✓ 😀",
  strings: ["a".repeat(200), "é".repeat(100), ""],
  empty: [],
  nested: [[new Int8(1)], []],
  intArray: new Int32Array([1, -2]),
  longArray: new BigInt64Array([5n, -(2n ** 63n)]),
  compound: { a: new Int32(-1), b: {} },
};

it("reads biome_definitions.le.nbt like NBTify", async () => {
  const file = ok(await read(biome));
  expect(file).toMatchObject({ endian: "little-varint", compression: "none" });
  const theirs = await nbtifyRead(biome, varint);
  expect(firstDifference(file.root, unwrap(theirs.data))).toBeUndefined();
  expect(check(biome, varint).ok).toBe(true);
});

it("writes biome_definitions.le.nbt back byte for byte", async () => {
  const written = ok(await write(ok(await read(biome))));
  expect(Buffer.from(written).equals(Buffer.from(biome))).toBe(true);
});

it("decodes and encodes every tag type like NBTify", async () => {
  const theirs = await nbtify(every, "little-varint");
  const doc = decoded(theirs, "little-varint");
  expect(firstDifference(doc.root, unwrap(every))).toBeUndefined();
  expect(Buffer.from(ok(encode(doc))).equals(Buffer.from(theirs))).toBe(true);
});

it("round-trips random ints and longs with NBTify's bytes", async () => {
  const samples = fc.sample(
    fc.tuple(fc.integer(), fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n })),
    200,
  );
  const all = await Promise.all(
    samples.map(
      async ([i, l]) => [i, l, await nbtify({ i: new Int32(i), l }, "little-varint")] as const,
    ),
  );
  for (const [i, l, theirs] of all) {
    const doc = decoded(theirs, "little-varint");
    expect(doc.root).toEqual({ i, l });
    expect(Buffer.from(ok(encode(doc))).equals(Buffer.from(theirs))).toBe(true);
  }
});

it("writes strings longer than 65,535 bytes", () => {
  const text = "é".repeat(40_000);
  const doc = {
    name: "",
    root: { s: text },
    codec: compound({ s: string }),
    endian: "little-varint",
  } as const;
  const bytes = ok(encode(doc));
  expect([...bytes.subarray(4, 9)]).toEqual([0x73, 0x80, 0xf1, 0x04, 0xc3]);
  expect(decoded(bytes, "little-varint").root).toEqual({ s: text });
  expect(encode({ ...doc, endian: "little" })).toMatchObject({
    ok: false,
    error: { kind: "StringTooLong" },
  });
});

it("detects varint data and an empty varint compound", () => {
  expect(detect(biome)).toEqual({
    ok: true,
    value: { compression: "none", endian: "little-varint" },
  });
  expect(detect(new Uint8Array([10, 0, 0]))).toEqual({
    ok: true,
    value: { compression: "none", endian: "little-varint" },
  });
  expect(decoded(new Uint8Array([10, 0, 0]), "little-varint").root).toEqual({});
});

it("detects a varint list root", () => {
  const hello = [9, 5, 0x68, 0x65, 0x6c, 0x6c, 0x6f];
  const format = { ok: true, value: { compression: "none", endian: "little-varint" } };
  expect(detect(new Uint8Array([...hello, 1, 4, 1, 2]))).toEqual(format);
  expect(detect(new Uint8Array([...hello, 0, 0]))).toEqual(format);
  expect(detect(new Uint8Array([...hello, 1, 3, 1, 2]))).toMatchObject({ ok: false });
  expect(detect(new Uint8Array([...hello, 0, 2]))).toMatchObject({ ok: false });
});

it("doesn't read a Bedrock level.dat header in varint mode", async () => {
  const body = [10, 0, 0];
  const bytes = new Uint8Array([10, 0, 0, 0, body.length, 0, 0, 0, ...body]);
  expect(await read(bytes, { compression: "none", endian: "little-varint" })).toMatchObject({
    ok: false,
    error: { kind: "TrailingBytes", offset: 3 },
  });
});

it("accepts padded varints", () => {
  expect(
    decoded(new Uint8Array([10, 0, 3, 1, 0x61, 0x82, 0x80, 0x00, 0]), "little-varint").root,
  ).toEqual({
    a: 1,
  });
});

it.each([
  ["a 6-byte int", [10, 0, 3, 1, 0x61, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00, 0], 5],
  ["an int whose 5th byte overflows", [10, 0, 3, 1, 0x61, 0xff, 0xff, 0xff, 0xff, 0x1f, 0], 5],
  ["an 11-byte long", [10, 0, 4, 1, 0x61, ...Array.from({ length: 10 }, () => 0x80), 0x00, 0], 5],
  [
    "a long whose 10th byte overflows",
    [10, 0, 4, 1, 0x61, ...Array.from({ length: 9 }, () => 0xff), 0x02, 0],
    5,
  ],
  ["a 6-byte key length", [10, 0, 1, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00], 3],
])("rejects %s as InvalidVarint", (_, bytes, offset) => {
  expect(errorOf(bytes)).toMatchObject({ kind: "InvalidVarint", offset });
});

it.each([
  ["a truncated int", [10, 0, 3, 1, 0x61, 0x80], "UnexpectedEnd", 5],
  ["a truncated long", [10, 0, 4, 1, 0x61, 0x80, 0x80], "UnexpectedEnd", 5],
  ["a negative list length", [10, 0, 9, 1, 0x61, 1, 0x01, 0], "NegativeLength", 5],
  ["a negative array length", [10, 0, 7, 1, 0x61, 0x01, 0], "NegativeLength", 5],
  ["an array longer than the input", [10, 0, 11, 1, 0x61, 0x02, 1, 0], "UnexpectedEnd", 5],
  ["a string longer than the input", [10, 0, 8, 1, 0x61, 0x05, 0x61, 0], "UnexpectedEnd", 5],
] as const)("rejects %s", (_, bytes, kind, offset) => {
  expect(errorOf(bytes)).toMatchObject({ kind, offset });
});

it("reports the path of a bad varint inside an int list", () => {
  expect(errorOf([10, 0, 9, 1, 0x61, 3, 4, 0x02, 0xff, 0xff, 0xff, 0xff, 0xff, 0])).toEqual({
    kind: "InvalidVarint",
    offset: 8,
    path: ["a", 1],
  });
});

const sample = await nbtify(
  {
    Name: "Steve ✓",
    Pos: [1.5, 64, -2],
    Ints: [new Int32(1), new Int32(-300), new Int32(2 ** 30)],
    Longs: [1n, -(2n ** 40n)],
    Inventory: [
      { id: "minecraft:torch", Count: new Int8(64), tag: { Damage: new Int16(3) } },
      { id: "minecraft:stone", Count: new Int32(1), Slot: 2n ** 33n },
    ],
    UUID: new Int32Array([1, 2, 3, 4]),
    Seen: new BigInt64Array([5n]),
    Bytes: new Int8Array([1, 2]),
  },
  "little-varint",
);

const inferred = decoded(sample, "little-varint").codec;
const codecs = [undefined, inferred, ...(inferred.tag === 10 ? [strict(inferred)] : [])];

test.prop([
  fc.record({
    codec: fc.constantFrom(...codecs),
    writes: fc.array(fc.tuple(fc.nat({ max: sample.length - 1 }), fc.nat({ max: 255 })), {
      maxLength: 4,
    }),
    end: fc.nat({ max: sample.length }),
  }),
])("varint decode errors match the path walker", ({ codec, writes, end }) => {
  const bytes = sample.slice(0, end);
  for (const [at, value] of writes) bytes[at] = value;
  const result = codec === undefined ? decode(bytes, varint) : decode(bytes, codec, varint);
  const checked = codec === undefined ? check(bytes, varint) : check(bytes, codec, varint);
  expect(result.ok ? undefined : result.error).toEqual(checked.ok ? undefined : checked.error);
});

it("decodes varint with a codec", () => {
  const codec = compound({ Ints: list(int), Longs: list(long) });
  const result = decode(sample, codec, varint);
  expect(result).toMatchObject({
    ok: true,
    value: { root: { Ints: [1, -300, 2 ** 30], Longs: [1n, -(2n ** 40n)] } },
  });
});
