import { fc, test } from "@fast-check/vitest";
import { expect, it } from "vitest";
import {
  byte,
  byteArray,
  compound,
  double,
  extend,
  float,
  int,
  intArray,
  list,
  long,
  longArray,
  optional,
  parse,
  printCodec,
  short,
  string,
  strict,
  type Codec,
  type ParseError,
} from "../src/index.js";
import { ok } from "./nbt.js";

function errorOf(text: string, codec?: Codec): ParseError | undefined {
  const result = codec === undefined ? parse(text) : parse(text, codec);
  return result.ok ? undefined : result.error;
}

const Item = compound({ id: string, Count: byte, Slot: optional(byte) });

it.each<[string, unknown, Codec]>([
  ["1b", 1, byte],
  ["-128b", -128, byte],
  ["127B", 127, byte],
  ["+5b", 5, byte],
  ["1s", 1, short],
  ["-2147483648", -2147483648, int],
  ["-32768s", -32768, short],
  ["32767s", 32767, short],
  ["2147483647", 2147483647, int],
  ["000000000000007b", 7, byte],
  ["007", 7, int],
  ["1L", 1n, long],
  ["1l", 1n, long],
  ["1.5f", 1.5, float],
  ["1e+2f", 100, float],
  ["1.5", 1.5, double],
  ["1.", 1, double],
  [".5", 0.5, double],
  ["1e3", 1000, double],
  ["1d", 1, double],
  ["1.5D", 1.5, double],
  ["true", 1, byte],
  ["false", 0, byte],
  ["stone", "stone", string],
  ['"a\\"b"', 'a"b', string],
  ["'a\"b'", 'a"b', string],
  ["'it\\'s'", "it's", string],
  ['"\\b\\f\\n\\r\\s\\t\\\\\\x41\\u00e9\\U0001F600"', "\b\f\n\r \t\\Aé😀", string],
  ['"\\uD800"', "\uD800", string],
  ['"a\nb"', "a\nb", string],
])("parses %s", (text, root, codec) => {
  const result = ok(parse(text));
  expect(result.root).toBe(root);
  expect(printCodec(result.codec)).toBe(printCodec(codec));
});

it.each<[string, number, Codec]>([
  ["-0d", -0, double],
  ["-0f", -0, float],
])("keeps the sign of %s", (text, root, codec) => {
  const result = ok(parse(text));
  expect(result.root).toBe(root);
  expect(printCodec(result.codec)).toBe(printCodec(codec));
});

it.each(["-0b", "-0s", "-0", "+0", "-000"])("parses %s as positive zero", (text) => {
  expect(Object.is(ok(parse(text)).root, 0)).toBe(true);
});

it("skips whitespace around tokens and allows a trailing comma", () => {
  const result = ok(parse(" { a : 1b , } "));
  expect(result.root).toEqual({ a: 1 });
  expect(printCodec(result.codec)).toBe(printCodec(compound({ a: byte })));
});

it("skips tabs, newlines and carriage returns", () => {
  const result = ok(parse("\t{\r\n a :\t1b ,\n}\r"));
  expect(result.root).toEqual({ a: 1 });
  expect(printCodec(result.codec)).toBe(printCodec(compound({ a: byte })));
});

it("parses an empty compound", () => {
  const result = ok(parse("{}"));
  expect(result.root).toEqual({});
  expect(printCodec(result.codec)).toBe(printCodec(compound({})));
});

it.each<[string, Codec, unknown]>([
  ["[B;1b,-2b]", byteArray, Int8Array.of(1, -2)],
  ["[B;]", byteArray, new Int8Array(0)],
  ["[I; 1, -2 ]", intArray, Int32Array.of(1, -2)],
  ["[L;1L,2l]", longArray, BigInt64Array.of(1n, 2n)],
])("parses the array %s", (text, codec, root) => {
  const result = ok(parse(text));
  expect(result.root).toEqual(root);
  expect(printCodec(result.codec)).toBe(printCodec(codec));
});

it("parses lists and infers their codecs", () => {
  expect(ok(parse("[]")).codec).toEqual({ tag: 9, items: [] });
  expect(printCodec(ok(parse("[[],[1b]]")).codec)).toBe(printCodec(list(list(byte))));
  const mixed = ok(parse("[{a:1},{b:2s}]"));
  expect(printCodec(mixed.codec)).toBe(
    printCodec(list(compound({ a: optional(int), b: optional(short) }))),
  );
});

it("sets __proto__ as an own key", () => {
  const { root } = ok(parse('{"__proto__":1b}'));
  expect(JSON.stringify(root)).toBe('{"__proto__":1}');
  expect(Object.getPrototypeOf(root)).toBe(Object.prototype);
});

it("keeps keys that shadow Object.prototype members", () => {
  const { root } = ok(parse("{constructor:1b,toString:2b,hasOwnProperty:3b}"));
  expect(Object.keys(root)).toEqual(["constructor", "toString", "hasOwnProperty"]);
  expect(root).toMatchObject({ constructor: 1, toString: 2, hasOwnProperty: 3 });
  expect(Object.getPrototypeOf(root)).toBe(Object.prototype);
});

it("parses a long string with and without a codec", () => {
  const text = `"${"x".repeat(70_000)}"`;
  expect(ok(parse(text)).root).toBe("x".repeat(70_000));
  expect(ok(parse(text, string)).root).toBe("x".repeat(70_000));
});

