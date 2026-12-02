import { plain, type Codec, type NbtRoot } from "./codec.js";
import { decodeWith } from "./decode.js";
import { SnbtFailure, parseSnbt, type SnbtTree } from "./internal/snbt-parse.js";
import { snbtOf } from "./internal/snbt-stringify.js";
import { WriteFailure, writeTree } from "./internal/writer.js";
import type { DecodeError, ParseError, Result, StringifyError } from "./result.js";

function dataError(error: DecodeError): ParseError {
  if (error.kind === "TagMismatch") {
    return { kind: error.kind, path: error.path, expected: error.expected, found: error.found };
  }
  if (
    error.kind === "MissingKey" ||
    error.kind === "UnknownKey" ||
    error.kind === "TooDeep" ||
    error.kind === "DuplicateKey"
  ) {
    return { kind: error.kind, path: error.path };
  }
  throw new Error(`SNBT re-encoding produced invalid NBT: ${error.kind}`);
}

function checked(tree: SnbtTree, codec: Codec): Result<NbtRoot, ParseError> {
  const bytes = writeTree(undefined, tree.root, tree.codec, "little-varint");
  const doc = decodeWith(bytes, plain(codec), "little-varint", true);
  if (!doc.ok) return { ok: false, error: dataError(doc.error) };
  return { ok: true, value: { root: doc.value.root, codec: doc.value.codec } };
}

export function parse<C extends Codec>(text: string, codec: C): Result<NbtRoot<C>, ParseError>;
export function parse(text: string): Result<NbtRoot, ParseError>;
export function parse(text: string, codec?: Codec): Result<NbtRoot, ParseError> {
  try {
    const tree = parseSnbt(text);
    return codec === undefined ? { ok: true, value: tree } : checked(tree, codec);
  } catch (error) {
    if (!(error instanceof SnbtFailure)) throw error;
    return { ok: false, error: error.error };
  }
}

export interface StringifyOptions {
  readonly space?: number | string;
}

function indentUnit(space: number | string | undefined): string {
  if (typeof space === "string") return space.slice(0, 10);
  if (space === undefined) return "";
  return " ".repeat(Math.min(10, Math.max(0, Math.trunc(space))));
}

export function stringify<C extends Codec>(
  tree: NbtRoot<C>,
  options: StringifyOptions = {},
): Result<string, StringifyError> {
  try {
    writeTree(undefined, tree.root, tree.codec, "little-varint");
    return { ok: true, value: snbtOf(tree.codec, tree.root, indentUnit(options.space), "") };
  } catch (error) {
    if (!(error instanceof WriteFailure)) throw error;
    const failure = error.toError();
    if (failure.kind === "StringTooLong") throw error;
    return { ok: false, error: failure };
  }
}
