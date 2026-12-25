import { fc, test } from "@fast-check/vitest";
import { write as nbtifyWrite } from "nbtify";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { createGzip, deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  byte,
  compound,
  compress,
  decompress,
  float,
  read,
  string,
  write,
  type Compression,
  type Endian,
  type Int,
  type NbtFile,
  type ReadOptions,
} from "../src/index.js";
import { firstDifference, fixture, ok } from "./nbt.js";

const entities = fixture("entities");

const Item = compound({ id: string, Count: byte });
const item = { id: "minecraft:stone", Count: byte(1) };

const writeNameless = async (endian: Endian, compression: Compression): Promise<Uint8Array> =>
  ok(await write({ name: undefined, root: item, codec: Item, endian, compression }));

it.each<Compression>(["gzip", "zlib", "deflate-raw", "none"])(
  "round-trips %s through compress and decompress",
  async (compression) => {
    const packed = ok(await compress(entities, compression));
    const unpacked = ok(await decompress(packed, compression));
    expect(Buffer.from(unpacked).equals(Buffer.from(entities))).toBe(true);
  },
);

it.each<Compression>(["gzip", "zlib", "deflate-raw"])(
  "round-trips %s where streams aren't async iterable",
  async (compression) => {
    const iterate = vi
      .spyOn(ReadableStream.prototype, Symbol.asyncIterator)
      .mockImplementation(() => {
        throw new TypeError("not async iterable");
      });
    onTestFinished(() => {
      iterate.mockRestore();
    });
    const packed = ok(await compress(entities, compression));
    const unpacked = ok(await decompress(packed, compression));
    expect(Buffer.from(unpacked).equals(Buffer.from(entities))).toBe(true);
  },
);

it.each([
  ["gzip", gzipSync(entities)],
  ["zlib", deflateSync(entities)],
  ["none", entities],
] as const)("reads a %s file and writes it back the same way", async (compression, bytes) => {
  const file = ok(await read(new Uint8Array(bytes)));
  expect(file).toMatchObject({ compression, endian: "big" });
  const again = ok(await read(ok(await write(file))));
  expect(again.compression).toBe(compression);
  expect(firstDifference(again.root, file.root)).toBeUndefined();
});

it("reads a little-endian file and keeps its byte order", async () => {
  const bytes = await nbtifyWrite(
    { Name: "x" },
    { endian: "little", compression: null, rootName: "" },
  );
  const file = ok(await read(bytes, compound({ Name: string })));
  expect(file).toMatchObject({ endian: "little", compression: "none", root: { Name: "x" } });
  expect(ok(await write(file))).toEqual(bytes);
});

it("reads and writes raw deflate when asked", async () => {
  const bytes = new Uint8Array(deflateRawSync(entities));
  const file = ok(await read(bytes, { compression: "deflate-raw" }));
  expect(file).toMatchObject({ compression: "deflate-raw", endian: "big" });
  const again = ok(await read(ok(await write(file)), { compression: "deflate-raw" }));
  expect(again.compression).toBe("deflate-raw");
  expect(firstDifference(again.root, file.root)).toBeUndefined();
});

it("does not detect raw deflate", async () => {
  expect(await read(new Uint8Array(deflateRawSync(entities)))).toEqual({
    ok: false,
    error: { kind: "UnknownFormat", path: [] },
  });
});

it("reports corrupt raw deflate", async () => {
  expect(await decompress(new Uint8Array([0xff]), "deflate-raw")).toEqual({
    ok: false,
    error: { kind: "CompressionFailed", path: [] },
  });
});

it("reports decode errors with paths", async () => {
  const bytes = new Uint8Array(gzipSync(new Uint8Array([10, 0, 0, 1, 0, 1, 0x61, 5, 0])));
  expect(await read(bytes, compound({ a: float }))).toEqual({
    ok: false,
    error: { kind: "TagMismatch", expected: "float", found: "byte", offset: 3, path: ["a"] },
  });
});

it("reports encode errors from write", async () => {
  const codec = compound({ a: byte });
  const file = ok(await read(new Uint8Array([10, 0, 0, 1, 0, 1, 0x61, 5, 0]), codec));
  const broken: NbtFile = { ...file, codec: compound({ a: string }) };
  const result = await write(broken);
  expect(result).toEqual({
    ok: false,
    error: { kind: "TagMismatch", expected: "string", found: "double", path: ["a"] },
  });
});

it.each([
  ["corrupt gzip", new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3]), "CompressionFailed"],
  ["unknown bytes", new Uint8Array([0xff, 0, 0]), "UnknownFormat"],
])("reports %s", async (_name, bytes, kind) => {
  expect(await read(bytes)).toEqual({ ok: false, error: { kind, path: [] } });
});

it("reads an ArrayBuffer", async () => {
  const arrayBuffer = new Uint8Array(gzipSync(entities)).buffer;
  const file = ok(await read(arrayBuffer));
  expect(file.compression).toBe("gzip");
  expect(firstDifference(file.root, ok(await read(entities)).root)).toBeUndefined();
});

it("reads a Blob typed by a codec", async () => {
  const bytes = ok(
    await write({ name: "", root: item, codec: Item, endian: "big", compression: "gzip" }),
  );
  const file = ok(await read(new Blob([bytes.slice()]), Item));
  expect(file.root.id).toBe("minecraft:stone");
});

it("reports a Blob that can't be read", async () => {
  const broken = Object.assign(new Blob([]), {
    arrayBuffer: () => Promise.reject(new Error("gone")),
  });
  expect(await read(broken)).toEqual({ ok: false, error: { kind: "BlobUnreadable", path: [] } });
});

