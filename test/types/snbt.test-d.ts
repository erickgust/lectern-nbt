import { expectTypeOf, test } from "vitest";
import {
  byte,
  compound,
  optional,
  parse,
  string,
  type NbtRoot,
  type ParseError,
  type Result,
} from "../../src/index.js";

const Item = compound({ id: string, Count: byte, Slot: optional(byte) });

test("parse returns a root and its codec", () => {
  expectTypeOf(parse("", Item)).toEqualTypeOf<Result<NbtRoot<typeof Item>, ParseError>>();
  expectTypeOf(parse("")).toEqualTypeOf<Result<NbtRoot, ParseError>>();
});
