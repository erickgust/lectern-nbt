import { expect, it } from "vitest";
import { byte, compound, read, string, write } from "../src/index.js";
import { cli, fixtureBytes } from "./cli.js";
import type { Outcome } from "./cli.js";
import { firstDifference, ok } from "./nbt.js";

const headered = (version: number, body: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(body.length + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, version, true);
  view.setUint32(4, body.length, true);
  bytes.set(body, 8);
  return bytes;
};

async function converted(
  args: readonly string[],
  files: Record<string, Uint8Array> = {},
): Promise<{ readonly outcome: Outcome; readonly bytes: Uint8Array }> {
  const written: Record<string, Uint8Array> = {};
  const outcome = await cli(args, files, written);
  return { outcome, bytes: written[args[2] ?? ""] ?? new Uint8Array() };
}

const encoder = new TextEncoder();

const namelessGzip = async (): Promise<Uint8Array> =>
  ok(
    await write({
      name: undefined,
      root: { id: "a", Count: byte(1) },
      codec: compound({ id: string, Count: byte }),
      endian: "big",
      compression: "gzip",
    }),
  );

it("decompresses a file", async () => {
  const { outcome, bytes } = await converted([
    "convert",
    "bigtest.nbt.gz",
    "out.nbt",
    "--to-compression",
    "none",
  ]);
  expect(outcome).toEqual({ code: 0, out: "out.nbt: written (big, none)\n", err: "" });
  const back = ok(await read(bytes));
  const original = ok(await read(fixtureBytes("bigtest.nbt.gz")));
  expect(back.compression).toBe("none");
  expect(back.endian).toBe("big");
  expect(back.name).toBe("Level");
  expect(firstDifference(back.root, original.root)).toBeUndefined();
});

it("converts a Java file to little-endian", async () => {
  const { outcome, bytes } = await converted([
    "convert",
    "bigtest.nbt.gz",
    "out.nbt",
    "--to-endian",
    "little",
  ]);
  expect(outcome.out).toBe("out.nbt: written (little, gzip)\n");
  const back = ok(await read(bytes));
  const original = ok(await read(fixtureBytes("bigtest.nbt.gz")));
  expect(back.endian).toBe("little");
  expect(firstDifference(back.root, original.root)).toBeUndefined();
});

it("converts SNBT to NBT", async () => {
  const { outcome, bytes } = await converted(["convert", "in.snbt", "out.nbt"], {
    "in.snbt": encoder.encode('{a:1b,s:"x"}'),
  });
  expect(outcome.out).toBe("out.nbt: written (big, none)\n");
  const back = ok(await read(bytes));
  expect(back.name).toBe("");
  expect(back.root).toEqual({ a: 1, s: "x" });
});

it("converts NBT to indented SNBT", async () => {
  const { outcome, bytes } = await converted([
    "convert",
    "hello_world.nbt",
    "out.snbt",
    "--space",
    "2",
  ]);
  expect(outcome.out).toBe("out.snbt: written (snbt)\n");
  expect(new TextDecoder().decode(bytes)).toBe('{\n  name: "Bananrama"\n}\n');
});

it("writes a nameless root with --to-nameless", async () => {
  const { bytes } = await converted(["convert", "hello_world.nbt", "out.nbt", "--to-nameless"]);
  expect((await read(bytes)).ok).toBe(false);
  const back = ok(await read(bytes, { nameless: true }));
  expect(back.name).toBeUndefined();
});

it("keeps a nameless input nameless", async () => {
  const { bytes } = await converted(
    ["convert", "n.nbt", "out.nbt", "--nameless", "--to-compression", "none"],
    { "n.nbt": await namelessGzip() },
  );
  const back = ok(await read(bytes, { nameless: true }));
  expect(back.compression).toBe("none");
  expect(back.name).toBeUndefined();
});

it("keeps the Bedrock header for little-endian output", async () => {
  const { bytes } = await converted(["convert", "h.dat", "out.dat"], {
    "h.dat": headered(10, fixtureBytes("level.dat")),
  });
  const back = ok(await read(bytes));
  expect(back.storageVersion).toBe(10);
});

it("drops the Bedrock header for big-endian output", async () => {
  const { bytes } = await converted(["convert", "h.dat", "out.dat", "--to-endian", "big"], {
    "h.dat": headered(10, fixtureBytes("level.dat")),
  });
  const back = ok(await read(bytes));
  expect(back.endian).toBe("big");
  expect(back.storageVersion).toBeUndefined();
});

it("reports bad SNBT without writing", async () => {
  const { outcome, bytes } = await converted(["convert", "bad.snbt", "out.nbt"], {
    "bad.snbt": encoder.encode("{a:"),
  });
  expect(outcome.code).toBe(1);
  expect(outcome.err.startsWith("bad.snbt: InvalidSnbt")).toBe(true);
  expect(outcome.out).toBe("");
  expect(bytes).toHaveLength(0);
});

it("reports a value SNBT cannot write without writing", async () => {
  const { outcome, bytes } = await converted(["convert", "Player-nan-value.dat", "out.snbt"]);
  expect(outcome.code).toBe(1);
  expect(outcome.err).toMatch(/^Player-nan-value\.dat: OutOfRange/u);
  expect(bytes).toHaveLength(0);
});

it("reports a write failure", async () => {
  const { outcome } = await converted(["convert", "hello_world.nbt", "denied/out.nbt"]);
  expect(outcome).toEqual({
    code: 1,
    out: "",
    err: "denied/out.nbt: cannot write (denied)\n",
  });
});
