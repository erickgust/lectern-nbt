import type { Codec, NbtValue } from "../codec.js";
import type { ParseError, Path, TagName } from "../result.js";
import {
  toBrand,
  type Byte,
  type Double,
  type Float,
  type Int,
  type Long,
  type Short,
} from "./brand.js";
import { BYTE, DOUBLE, FLOAT, INT, LONG, SHORT } from "./infer.js";

export class SnbtFailure extends Error {
  readonly error: ParseError;

  constructor(error: ParseError) {
    super(error.kind);
    this.error = error;
  }
}

const INTEGER = /^([-+]?[0-9]+)([bBsSlL]?)$/u;
const DECIMAL = /^([-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?)([fFdD]?)$/u;

const INTEGER_TYPES: ReadonlyMap<string, { bits: number; name: TagName; codec: Codec }> = new Map([
  ["b", { bits: 8, name: "byte", codec: BYTE }],
  ["s", { bits: 16, name: "short", codec: SHORT }],
  ["", { bits: 32, name: "int", codec: INT }],
  ["l", { bits: 64, name: "long", codec: LONG }],
]);

export interface SnbtNumber {
  readonly value: NbtValue;
  readonly codec: Codec;
}

function outOfRange(expected: TagName, actual: number | bigint, offset: number, path: Path): never {
  throw new SnbtFailure({ kind: "OutOfRange", expected, value: actual, offset, path: [...path] });
}

function integer(digits: string, suffix: string, offset: number, path: Path): SnbtNumber {
  const { bits, name, codec } = INTEGER_TYPES.get(suffix.toLowerCase())!;
  if (bits < 64 && digits.length < 16) {
    const parsed = Number(digits);
    const small = parsed === 0 ? 0 : parsed;
    const limit = 2 ** (bits - 1);
    if (small < -limit || small >= limit) outOfRange(name, small, offset, path);
    if (bits === 8) return { value: toBrand<Byte>(small), codec };
    return { value: bits === 16 ? toBrand<Short>(small) : toBrand<Int>(small), codec };
  }
  const n = BigInt(digits);
  if (BigInt.asIntN(bits, n) !== n) outOfRange(name, bits === 64 ? n : Number(n), offset, path);
  if (bits === 64) return { value: toBrand<Long>(n), codec };
  const small = Number(n);
  if (bits === 8) return { value: toBrand<Byte>(small), codec };
  return { value: bits === 16 ? toBrand<Short>(small) : toBrand<Int>(small), codec };
}

function decimal(body: string, suffix: string, offset: number, path: Path): SnbtNumber {
  const isFloat = suffix === "f" || suffix === "F";
  const n = Number(body);
  const rounded = Math.fround(n);
  if (!Number.isFinite(n) || (isFloat && !Number.isFinite(rounded))) {
    outOfRange(isFloat ? "float" : "double", n, offset, path);
  }
  return isFloat
    ? { value: toBrand<Float>(rounded), codec: FLOAT }
    : { value: toBrand<Double>(n), codec: DOUBLE };
}

export function numberOf(word: string, offset: number, path: Path): SnbtNumber {
  const whole = INTEGER.exec(word);
  if (whole !== null) return integer(whole[1]!, whole[2]!, offset, path);
  const fraction = DECIMAL.exec(word);
  if (fraction === null) throw new SnbtFailure({ kind: "InvalidSnbt", offset, path: [...path] });
  return decimal(fraction[1]!, fraction[2]!, offset, path);
}
