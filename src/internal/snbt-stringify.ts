import type { Codec, CompoundCodec, ListCodec, MixedListCodec } from "../codec.js";
import { WriteFailure } from "./writer.js";

const BARE_KEY = /^[0-9A-Za-z_.+-]+$/u;
const SPECIAL = /["\\]/gu;
const BLOCK_ITEMS: ReadonlySet<number> = new Set([7, 9, 10, 11, 12]);

function block(
  open: string,
  close: string,
  parts: readonly string[],
  space: string,
  indent: string,
): string {
  if (parts.length === 0 || space === "") return `${open}${parts.join(",")}${close}`;
  const inner = indent + space;
  return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`;
}

function quote(text: string): string {
  return `"${text.replaceAll(SPECIAL, "\\$&")}"`;
}

function keyText(key: string): string {
  return BARE_KEY.test(key) ? key : quote(key);
}

function integerText(value: unknown): string {
  return typeof value === "number" || typeof value === "bigint" ? value.toString() : "";
}

function finite(n: number, expected: "float" | "double"): number {
  if (!Number.isFinite(n)) throw new WriteFailure({ kind: "OutOfRange", expected, value: n });
  return n;
}

function floatText(n: number): string {
  if (Object.is(n, -0)) return "-0";
  for (let digits = 1; digits < 9; digits++) {
    const text = n.toPrecision(digits);
    if (Math.fround(Number(text)) === n) return text;
  }
  return n.toPrecision(9);
}

function leafText(tag: number, value: unknown): string {
  if (tag === 5) return typeof value === "number" ? `${floatText(finite(value, "float"))}f` : "";
  if (tag === 6) {
    if (typeof value !== "number") return "";
    return `${Object.is(finite(value, "double"), -0) ? "-0" : String(value)}d`;
  }
  return integerText(value) + ["b", "s", "", "L"][tag - 1]!;
}

function numbersText(value: unknown, suffix: string): readonly string[] {
  if (value instanceof BigInt64Array) return Array.from(value, (n) => `${n}${suffix}`);
  if (value instanceof Int8Array || value instanceof Int32Array) {
    return Array.from(value, (n) => `${n}${suffix}`);
  }
  return [];
}

function listText(
  codec: ListCodec | MixedListCodec,
  value: unknown,
  space: string,
  indent: string,
): string {
  if (!Array.isArray(value)) return "[]";
  const parts: string[] = [];
  let i = 0;
  try {
    for (; i < value.length; i++) {
      const itemCodec = "item" in codec ? codec.item : codec.items[i]!;
      parts.push(snbtOf(itemCodec, value[i], space, indent + space));
    }
  } catch (error) {
    if (error instanceof WriteFailure) error.path.push(i);
    throw error;
  }
  const tag = "item" in codec ? codec.item.tag : (codec.items[0]?.tag ?? 0);
  if (BLOCK_ITEMS.has(tag)) return block("[", "]", parts, space, indent);
  return `[${parts.join(space === "" ? "," : ", ")}]`;
}

function compoundText(codec: CompoundCodec, value: unknown, space: string, indent: string): string {
  if (typeof value !== "object" || value === null) return "{}";
  const { keys, codecs } = codec;
  const parts: string[] = [];
  let i = 0;
  try {
    for (; i < keys.length; i++) {
      const key = keys[i]!;
      const item: unknown = Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined;
      if (item !== undefined)
        parts.push(
          `${keyText(key)}${space === "" ? ":" : ": "}${snbtOf(codecs[i]!, item, space, indent + space)}`,
        );
    }
  } catch (error) {
    if (error instanceof WriteFailure) error.path.push(keys[i]!);
    throw error;
  }
  return block("{", "}", parts, space, indent);
}

export function snbtOf(codec: Codec, value: unknown, space: string, indent: string): string {
  if (codec.tag <= 6) return leafText(codec.tag, value);
  if (codec.tag === 7) return `[B;${numbersText(value, "b").join(",")}]`;
  if (codec.tag === 8) return typeof value === "string" ? quote(value) : '""';
  if (codec.tag === 9) return listText(codec, value, space, indent);
  if (codec.tag === 10) return compoundText(codec, value, space, indent);
  if (codec.tag === 11) return `[I;${numbersText(value, "").join(",")}]`;
  return `[L;${numbersText(value, "L").join(",")}]`;
}
