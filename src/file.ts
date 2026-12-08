import type { Codec, Compression, Endian, NbtFile } from "./codec.js";
import { compress } from "./compression.js";
import { decodeWith } from "./decode.js";
import { resolveFormat } from "./detect.js";
import { encode } from "./encode.js";
import { codecOrOptions } from "./internal/overload.js";
import type { ReadError, Result, WriteError } from "./result.js";

export interface ReadOptions {
  readonly compression?: Compression;
  readonly endian?: Endian;
  readonly nameless?: boolean;
  readonly maxSize?: number;
}

type Source = Uint8Array | ArrayBuffer | Blob;

const blobUnreadable: Result<never, ReadError> = {
  ok: false,
  error: { kind: "BlobUnreadable", path: [] },
};

async function bytesOf(source: Source): Promise<Uint8Array | undefined> {
  if (source instanceof Uint8Array) return source;
  if (!(source instanceof Blob)) return new Uint8Array(source);
  try {
    return new Uint8Array(await source.arrayBuffer());
  } catch {
    return undefined;
  }
}

export function read<C extends Codec>(
  source: Source,
  codec: C,
  options?: ReadOptions,
): Promise<Result<NbtFile<C>, ReadError>>;
export function read(source: Source, options?: ReadOptions): Promise<Result<NbtFile, ReadError>>;
export async function read(
  source: Source,
  first?: Codec | ReadOptions,
  second?: ReadOptions,
): Promise<Result<NbtFile, ReadError>> {
  const bytes = await bytesOf(source);
  if (bytes === undefined) return blobUnreadable;
  const { codec, options } = codecOrOptions(first, second);
  const format = await resolveFormat(bytes, options);
  if (!format.ok) return format;
  const { payload, ...file } = format.value;
  const doc = decodeWith(payload, codec, file.endian, options.nameless === true);
  if (!doc.ok) return doc;
  return { ok: true, value: { ...doc.value, ...file } };
}

function withHeader(storageVersion: number, body: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(body.length + 8);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, storageVersion, true);
  view.setUint32(4, body.length, true);
  bytes.set(body, 8);
  return bytes;
}

const isInt = (value: number): boolean =>
  Number.isInteger(value) && value >= -0x8000_0000 && value <= 0x7fff_ffff;

export async function write<C extends Codec>(
  file: NbtFile<C>,
): Promise<Result<Uint8Array, WriteError>> {
  const { storageVersion } = file;
  if (storageVersion !== undefined && !isInt(storageVersion)) {
    return {
      ok: false,
      error: { kind: "OutOfRange", expected: "int", value: storageVersion, path: [] },
    };
  }
  const bytes = encode(file);
  if (!bytes.ok) return bytes;
  const body = storageVersion === undefined ? bytes.value : withHeader(storageVersion, bytes.value);
  const compressed = await compress(body, file.compression);
  return compressed;
}
