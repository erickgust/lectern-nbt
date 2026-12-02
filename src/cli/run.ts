import { parseArgs } from "node:util";
import { print, read, stringify } from "../index.js";
import type { Codec, Compression, Endian, ReadOptions } from "../index.js";

export interface Io {
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export const USAGE = `Usage: lectern-nbt <command> <file> [--endian big|little|little-varint] [--compression gzip|zlib|deflate-raw|none]

Commands:
  infer  Print a TypeScript codec for the file
  snbt   Print the file as SNBT
  check  Check that the file is valid NBT
`;

const COMMANDS = ["infer", "snbt", "check"] as const;
const ENDIANS: ReadonlySet<string> = new Set(["big", "little", "little-varint"]);
const COMPRESSIONS: ReadonlySet<string> = new Set(["gzip", "zlib", "deflate-raw", "none"]);
const LEAF_NAMES: ReadonlyMap<number, string> = new Map([
  [1, "byte"],
  [2, "short"],
  [3, "int"],
  [4, "long"],
  [5, "float"],
  [6, "double"],
  [7, "byteArray"],
  [8, "string"],
  [11, "intArray"],
  [12, "longArray"],
]);

type Command = (typeof COMMANDS)[number];

const isCommand = (value: string): value is Command => COMMANDS.some((name) => name === value);
const isEndian = (value: string): value is Endian => ENDIANS.has(value);
const isCompression = (value: string): value is Compression => COMPRESSIONS.has(value);

interface FailedRead {
  readonly kind: string;
  readonly path: readonly (string | number)[];
  readonly offset?: number | undefined;
}

function formatError(error: FailedRead): string {
  const where = error.path.length === 0 ? "" : ` at ${error.path.join(".")}`;
  const offset = error.offset === undefined ? "" : ` (offset ${error.offset})`;
  return `${error.kind}${where}${offset}`;
}

export function exportName(path: string): string {
  const base = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const stem = base.split(".")[0] ?? "";
  const name = stem
    .split(/[^A-Za-z0-9]+/u)
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return /^[A-Za-z]/u.test(name) && name !== "Infer" ? name : "Root";
}

function collectBuilders(codec: Codec, names: Set<string>): void {
  if (codec.tag === 9) {
    if ("item" in codec) {
      names.add("list");
      collectBuilders(codec.item, names);
    } else {
      codec.items.forEach((item) => {
        collectBuilders(item, names);
      });
    }
    return;
  }
  if (codec.tag === 10) {
    names.add("compound");
    if (codec.strict) names.add("strict");
    if (codec.optionals.some(Boolean)) names.add("optional");
    codec.codecs.forEach((child) => {
      collectBuilders(child, names);
    });
    return;
  }
  const leaf = LEAF_NAMES.get(codec.tag);
  if (leaf !== undefined) names.add(leaf);
}

function builders(codec: Codec): readonly string[] {
  const names = new Set<string>();
  collectBuilders(codec, names);
  return [...names].toSorted();
}

function inferModule(codec: Codec, name: string): string {
  const used = builders(codec);
  const imports = used.length === 0 ? "" : `import { ${used.join(", ")} } from "lectern-nbt";\n`;
  return (
    `${imports}import type { Infer } from "lectern-nbt";\n\n` +
    `export const ${name} = ${print(codec)};\n` +
    `export type ${name} = Infer<typeof ${name}>;\n`
  );
}

interface Parsed {
  readonly command: Command;
  readonly file: string;
  readonly options: ReadOptions;
}

type Parse = { readonly help: true } | { readonly parsed: Parsed } | { readonly problem: string };

function parse(args: readonly string[]): Parse {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        endian: { type: "string" },
        compression: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) return { help: true };
    const [command, file] = positionals;
    if (positionals.length !== 2 || command === undefined || file === undefined) {
      return { problem: "" };
    }
    if (!isCommand(command)) return { problem: `Unknown command: ${command}\n` };
    const { endian, compression } = values;
    if (endian !== undefined && !isEndian(endian)) {
      return { problem: `Invalid --endian: ${endian}\n` };
    }
    if (compression !== undefined && !isCompression(compression)) {
      return { problem: `Invalid --compression: ${compression}\n` };
    }
    return {
      parsed: {
        command,
        file,
        options: {
          ...(endian === undefined ? {} : { endian }),
          ...(compression === undefined ? {} : { compression }),
        },
      },
    };
  } catch (error) {
    return { problem: `${error instanceof Error ? error.message : String(error)}\n` };
  }
}

async function load(io: Io, file: string): Promise<Uint8Array | undefined> {
  try {
    return await io.readFile(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`${file}: cannot read (${message})\n`);
    return undefined;
  }
}

export async function run(args: readonly string[], io: Io): Promise<number> {
  const result = parse(args);
  if ("help" in result) {
    io.out(USAGE);
    return 0;
  }
  if ("problem" in result) {
    io.err(result.problem + USAGE);
    return 2;
  }
  const { command, file, options } = result.parsed;
  const bytes = await load(io, file);
  if (bytes === undefined) return 1;
  const loaded = await read(bytes, options);
  if (!loaded.ok) {
    io.err(`${file}: ${formatError(loaded.error)}\n`);
    return 1;
  }
  const document = loaded.value;
  if (command === "check") {
    io.out(`${file}: ok (${document.endian}, ${document.compression})\n`);
    return 0;
  }
  if (command === "infer") {
    io.out(inferModule(document.codec, exportName(file)));
    return 0;
  }
  const text = stringify(document);
  if (!text.ok) {
    io.err(`${file}: ${formatError(text.error)}\n`);
    return 1;
  }
  io.out(`${text.value}\n`);
  return 0;
}
