import { expect, it } from "vitest";
import { formatError, type NbtError } from "../src/index.js";

it.each<[string, NbtError]>([
  [
    "TagMismatch at Pos[0]: expected float, found double (offset 14)",
    { kind: "TagMismatch", expected: "float", found: "double", path: ["Pos", 0], offset: 14 },
  ],
  [
    "OutOfRange at Data.Version: expected int, got 2147483648",
    { kind: "OutOfRange", expected: "int", value: 2147483648, path: ["Data", "Version"] },
  ],
  [
    "OutOfRange at a: expected long, got 9223372036854775808",
    { kind: "OutOfRange", expected: "long", value: 9223372036854775808n, path: ["a"] },
  ],
  [
    "OutOfRange at Pos[1]: expected double, got NaN",
    { kind: "OutOfRange", expected: "double", value: Number.NaN, path: ["Pos", 1] },
  ],
  ["MissingKey at Inventory[3].id", { kind: "MissingKey", path: ["Inventory", 3, "id"] }],
  ["UnexpectedEnd (offset 9)", { kind: "UnexpectedEnd", path: [], offset: 9 }],
  ["UnknownFormat", { kind: "UnknownFormat", path: [] }],
  ["TooDeep at [0].a", { kind: "TooDeep", path: [0, "a"] }],
  ['UnknownKey at display["Lore line"]', { kind: "UnknownKey", path: ["display", "Lore line"] }],
  ['MissingKey at [""]', { kind: "MissingKey", path: [""] }],
  ['DuplicateKey at a["b.c"]', { kind: "DuplicateKey", path: ["a", "b.c"] }],
  ["BadTag at Recipes.minecraft:stone", { kind: "BadTag", path: ["Recipes", "minecraft:stone"] }],
])("prints %s", (text, error) => {
  expect(formatError(error)).toBe(text);
});
