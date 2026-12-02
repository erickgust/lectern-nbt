import { expectTypeOf, test } from "vitest";
import {
  byte,
  compound,
  optional,
  parse,
  string,
  stringify,
  type NbtRoot,
  type ParseError,
  type Result,
  type StringifyError,
} from "../../src/index.js";

const Item = compound({ id: string, Count: byte, Slot: optional(byte) });

test("parse returns a root and its codec", () => {
  expectTypeOf(parse("", Item)).toEqualTypeOf<Result<NbtRoot<typeof Item>, ParseError>>();
  expectTypeOf(parse("")).toEqualTypeOf<Result<NbtRoot, ParseError>>();
});

test("stringify takes a root that matches its codec", () => {
  expectTypeOf(stringify({ root: { id: "a", Count: byte(1) }, codec: Item })).toEqualTypeOf<
    Result<string, StringifyError>
  >();
  // @ts-expect-error
  stringify({ root: { id: "a", Count: 1 }, codec: Item });
});

test("stringify takes a space option", () => {
  const tree = { root: { id: "a", Count: byte(1) }, codec: Item };
  expectTypeOf(stringify(tree, { space: 2 })).toEqualTypeOf<Result<string, StringifyError>>();
  expectTypeOf(stringify(tree, { space: "\t" })).toEqualTypeOf<Result<string, StringifyError>>();
  // @ts-expect-error
  stringify(tree, { space: true });
});
