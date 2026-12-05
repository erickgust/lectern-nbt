import { expectTypeOf, test } from "vitest";
import type {
  CompressionError,
  DecodeError,
  DecodeFirstError,
  DecompressError,
  DetectError,
  EncodeError,
  NbtError,
  ParseError,
  ReadError,
  StringifyError,
  ValidateError,
  WriteError,
} from "../../src/index.js";

type Data = "TagMismatch" | "MissingKey" | "UnknownKey" | "TooDeep";
type Decode =
  | Data
  | "UnexpectedEnd"
  | "BadTag"
  | "NegativeLength"
  | "TrailingBytes"
  | "InvalidString"
  | "DuplicateKey"
  | "InvalidVarint";
type Encode = Data | "OutOfRange" | "StringTooLong";

test("each error alias holds exactly its kinds", () => {
  expectTypeOf<DecodeError["kind"]>().toEqualTypeOf<Decode>();
  expectTypeOf<DecodeFirstError["kind"]>().toEqualTypeOf<Exclude<Decode, "TrailingBytes">>();
  expectTypeOf<ReadError["kind"]>().toEqualTypeOf<
    Decode | "UnknownFormat" | "CompressionFailed" | "TooLarge" | "BlobUnreadable"
  >();
  expectTypeOf<EncodeError["kind"]>().toEqualTypeOf<Encode>();
  expectTypeOf<WriteError["kind"]>().toEqualTypeOf<Encode | "CompressionFailed">();
  expectTypeOf<ValidateError["kind"]>().toEqualTypeOf<Encode>();
  expectTypeOf<ParseError["kind"]>().toEqualTypeOf<
    Data | "InvalidSnbt" | "OutOfRange" | "DuplicateKey"
  >();
  expectTypeOf<StringifyError["kind"]>().toEqualTypeOf<Data | "OutOfRange">();
  expectTypeOf<DetectError["kind"]>().toEqualTypeOf<"UnknownFormat">();
  expectTypeOf<CompressionError["kind"]>().toEqualTypeOf<"CompressionFailed">();
  expectTypeOf<DecompressError["kind"]>().toEqualTypeOf<"CompressionFailed" | "TooLarge">();
  expectTypeOf<NbtError["kind"]>().toEqualTypeOf<
    | Decode
    | Encode
    | "InvalidSnbt"
    | "UnknownFormat"
    | "CompressionFailed"
    | "TooLarge"
    | "BlobUnreadable"
  >();
});

test("every error has a path", () => {
  expectTypeOf<NbtError["path"]>().toEqualTypeOf<readonly (string | number)[]>();
  expectTypeOf<Extract<NbtError, { kind: "TagMismatch" }>>().toHaveProperty("expected");
});
