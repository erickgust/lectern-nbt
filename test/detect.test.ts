import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import { byteArray, compound, detect, encode, int, list, read, type Endian } from "../src/index.js";
import { firstDifference, named, nbtify, ok } from "./nbt.js";

it.each([
  ["a big-endian named root", [10, 0, 4, ...new TextEncoder().encode("Data"), 0], "none", "big"],
  [
    "a little-endian named root",
    [10, 4, 0, ...new TextEncoder().encode("Data"), 0],
    "none",
    "little",
  ],
  ["a tie on an empty name", [10, 0, 0, 0], "none", "big"],
  [
    "a little-endian first key",
    [10, 0, 0, ...named(1, "", 0).slice(0, 1), 5, 0, 0x61, 0x62, 0x63, 0x64, 0x65, 1, 0],
    "none",
    "little",
  ],
])("recognises %s", (_name, bytes, compression, endian) => {
  expect(detect(new Uint8Array(bytes))).toEqual({ ok: true, value: { compression, endian } });
});

it.each([
  ["empty input", []],
  ["an End root", [0, 0, 0]],
  ["a name longer than the input", [10, 0, 9, 0x61]],
  ["a header whose length doesn't match the input", [10, 0, 0, 0, 5, 0, 0, 0, 10, 0, 0]],
])("rejects %s", (_name, bytes) => {
  expect(detect(new Uint8Array(bytes))).toEqual({
    ok: false,
    error: { kind: "UnknownFormat", path: [] },
  });
});

it("recognises little-endian files written by NBTify", async () => {
  const bytes = await nbtify({ format_version: 1 }, "little");
  expect(detect(bytes)).toEqual({ ok: true, value: { compression: "none", endian: "little" } });
});

it.each(
  [1, 14, 100, 255].flatMap((length) =>
    (["big", "little"] as const).map((endian): [Endian, number] => [endian, length]),
  ),
)("recognises a %s file whose first key is %i bytes long", (endian, length) => {
  const key = "k".repeat(length);
  const codec = compound({ [key]: byteArray });
  const bytes = ok(encode({ name: "", root: { [key]: new Int8Array(70_000) }, codec, endian }));
  expect(detect(bytes)).toEqual({ ok: true, value: { compression: "none", endian } });
});

it("reads a little-endian structure of 16 by 16 by 16 blocks", async () => {
  const codec = compound({
    format_version: int,
    size: list(int),
    structure: compound({ block_indices: list(list(int)) }),
  });
  const layer = Array.from({ length: 4096 }, () => int(0));
  const root = {
    format_version: int(1),
    size: [int(16), int(16), int(16)],
    structure: { block_indices: [layer, layer] },
  };
  const file = ok(await read(ok(encode({ name: "", root, codec, endian: "little" }))));
  expect(file.endian).toBe("little");
  expect(firstDifference(file.root, root)).toBeUndefined();
});

test.prop([fc.uint8Array({ maxLength: 32 })])("never throws", (bytes) => {
  expect(typeof detect(bytes).ok).toBe("boolean");
});
