import { deflateRawSync, gunzipSync } from "node:zlib";
import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import {
  byte,
  compound,
  encode,
  int,
  list,
  optional,
  printCodec,
  read,
  string,
  write,
} from "../src/index.js";
import { exportName, USAGE } from "../src/cli/run.js";
import { cli, fixtureBytes } from "./cli.js";
import type { Outcome } from "./cli.js";
import { ok } from "./nbt.js";

const helloWorldModule = `import { compound, string } from "lectern-nbt";
import type { Infer } from "lectern-nbt";

export const HelloWorld = compound({
  name: string,
});
export type HelloWorld = Infer<typeof HelloWorld>;
`;

it("infers a codec module for hello_world.nbt", async () => {
  expect(await cli(["infer", "hello_world.nbt"])).toEqual({
    code: 0,
    out: helloWorldModule,
    err: "",
  });
});

it("infers a codec module for bigtest.nbt", async () => {
  const { code, out } = await cli(["infer", "bigtest.nbt"]);
  const { codec } = ok(await read(fixtureBytes("bigtest.nbt")));
  const lines = out.trimEnd().split("\n");
  expect(code).toBe(0);
  expect(lines[0]).toBe(
    'import { byte, byteArray, compound, double, float, int, list, long, short, string } from "lectern-nbt";',
  );
  expect(out).toContain(`export const Bigtest = ${printCodec(codec)};`);
  expect(lines.at(-1)).toBe("export type Bigtest = Infer<typeof Bigtest>;");
});

it("imports optional and list for a file that uses them", async () => {
  const mixed = ok(
    encode({
      name: "",
      root: { L: [{ a: int(1) }, { b: int(2) }] },
      codec: compound({ L: list(compound({ a: optional(int), b: optional(int) })) }),
      endian: "big",
    }),
  );
  const { code, out } = await cli(["infer", "mixed.nbt"], { "mixed.nbt": mixed });
  expect(code).toBe(0);
  expect(out.split("\n")[0]).toBe('import { compound, int, list, optional } from "lectern-nbt";');
  expect(out).toContain("export const Mixed = ");
});

it("omits the builder import for an empty-list root", async () => {
  const empty = ok(encode({ name: "", root: [], codec: { tag: 9, items: [] }, endian: "big" }));
  const { code, out } = await cli(["infer", "empty.nbt"], { "empty.nbt": empty });
  expect(code).toBe(0);
  expect(out).not.toContain("import {");
  expect(out.startsWith('import type { Infer } from "lectern-nbt";')).toBe(true);
});

it.each([
  ["hello_world.nbt", "HelloWorld"],
  ["dir/bigtest.nbt.gz", "Bigtest"],
  ["C:\\w\\level.dat", "Level"],
  ["Player-nan-value.dat", "PlayerNanValue"],
  ["r.0.0.mca", "R"],
  ["123.dat", "Root"],
  ["Infer.nbt", "Root"],
  [".nbt", "Root"],
])("names the export for %s", (path, expected) => {
  expect(exportName(path)).toBe(expected);
});

it("prints SNBT", async () => {
  expect(await cli(["snbt", "hello_world.nbt"])).toEqual({
    code: 0,
    out: '{name:"Bananrama"}\n',
    err: "",
  });
});

it("reports a value SNBT cannot write", async () => {
  const { code, out, err } = await cli(["snbt", "Player-nan-value.dat"]);
  expect(code).toBe(1);
  expect(out).toBe("");
  expect(err).toBe("Player-nan-value.dat: OutOfRange at Pos[1]: expected double, got NaN\n");
});

it.each([
  ["level.dat", [], "level.dat: ok (little, none)\n"],
  ["bigtest.nbt.gz", [], "bigtest.nbt.gz: ok (big, gzip)\n"],
  [
    "biome_definitions.le.nbt",
    ["--endian", "little-varint"],
    "biome_definitions.le.nbt: ok (little-varint, none)\n",
  ],
])("checks %s", async (file, flags, expected) => {
  expect(await cli(["check", file, ...flags])).toEqual({ code: 0, out: expected, err: "" });
});