const tooLarge = { ok: false, error: { kind: "TooLarge", path: [] } };

const zeros = new Uint8Array(1 << 20);
const gzippedZeros = async (mebibytes: number): Promise<Uint8Array> =>
  new Uint8Array(
    await buffer(Readable.from(Array.from({ length: mebibytes }, () => zeros)).pipe(createGzip())),
  );

it.each([
  ["gzip", gzipSync(new Uint8Array(4096))],
  ["zlib", deflateSync(new Uint8Array(4096))],
  ["deflate-raw", deflateRawSync(new Uint8Array(4096))],
] as const)("limits %s output to maxSize", async (compression, bytes) => {
  const packed = new Uint8Array(bytes);
  expect(await decompress(packed, compression, { maxSize: 4095 })).toEqual(tooLarge);
  expect(ok(await decompress(packed, compression, { maxSize: 4096 }))).toHaveLength(4096);
});

it("rejects more than 256 MiB of output by default", { timeout: 30_000 }, async () => {
  expect(await decompress(await gzippedZeros(257), "gzip")).toEqual(tooLarge);
});

it("passes maxSize through read", async () => {
  expect(await read(new Uint8Array(gzipSync(entities)), { maxSize: 1000 })).toEqual(tooLarge);
});

const unbranded = (_value: number): _value is Int => true;

function uncheckedInt(value: number): Int {
  if (!unbranded(value)) throw new Error("unreachable");
  return value;
}

it("rejects a storageVersion outside the int range on a little-endian file", async () => {
  const file = ok(await read(new Uint8Array([10, 0, 0, 0])));
  const little = { ...file, endian: "little" as const };
  expect(await write({ ...little, storageVersion: uncheckedInt(2 ** 31) })).toEqual({
    ok: false,
    error: { kind: "OutOfRange", expected: "int", value: 2 ** 31, path: [] },
  });
});

it.each<Endian>(["big", "little-varint"])(
  "ignores a storageVersion outside the int range on a %s file",
  async (endian) => {
    const file = { ...ok(await read(new Uint8Array([10, 0, 0, 0]))), endian };
    const written = ok(await write({ ...file, storageVersion: uncheckedInt(2 ** 31) }));
    expect(written).toEqual(ok(await write(file)));
  },
);

const compressions: readonly Compression[] = ["gzip", "zlib", "none"];
const endians: readonly Endian[] = ["big", "little", "little-varint"];

it.each(
  compressions.flatMap((compression) =>
    endians.map((endian): [Compression, Endian] => [compression, endian]),
  ),
)("round-trips a nameless %s %s file", async (compression, endian) => {
  const bytes = await writeNameless(endian, compression);
  const file = ok(await read(bytes, { nameless: true, endian }));
  expect(file).toMatchObject({ name: undefined, endian, compression });
  expect(file.name).toBeUndefined();
  expect(firstDifference(file.root, item)).toBeUndefined();
  const again = ok(await read(ok(await write(file)), { nameless: true, endian }));
  expect(firstDifference(again.root, item)).toBeUndefined();
});

it("reads a nameless file with a codec", async () => {
  const file = ok(await read(await writeNameless("big", "gzip"), Item, { nameless: true }));
  expect(file.root.Count).toBe(1);
});

it("reads a nameless file with an explicit compression", async () => {
  const bytes = await writeNameless("big", "gzip");
  const file = ok(await read(bytes, { nameless: true, compression: "gzip" }));
  expect(file.compression).toBe("gzip");
});

it("reads a nameless raw deflate file", async () => {
  const bytes = await writeNameless("big", "deflate-raw");
  const file = ok(await read(bytes, { nameless: true, compression: "deflate-raw" }));
  expect(file).toMatchObject({ name: undefined, compression: "deflate-raw" });
  expect(firstDifference(file.root, item)).toBeUndefined();
});

it.each<[string, ReadOptions]>([
  ["omitted", {}],
  ["false", { nameless: false }],
])("does not read nameless files when nameless is %s", async (_name, options) => {
  const bytes = await writeNameless("big", "gzip");
  expect((await read(bytes, options)).ok).toBe(false);
});

it("still reads named files when nameless is false", async () => {
  const bytes = ok(
    await write({ name: "", root: item, codec: Item, endian: "big", compression: "none" }),
  );
  const file = ok(await read(bytes, { nameless: false }));
  expect(file.name).toBe("");
});

it("reports a truncated nameless file as an error", async () => {
  const result = await read(new Uint8Array([10, 1]), { nameless: true });
  expect(result).toMatchObject({ ok: false, error: { kind: "UnexpectedEnd" } });
});

test.prop([fc.uint8Array({ maxLength: 64 })])("never rejects", async (bytes) => {
  expect(typeof (await read(bytes, { nameless: true })).ok).toBe("boolean");
  expect(typeof (await read(bytes)).ok).toBe("boolean");
  expect(typeof (await read(bytes.slice().buffer)).ok).toBe("boolean");
  expect(typeof (await read(new Blob([bytes.slice()]))).ok).toBe("boolean");
  expect(typeof (await read(new Uint8Array([0x1f, 0x8b, ...bytes]))).ok).toBe("boolean");
  expect(typeof (await decompress(bytes, "zlib")).ok).toBe("boolean");
  expect(typeof (await decompress(bytes, "deflate-raw")).ok).toBe("boolean");
});
