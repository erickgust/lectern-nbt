import { expectTypeOf, test } from "vitest";
import type { Endian, Format, Int } from "../../src/index.js";

test("only uncompressed formats carry a byte order", () => {
  expectTypeOf<Exclude<Format, { readonly compression: "none" }>>().toEqualTypeOf<{
    readonly compression: "gzip" | "zlib";
  }>();
  expectTypeOf<Extract<Format, { readonly compression: "none" }>>().toEqualTypeOf<{
    readonly compression: "none";
    readonly endian: Endian;
    readonly storageVersion?: Int;
  }>();
});