it("rejects bytes that are not NBT", async () => {
  const { code, err } = await cli(["check", "bad.nbt"], { "bad.nbt": new Uint8Array([1, 2, 3]) });
  expect(code).toBe(1);
  expect(err).toBe("bad.nbt: UnknownFormat\n");
});

it("rejects a wrong compression flag", async () => {
  const { code, err } = await cli(["check", "bigtest.nbt.gz", "--compression", "none"]);
  expect(code).toBe(1);
  expect(err.startsWith("bigtest.nbt.gz: ")).toBe(true);
});

it("reports a file it cannot read", async () => {
  expect(await cli(["check", "nope.nbt"])).toEqual({
    code: 1,
    out: "",
    err: "nope.nbt: cannot read (not found)\n",
  });
});

it.each([
  [[], 2, (o: Outcome) => o.err === USAGE],
  [["--help"], 0, (o: Outcome) => o.out === USAGE],
  [["-h", "infer"], 0, (o: Outcome) => o.out === USAGE],
  [["frob", "x"], 2, (o: Outcome) => o.err.startsWith("Unknown command: frob\n")],
  [["infer"], 2, (o: Outcome) => o.err === USAGE],
  [["infer", "a", "b"], 2, (o: Outcome) => o.err === USAGE],
  [
    ["check", "x", "--endian", "middle"],
    2,
    (o: Outcome) => o.err.startsWith("Invalid --endian: middle\n"),
  ],
  [
    ["check", "x", "--compression", "lz4"],
    2,
    (o: Outcome) => o.err.startsWith("Invalid --compression: lz4\n"),
  ],
  [["check", "x", "--bogus"], 2, (o: Outcome) => o.err.endsWith(USAGE)],
  [["snbt", "x", "--space", "11"], 2, (o: Outcome) => o.err.startsWith("Invalid --space: 11\n")],
  [["snbt", "x", "--space", "-1"], 2, () => true],
  [
    ["check", "x", "--to-endian", "big"],
    2,
    (o: Outcome) => o.err.startsWith("Writing options only apply to convert\n"),
  ],
  [["convert", "a"], 2, (o: Outcome) => o.err === USAGE],
  [["convert", "a", "b", "c"], 2, (o: Outcome) => o.err === USAGE],
  [
    ["convert", "a", "b", "--to-endian", "middle"],
    2,
    (o: Outcome) => o.err.startsWith("Invalid --to-endian: middle\n"),
  ],
  [
    ["convert", "a", "b", "--to-compression", "lz4"],
    2,
    (o: Outcome) => o.err.startsWith("Invalid --to-compression: lz4\n"),
  ],
])("handles the arguments %j", async (args, code, matches) => {
  const outcome = await cli(args);
  expect(outcome.code).toBe(code);
  expect(matches(outcome)).toBe(true);
});

test.prop([fc.array(fc.string(), { maxLength: 4 })])(
  "never rejects on any arguments",
  async (args) => {
    expect([0, 1, 2]).toContain(await cli(args).then((outcome) => outcome.code));
  },
);

it("checks a raw deflate file with --compression deflate-raw", async () => {
  const bytes = new Uint8Array(deflateRawSync(gunzipSync(fixtureBytes("bigtest.nbt.gz"))));
  expect(await cli(["check", "x.nbt", "--compression", "deflate-raw"], { "x.nbt": bytes })).toEqual(
    {
      code: 0,
      out: "x.nbt: ok (big, deflate-raw)\n",
      err: "",
    },
  );
});

it("reads a nameless file with --nameless", async () => {
  const nameless = ok(
    await write({
      name: undefined,
      root: { id: "a", Count: byte(1) },
      codec: compound({ id: string, Count: byte }),
      endian: "big",
      compression: "gzip",
    }),
  );
  expect(await cli(["check", "n.nbt", "--nameless"], { "n.nbt": nameless })).toEqual({
    code: 0,
    out: "n.nbt: ok (big, gzip)\n",
    err: "",
  });
});

it("indents SNBT with --space", async () => {
  expect(await cli(["snbt", "hello_world.nbt", "--space", "2"])).toEqual({
    code: 0,
    out: '{\n  name: "Bananrama"\n}\n',
    err: "",
  });
});