it.each<[string, ParseError]>([
  ["", { kind: "InvalidSnbt", offset: 0, path: [] }],
  ["{", { kind: "InvalidSnbt", offset: 1, path: [] }],
  ["{a 1}", { kind: "InvalidSnbt", offset: 3, path: [] }],
  ["{a:minecraft:stone}", { kind: "InvalidSnbt", offset: 12, path: [] }],
  ["{a:1b,b:}", { kind: "InvalidSnbt", offset: 8, path: ["b"] }],
  ["1b 2b", { kind: "InvalidSnbt", offset: 3, path: [] }],
  ["{a:1b}}", { kind: "InvalidSnbt", offset: 6, path: [] }],
  ["[B;1b", { kind: "InvalidSnbt", offset: 5, path: [] }],
  ["300b", { kind: "OutOfRange", expected: "byte", value: 300, offset: 0, path: [] }],
  ["-129b", { kind: "OutOfRange", expected: "byte", value: -129, offset: 0, path: [] }],
  ["32768s", { kind: "OutOfRange", expected: "short", value: 32768, offset: 0, path: [] }],
  [
    "999999999999999",
    { kind: "OutOfRange", expected: "int", value: 999999999999999, offset: 0, path: [] },
  ],
  ["-2147483649", { kind: "OutOfRange", expected: "int", value: -2147483649, offset: 0, path: [] }],
  ["2147483648", { kind: "OutOfRange", expected: "int", value: 2147483648, offset: 0, path: [] }],
  [
    "9223372036854775808L",
    { kind: "OutOfRange", expected: "long", value: 9223372036854775808n, offset: 0, path: [] },
  ],
  ["3.5e38f", { kind: "OutOfRange", expected: "float", value: 3.5e38, offset: 0, path: [] }],
  ["1e999", { kind: "OutOfRange", expected: "double", value: Infinity, offset: 0, path: [] }],
  ["{a:0x1F}", { kind: "InvalidSnbt", offset: 3, path: ["a"] }],
  ["1_000", { kind: "InvalidSnbt", offset: 0, path: [] }],
  ["1ub", { kind: "InvalidSnbt", offset: 0, path: [] }],
  ["1.5b", { kind: "InvalidSnbt", offset: 0, path: [] }],
  ["-", { kind: "InvalidSnbt", offset: 0, path: [] }],
  [".", { kind: "InvalidSnbt", offset: 0, path: [] }],
  [
    '{a:[1,"x"]}',
    { kind: "TagMismatch", expected: "int", found: "string", offset: 6, path: ["a", 1] },
  ],
  ["[I;1b]", { kind: "TagMismatch", expected: "int", found: "byte", offset: 3, path: [0] }],
  ["[B;1]", { kind: "TagMismatch", expected: "byte", found: "int", offset: 3, path: [0] }],
  ["{a:1,a:2}", { kind: "DuplicateKey", offset: 5, path: ["a"] }],
  ['"abc', { kind: "InvalidSnbt", offset: 4, path: [] }],
  ['"\\q"', { kind: "InvalidSnbt", offset: 1, path: [] }],
  ['"\\N{SNOWMAN}"', { kind: "InvalidSnbt", offset: 1, path: [] }],
  ['"\\x4"', { kind: "InvalidSnbt", offset: 1, path: [] }],
])("rejects %s", (text, error) => {
  expect(errorOf(text)).toEqual(error);
});

it.each([
  ["digits", `${"1".repeat(200_000)}x`],
  ["a fraction", `1.${"1".repeat(200_000)}x`],
  ["an exponent", `1e${"1".repeat(200_000)}x`],
])("rejects a malformed number with %s in linear time", (_name, text) => {
  expect(errorOf(text)).toEqual({ kind: "InvalidSnbt", offset: 0, path: [] });
});

it("accepts 512 nested lists and rejects 513", () => {
  expect(parse("[".repeat(512) + "]".repeat(512)).ok).toBe(true);
  expect(errorOf("[".repeat(513) + "]".repeat(513))).toEqual({
    kind: "TooDeep",
    offset: 512,
    path: Array.from({ length: 512 }, () => 0),
  });
});

it("checks against a codec like decode does", () => {
  const plainItem = ok(parse('{id:"stone",Count:1b}', Item));
  expect(printCodec(plainItem.codec)).toBe(printCodec(Item));

  const extra = ok(parse('{id:"stone",Count:1b,Extra:2s}', Item));
  expect(extra.root).toMatchObject({ Extra: 2 });
  expect(printCodec(extra.codec)).toBe(printCodec(extend(Item, { Extra: short })));

  const mismatch = errorOf('{id:"stone",Count:1}', Item);
  expect(mismatch).toEqual({
    kind: "TagMismatch",
    expected: "byte",
    found: "int",
    path: ["Count"],
  });
  expect(mismatch).not.toHaveProperty("offset");

  expect(errorOf('{id:"stone"}', Item)).toEqual({ kind: "MissingKey", path: ["Count"] });
  expect(errorOf('{id:"stone",Count:1b,Extra:2s}', strict(Item))).toEqual({
    kind: "UnknownKey",
    path: ["Extra"],
  });
  expect(ok(parse("1b", byte)).root).toBe(1);
  expect(errorOf("1", byte)).toEqual({
    kind: "TagMismatch",
    expected: "byte",
    found: "int",
    path: [],
  });
});

it("checks 512 nested lists against a codec", () => {
  let codec: Codec = byte;
  for (let i = 0; i < 512; i++) codec = list(codec);
  expect(parse("[".repeat(512) + "1b" + "]".repeat(512), codec).ok).toBe(true);
});

const syntaxAlphabet = fc.constantFrom(..."{}[]:;,\"'\\bBILsfd0123.-+e xtrue".split(""));

test.prop([fc.string()])("never throws on arbitrary text", (text) => {
  expect(typeof parse(text).ok).toBe("boolean");
});

test.prop([fc.string({ unit: syntaxAlphabet })])("never throws on SNBT-like text", (text) => {
  expect(typeof parse(text).ok).toBe("boolean");
  expect(typeof parse(text, Item).ok).toBe("boolean");
});
