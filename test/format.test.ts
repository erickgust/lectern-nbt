import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import {
  byte,
  compound,
  detect,
  encode,
  int,
  read,
  string,
  write,
  type Compression,
  type Endian,
  type ReadOptions,
} from "../src/index.js";
import { firstDifference, ok } from "./nbt.js";

const Item = compound({ id: string, Count: byte });
const item = { id: "minecraft:stone", Count: byte(1) };

type Body = Endian | "header";

const encoded = (endian: Endian, name: string | undefined): Uint8Array =>
  ok(encode({ name, root: item, codec: Item, endian }));

function withHeader(version: number, body: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(body.length + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, version, true);
  view.setUint32(4, body.length, true);
  bytes.set(body, 8);
  return bytes;
}

function bodyOf(body: Body, nameless: boolean): Uint8Array {
  const name = nameless ? undefined : "";
  return body === "header" ? withHeader(9, encoded("little", name)) : encoded(body, name);
}

const packers: Readonly<Record<Compression, (bytes: Uint8Array) => Uint8Array>> = {
  gzip: (bytes) => new Uint8Array(gzipSync(bytes)),
  zlib: (bytes) => new Uint8Array(deflateSync(bytes)),
  "deflate-raw": (bytes) => new Uint8Array(deflateRawSync(bytes)),
  none: (bytes) => bytes,
};

const fileOf = (body: Body, compression: Compression, nameless = false): Uint8Array =>
  packers[compression](bodyOf(body, nameless));

const bodies: readonly Body[] = ["big", "little", "little-varint", "header"];
const detected: readonly Compression[] = ["gzip", "zlib", "none"];

const formatOf = (body: Body): { endian: Endian; storageVersion?: number } =>
  body === "header" ? { endian: "little", storageVersion: 9 } : { endian: body };

const every = <A, B>(as: readonly A[], bs: readonly B[]): [A, B][] =>
  as.flatMap((a) => bs.map((b): [A, B] => [a, b]));

it.each(every(bodies, detected))(
  "detects a %s body with %s compression",
  async (body, compression) => {
    const file = ok(await read(fileOf(body, compression)));
    expect(file).toMatchObject({ compression, ...formatOf(body) });
    expect(file.storageVersion).toBe(formatOf(body).storageVersion);
    expect(firstDifference(file.root, item)).toBeUndefined();
  },
);

it.each(bodies)(
  "detects a %s body inside raw deflate when the compression is given",
  async (body) => {
    const file = ok(await read(fileOf(body, "deflate-raw"), { compression: "deflate-raw" }));
    expect(file).toMatchObject({ compression: "deflate-raw", ...formatOf(body) });
    expect(file.storageVersion).toBe(formatOf(body).storageVersion);
  },
);

it.each(bodies)("detect reports a %s body without compression", (body) => {
  expect(detect(fileOf(body, "none"))).toEqual({
    ok: true,
    value: { compression: "none", ...formatOf(body) },
  });
});

it.each(every(bodies, ["gzip", "zlib"] as const))(
  "detect reports only the compression of a %s body in %s",
  (body, compression) => {
    expect(detect(fileOf(body, compression))).toStrictEqual({ ok: true, value: { compression } });
  },
);

it.each<[Compression, ReadOptions]>([
  ["gzip", { compression: "gzip" }],
  ["gzip", { endian: "little" }],
  ["gzip", { compression: "gzip", endian: "little" }],
  ["none", { compression: "none" }],
  ["none", { endian: "little" }],
  ["none", { compression: "none", endian: "little" }],
])("finds the header in %s with options %o", async (compression, options) => {
  const file = ok(await read(fileOf("header", compression), options));
  expect(file).toMatchObject({ endian: "little", storageVersion: 9, compression });
});

it.each(every<Endian, Compression>(["big", "little-varint"], ["gzip", "none"]))(
  "doesn't look for a header when %s is forced on %s",
  async (endian, compression) => {
    expect((await read(fileOf("header", compression), { endian })).ok).toBe(false);
  },
);

it.each(every<Body, Compression>(["big", "little", "little-varint"], ["gzip", "none"]))(
  "reads a %s body in %s as the endian it is told",
  async (body, compression) => {
    const endian = formatOf(body).endian;
    const file = ok(await read(fileOf(body, compression), { endian, compression }));
    expect(file).toMatchObject({ endian, compression });
  },
);

it.each(every<Endian, Compression>(["big", "little", "little-varint"], ["gzip", "none"]))(
  "reads a nameless %s body in %s when told its endian",
  async (endian, compression) => {
    const file = ok(await read(fileOf(endian, compression, true), { nameless: true, endian }));
    expect(file).toMatchObject({ name: undefined, endian, compression });
    expect(file.storageVersion).toBeUndefined();
  },
);

it.each(detected)("reads a nameless %s body as big-endian by default", async (compression) => {
  const file = ok(await read(fileOf("big", compression, true), { nameless: true }));
  expect(file).toMatchObject({ endian: "big", compression });
});

it("doesn't look for a header in a nameless file", async () => {
  const bytes = fileOf("header", "none", true);
  expect((await read(bytes, { nameless: true, endian: "little" })).ok).toBe(false);
});

it.each(every(["big", "little", "little-varint"] as const, [...detected, "deflate-raw"] as const))(
  "round-trips a %s file in %s",
  async (endian, compression) => {
    const bytes = ok(await write({ name: "", root: item, codec: Item, endian, compression }));
    const file = ok(await read(bytes, { compression }));
    expect(file).toMatchObject({ endian, compression });
    expect(file.storageVersion).toBeUndefined();
  },
);

it.each(every(["big", "little-varint"] as const, [...detected, "deflate-raw"] as const))(
  "writes no Bedrock header on a %s file in %s",
  async (endian, compression) => {
    const file = { name: "", root: item, codec: Item, endian, compression } as const;
    const bytes = ok(await write({ ...file, storageVersion: int(9) }));
    expect(bytes).toEqual(ok(await write(file)));
    const again = ok(await read(bytes, { compression, endian }));
    expect(again.storageVersion).toBeUndefined();
    expect(firstDifference(again.root, item)).toBeUndefined();
  },
);

it.each([...detected, "deflate-raw"] as const)(
  "round-trips a Bedrock header in %s",
  async (compression) => {
    const file = { name: "", root: item, codec: Item, endian: "little", compression } as const;
    const bytes = ok(await write({ ...file, storageVersion: int(9) }));
    expect(ok(await read(bytes, { compression }))).toMatchObject({ ...file, storageVersion: 9 });
  },
);
