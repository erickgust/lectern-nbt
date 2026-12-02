import { fc, test } from "@fast-check/vitest";
import { Float32, Int16, Int8, write as nbtifyWrite } from "nbtify";
import { expect, it } from "vitest";
import { decode, decodeFirst, strict, type NbtDocument } from "../src/index.js";
import { decoded, firstDifference, fixture, nbtify, ok } from "./nbt.js";

const single = fixture("entities");
const doubled = new Uint8Array([...single, ...single]);

it("decodes two roots back to back", () => {
  const expected = decoded(single).root;
  const roots: NbtDocument[] = [];
  for (let at = 0; at < doubled.length;) {
    const next = ok(decodeFirst(doubled.subarray(at)));
    roots.push(next.doc);
    at += next.length;
  }
  expect(roots).toHaveLength(2);
  for (const doc of roots) expect(firstDifference(doc.root, expected)).toBeUndefined();
  expect(ok(decodeFirst(doubled)).length).toBe(single.length);
});

it("stops after the root and leaves the rest alone", () => {
  const bytes = new Uint8Array([1, 0, 0, 5, 9]);
  const first = ok(decodeFirst(bytes));
  expect(first.length).toBe(4);
  expect(first.doc.root).toBe(5);
  expect(decode(bytes)).toMatchObject({ ok: false, error: { kind: "TrailingBytes", offset: 4 } });
});

it("takes a codec", () => {
  const { codec } = decoded(single);
  expect(ok(decodeFirst(doubled, codec)).length).toBe(single.length);
});

it("decodes a nameless root followed by other fields", async () => {
  const packet = await nbtifyWrite(
    { a: new Int8(1) },
    { rootName: null, endian: "big", compression: null },
  );
  const bytes = new Uint8Array([...packet, 0xde, 0xad]);
  const first = ok(decodeFirst(bytes, { nameless: true }));
  expect(first.length).toBe(packet.length);
  expect(first.doc.name).toBeUndefined();
});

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
  extra: fc.array(fc.nat({ max: 255 }), { maxLength: 3 }),
});

const outcome = (bytes: Uint8Array, codec: (typeof codecs)[number]): unknown => {
  const strictResult = codec === undefined ? decode(bytes) : decode(bytes, codec);
  const firstResult = codec === undefined ? decodeFirst(bytes) : decodeFirst(bytes, codec);
  if (strictResult.ok) {
    return firstResult.ok && firstResult.value.length === bytes.length ? "same" : firstResult;
  }
  if (strictResult.error.kind === "TrailingBytes") {
    return firstResult.ok && firstResult.value.length === strictResult.error.offset
      ? "same"
      : firstResult;
  }
  return !firstResult.ok && JSON.stringify(firstResult.error) === JSON.stringify(strictResult.error)
    ? "same"
    : firstResult;
};

test.prop([mutation])("decodeFirst errors agree with decode", ({ codec, writes, end, extra }) => {
  const bytes = new Uint8Array([...sample.slice(0, end), ...extra]);
  for (const [at, value] of writes) bytes[at] = value;
  expect(outcome(bytes, codec)).toBe("same");
});
