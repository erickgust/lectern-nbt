import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import {
  byte,
  compound,
  double,
  float,
  int,
  list,
  optional,
  parse,
  read,
  string,
  stringify,
  type Codec,
  type NbtDocument,
  type NbtRoot,
  type NbtValue,
} from "../src/index.js";
import { decoded, firstDifference, fixture, fixtures, nbtify, ok, rootOf } from "./nbt.js";

const unchecked = (_value: unknown): _value is NbtValue => true;

function loose(codec: Codec, value: unknown): NbtRoot {
  if (!unchecked(value)) throw new Error("unreachable");
  return { root: value, codec };
}

function stringifyError(tree: NbtRoot): unknown {
  const result = stringify(tree);
  return result.ok ? undefined : result.error;
}

function roundTripProblem(doc: NbtDocument): string | undefined {
  const text = stringify(doc);
  if (!text.ok) return text.error.kind === "OutOfRange" ? undefined : text.error.kind;
  const back = ok(parse(text.value));
  if (!isDeepStrictEqual(back.root, doc.root)) return "parse differs";
  if (ok(stringify(back)) !== text.value) return "stringify differs";
  if (!isDeepStrictEqual(ok(parse(text.value, doc.codec)).root, doc.root)) return "codec differs";
  return undefined;
}

const canonical =
  '{b:1b,s:-2s,i:3,l:4L,f:0.1f,d:0.1d,ba:[B;1b,-1b],ia:[I;1,-1],la:[L;1L,-1L],str:"a\\"b\\\\c",list:[1b,2b],empty:[],nested:[{x:1}],c:{"x y":1,"":2,"é":3}}';

it("stringifies the canonical form unchanged", () => {
  expect(ok(stringify(ok(parse(canonical))))).toBe(canonical);
});

it.each(["-0d", "-0f", "0.33333334f", "1e+21d", "5d", "1e-7d", "3.4028235e+38f", "1e-45f"])(
  "keeps %s through parse and stringify",
  (text) => {
    expect(ok(stringify(ok(parse(text))))).toBe(text);
  },
);

it("writes values with their suffixes in codec order", () => {
  expect(ok(stringify({ root: float(1 / 3), codec: float }))).toBe("0.33333334f");
  expect(ok(stringify({ root: byte(1), codec: byte }))).toBe("1b");
  expect(
    ok(stringify({ root: { b: int(1), a: int(2) }, codec: compound({ a: int, b: int }) })),
  ).toBe("{a:2,b:1}");
  expect(ok(stringify({ root: {}, codec: compound({ a: optional(int) }) }))).toBe("{}");
  expect(ok(stringify({ root: "a\nb", codec: string }))).toBe('"a\nb"');
  expect(ok(stringify({ root: "x".repeat(70_000), codec: string })).length).toBe(70_002);
});

it("reports values that cannot be written", () => {
  expect(stringifyError({ root: { f: float(Number.NaN) }, codec: compound({ f: float }) })).toEqual(
    { kind: "OutOfRange", expected: "float", value: Number.NaN, path: ["f"] },
  );
  expect(
    stringifyError({ root: { l: double.of(1, Infinity) }, codec: compound({ l: list(double) }) }),
  ).toEqual({ kind: "OutOfRange", expected: "double", value: Infinity, path: ["l", 1] });
  expect(stringifyError(loose(compound({ a: int }), { a: "x" }))).toEqual({
    kind: "TagMismatch",
    expected: "int",
    found: "string",
    path: ["a"],
  });
  expect(stringifyError(loose(compound({ a: int }), {}))).toEqual({
    kind: "MissingKey",
    path: ["a"],
  });
});

const entities = decoded(fixture("entities")).codec;
test.prop([fc.anything(), fc.oneof(fc.integer(), fc.double(), fc.string())])(
  "never throws on any value",
  (value, space) => {
    expect(typeof stringify(loose(entities, value)).ok).toBe("boolean");
    expect(typeof stringify(loose(entities, value), { space }).ok).toBe("boolean");
  },
);

it.each(fixtures)("round-trips the %s fixture", (name) => {
  const doc = decoded(fixture(name));
  const text = ok(stringify(doc));
  const back = ok(parse(text));
  expect(firstDifference(back.root, doc.root)).toBeUndefined();
  expect(ok(stringify(back))).toBe(text);
  expect(firstDifference(ok(parse(text, doc.codec)).root, doc.root)).toBeUndefined();
});

const real = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));

it.each(["bigtest.nbt", "level.dat"])("round-trips %s", async (name) => {
  const file = ok(await read(real(name)));
  expect(roundTripProblem(file)).toBeUndefined();
  expect(stringify(file).ok).toBe(true);
});

it("cannot write the NaN in Player-nan-value.dat", async () => {
  const file = ok(await read(real("Player-nan-value.dat")));
  expect(stringifyError(file)).toMatchObject({ kind: "OutOfRange" });
});

test.prop([rootOf(fc.string())])("round-trips random trees", async (value) => {
  expect(roundTripProblem(decoded(await nbtify(value)))).toBeUndefined();
});

const sample = '{a:1b,l:[1,2],c:[{x:1},{y:"z"}],e:{},el:[],arr:[I;1,2],n:{m:{}},ll:[[1],[]]}';

it("indents with space like NBTify", () => {
  expect(ok(stringify(ok(parse(sample)), { space: 2 }))).toBe(
    [
      "{",
      "  a: 1b,",
      "  l: [1, 2],",
      "  c: [",
      "    {",
      "      x: 1",
      "    },",
      "    {",
      '      y: "z"',
      "    }",
      "  ],",
      "  e: {},",
      "  el: [],",
      "  arr: [I;1,2],",
      "  n: {",
      "    m: {}",
      "  },",
      "  ll: [",
      "    [1],",
      "    []",
      "  ]",
      "}",
    ].join("\n"),
  );
});

it.each([0, -3, Number.NaN, 0.9, ""])("writes compact SNBT for space %s", (space) => {
  expect(ok(stringify(ok(parse(sample)), { space }))).toBe(sample);
});

it("clamps space like JSON.stringify", () => {
  const tree = ok(parse("{a:1}"));
  expect(ok(stringify(tree, { space: 25 }))).toBe(`{\n${" ".repeat(10)}a: 1\n}`);
  expect(ok(stringify(tree, { space: 2.7 }))).toBe("{\n  a: 1\n}");
  expect(ok(stringify(tree, { space: "\t" }))).toBe("{\n\ta: 1\n}");
  expect(ok(stringify(tree, { space: "abcdefghijkl" }))).toBe("{\nabcdefghija: 1\n}");
});

it("leaves a non-container root alone", () => {
  expect(ok(stringify({ root: byte(1), codec: byte }, { space: 2 }))).toBe("1b");
});

it.each(fixtures)("parses the indented %s fixture back", (name) => {
  const doc = decoded(fixture(name));
  const compact = ok(stringify(doc));
  expect(ok(stringify(ok(parse(ok(stringify(doc, { space: 2 }))))))).toBe(compact);
});

test.prop([rootOf(fc.string()), fc.constantFrom<number | string>(1, 4, "\t", "  ")])(
  "parses indented random trees back",
  async (value, space) => {
    const doc = decoded(await nbtify(value));
    const compact = stringify(doc);
    if (!compact.ok) return;
    expect(ok(stringify(ok(parse(ok(stringify(doc, { space }))))))).toBe(compact.value);
  },
);
