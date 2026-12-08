import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import {
  byte,
  byteArray,
  compound,
  double,
  float,
  int,
  intArray,
  list,
  long,
  longArray,
  optional,
  printCodec,
  short,
  strict,
  string,
  type Codec,
} from "../src/index.js";
import { decoded, fixture, fixtures } from "./nbt.js";

const scope = {
  byte,
  short,
  int,
  long,
  float,
  double,
  string,
  byteArray,
  intArray,
  longArray,
  compound,
  list,
  optional,
  strict,
};

function evaluate(source: string): unknown {
  const run = new Function(...Object.keys(scope), `return ${source};`);
  return run(...Object.values(scope));
}

it("prints builder source", () => {
  const codec = strict(
    compound({ id: string, Pos: list(double), "a key": optional(byte), tag: compound({}) }),
  );
  expect(printCodec(codec)).toBe(
    [
      "strict(compound({",
      "  id: string,",
      "  Pos: list(double),",
      '  "a key": optional(byte),',
      "  tag: compound({}),",
      "}))",
    ].join("\n"),
  );
});

it("prints a __proto__ key as an own property", () => {
  const codec: Codec = {
    tag: 10,
    keys: ["__proto__"],
    codecs: [{ tag: 1 }],
    optionals: [false],
    strict: false,
  };
  expect(printCodec(codec)).toContain('["__proto__"]: byte');
  expect(evaluate(printCodec(codec))).toEqual(codec);
});

it.each(fixtures)("prints the %s fixture's codec as source that rebuilds it", (name) => {
  const { codec } = decoded(fixture(name));
  expect(evaluate(printCodec(codec))).toEqual(codec);
});

it("prints mixed lists as plain data", () => {
  expect(printCodec({ tag: 9, items: [list(byte), list(string)] })).toBe(
    "{ tag: 9, items: [list(byte), list(string)] }",
  );
});

test.prop([fc.dictionary(fc.string(), fc.constantFrom<Codec>(byte, string, list(double)))])(
  "rebuilds codecs with any keys",
  (fields) => {
    const codec = compound(fields);
    expect(evaluate(printCodec(codec))).toEqual(codec);
  },
);

const isLeaf = (entry: [string, unknown]): entry is [string, Codec] =>
  (typeof entry[1] === "function" || typeof entry[1] === "object") &&
  entry[1] !== null &&
  "tag" in entry[1] &&
  entry[1].tag !== 9 &&
  entry[1].tag !== 10;

it("prints every leaf as the name of its exported builder", async () => {
  const entries: [string, unknown][] = Object.entries(await import("../src/index.js"));
  const leaves = entries.filter((entry): entry is [string, Codec] => isLeaf(entry));
  expect(leaves.map(([name]) => name).toSorted()).toEqual([
    "byte",
    "byteArray",
    "double",
    "float",
    "int",
    "intArray",
    "long",
    "longArray",
    "short",
    "string",
  ]);
  for (const [name, leaf] of leaves) expect(printCodec(leaf)).toBe(name);
});
