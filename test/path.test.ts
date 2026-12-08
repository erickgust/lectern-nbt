import { fc, test } from "@fast-check/vitest";
import { Float32, Int16, Int8 } from "nbtify";
import { expect } from "vitest";
import {
  check,
  decode,
  encode,
  strict,
  type Codec,
  type Endian,
  type NbtDocument,
} from "../src/index.js";
import { decoded, nbtify, ok, rootOf } from "./nbt.js";

const sample = await nbtify({
  Name: "Steve ✓",
  Pos: [1.5, 64, -2],
  Inventory: [
    { id: "minecraft:torch", Count: new Int8(64), tag: { Damage: new Int16(3) } },
    { id: "minecraft:stone", Count: new Int8(1), Slot: new Int8(2) },
  ],
  Rotation: [new Float32(90), new Float32(0)],
  UUID: new Int32Array([1, 2, 3, 4]),
  Seen: new BigInt64Array([5n]),
  Nested: [[new Int8(1)], [], [new Int8(2), new Int8(3)]],
  Mixed: [[new Int8(1)], ["a"]],
});

const inferred = decoded(sample).codec;
const codecs = [undefined, inferred, ...(inferred.tag === 10 ? [strict(inferred)] : [])];

const mutation = fc.record({
  codec: fc.constantFrom(...codecs),
  writes: fc.array(fc.tuple(fc.nat({ max: sample.length - 1 }), fc.nat({ max: 255 })), {
    maxLength: 4,
  }),
  end: fc.nat({ max: sample.length }),
});

test.prop([mutation])("decode errors match the path walker", ({ codec, writes, end }) => {
  const bytes = sample.slice(0, end);
  for (const [at, value] of writes) bytes[at] = value;
  const result = codec === undefined ? decode(bytes) : decode(bytes, codec);
  const checked = codec === undefined ? check(bytes) : check(bytes, codec);
  expect(result.ok ? undefined : result.error).toEqual(checked.ok ? undefined : checked.error);
});

const sampleDoc = decoded(sample);

const variant = fc.record({
  tree: fc.option(rootOf(fc.string()), { nil: undefined }),
  endian: fc.constantFrom<Endian>("big", "little", "little-varint"),
  nameless: fc.boolean(),
  codec: fc.constantFrom("none", "inferred", "strict"),
  writes: fc.array(fc.tuple(fc.nat(), fc.nat({ max: 255 })), { maxLength: 4 }),
  cut: fc.option(fc.nat(), { nil: undefined }),
});

const codecFor = (doc: NbtDocument, kind: string): Codec | undefined => {
  if (kind === "none") return undefined;
  return kind === "strict" && doc.codec.tag === 10 ? strict(doc.codec) : doc.codec;
};

test.prop([variant])(
  "check agrees with decode across endians, nameless roots and random trees",
  async ({ tree, endian, nameless, codec, writes, cut }) => {
    const doc = tree === undefined ? sampleDoc : decoded(await nbtify(tree));
    const name = nameless ? undefined : doc.name;
    const clean = ok(encode({ ...doc, name, endian }));
    const bytes = clean.slice(0, cut === undefined ? clean.length : cut % (clean.length + 1));
    for (const [at, value] of writes) bytes[at % Math.max(bytes.length, 1)] = value;
    const expected = codecFor(doc, codec);
    const options = { endian, nameless };
    const result =
      expected === undefined ? decode(bytes, options) : decode(bytes, expected, options);
    const checked =
      expected === undefined ? check(bytes, options) : check(bytes, expected, options);
    expect(result.ok ? undefined : result.error).toEqual(checked.ok ? undefined : checked.error);
  },
);
