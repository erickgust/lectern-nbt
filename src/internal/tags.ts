import type { TagName } from "../result.js";

export const TAG_NAMES: readonly TagName[] = [
  "end",
  "byte",
  "short",
  "int",
  "long",
  "float",
  "double",
  "byteArray",
  "string",
  "list",
  "compound",
  "intArray",
  "longArray",
];

export const LAST_TAG = 12;

export const MIN_SIZE: readonly number[] = [0, 1, 2, 4, 8, 4, 8, 4, 2, 5, 1, 4, 4];
export const MIN_SIZE_VARINT: readonly number[] = [0, 1, 2, 1, 1, 4, 8, 1, 1, 2, 1, 1, 1];
export const VARINT_SIZE: readonly number[] = [0, 1, 2, -1, -1, 4, 8];
export const ARRAY_SIZE: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 4, 8];

export function leafName(tag: number): TagName | undefined {
  return tag === 0 || tag === 9 || tag === 10 ? undefined : TAG_NAMES[tag];
}
