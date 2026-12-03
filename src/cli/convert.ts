import { parse, read, stringify, write } from "../index.js";
import type { Compression, Endian, NbtFile, ReadOptions } from "../index.js";
import { formatError, load } from "./io.js";
import type { Io } from "./io.js";

export interface Target {
  readonly endian?: Endian;
  readonly compression?: Compression;
  readonly nameless: boolean;
}

export interface ConvertRequest {
  readonly file: string;
  readonly output: string;
  readonly options: ReadOptions;
  readonly target: Target;
  readonly space: number;
}

const isSnbt = (path: string): boolean => path.toLowerCase().endsWith(".snbt");

async function loadSource(
  io: Io,
  file: string,
  options: ReadOptions,
): Promise<NbtFile | undefined> {
  const bytes = await load(io, file);
  if (bytes === undefined) return undefined;
  if (isSnbt(file)) {
    const tree = parse(new TextDecoder().decode(bytes));
    if (!tree.ok) {
      io.err(`${file}: ${formatError(tree.error)}\n`);
      return undefined;
    }
    return { ...tree.value, name: "", endian: "big", compression: "none" };
  }
  const loaded = await read(bytes, options);
  if (!loaded.ok) {
    io.err(`${file}: ${formatError(loaded.error)}\n`);
    return undefined;
  }
  return loaded.value;
}

function targetOf(source: NbtFile, target: Target): NbtFile {
  const endian = target.endian ?? source.endian;
  const { storageVersion, ...rest } = source;
  return {
    ...rest,
    name: target.nameless ? undefined : source.name,
    endian,
    compression: target.compression ?? source.compression,
    ...(endian === "little" && storageVersion !== undefined ? { storageVersion } : {}),
  };
}

interface Encoded {
  readonly bytes: Uint8Array;
  readonly summary: string;
}

async function encodeOutput(
  io: Io,
  source: NbtFile,
  request: ConvertRequest,
): Promise<Encoded | undefined> {
  if (isSnbt(request.output)) {
    const text = stringify(source, { space: request.space });
    if (!text.ok) {
      io.err(`${request.file}: ${formatError(text.error)}\n`);
      return undefined;
    }
    return { bytes: new TextEncoder().encode(`${text.value}\n`), summary: "snbt" };
  }
  const file = targetOf(source, request.target);
  const written = await write(file);
  if (!written.ok) {
    io.err(`${request.file}: ${formatError(written.error)}\n`);
    return undefined;
  }
  return { bytes: written.value, summary: `${file.endian}, ${file.compression}` };
}

export async function convert(io: Io, request: ConvertRequest): Promise<number> {
  const source = await loadSource(io, request.file, request.options);
  if (source === undefined) return 1;
  const encoded = await encodeOutput(io, source, request);
  if (encoded === undefined) return 1;
  try {
    await io.writeFile(request.output, encoded.bytes);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`${request.output}: cannot write (${message})\n`);
    return 1;
  }
  io.out(`${request.output}: written (${encoded.summary})\n`);
  return 0;
}
