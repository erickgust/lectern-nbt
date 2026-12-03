import { parseArgs } from "node:util";
import { printCodec, read, stringify } from "../index.js";
import { convert } from "./convert.js";
import type { Target } from "./convert.js";
import { formatError, load } from "./io.js";
import type { Io } from "./io.js";
import type { Codec, Compression, Endian, ReadOptions } from "../index.js";

export const USAGE = `Usage: lectern-nbt <command> <file> [options]
       lectern-nbt convert <input> <output> [options]

Commands:
  infer    Print a TypeScript codec for the file
  snbt     Print the file as SNBT
  check    Check that the file is valid NBT
  convert  Write the file in another format. A .snbt input or output is SNBT text

Reading options:
  --endian big|little|little-varint
  --compression gzip|zlib|deflate-raw|none
  --nameless                The root has no name

Writing options (convert):
  --to-endian big|little|little-varint
  --to-compression gzip|zlib|deflate-raw|none
  --to-nameless             Write the root without a name

  --space <0-10>            Indent SNBT output (snbt, convert)
`;

const COMMANDS = ["infer", "snbt", "check", "convert"] as const;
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
    `export const ${name} = ${printCodec(codec)};\n` +
    `export type ${name} = Infer<typeof ${name}>;\n`
  );
}

interface Parsed {
  readonly command: Command;
  readonly file: string;
  readonly output: string | undefined;
  readonly options: ReadOptions;
  readonly target: Target;
  readonly space: number;
}

type Parse = { readonly help: true } | { readonly parsed: Parsed } | { readonly problem: string };

interface Flags {
  readonly endian?: string | undefined;
  readonly compression?: string | undefined;
  readonly nameless?: boolean | undefined;
  readonly "to-endian"?: string | undefined;
  readonly "to-compression"?: string | undefined;
  readonly "to-nameless"?: boolean | undefined;
  readonly space?: string | undefined;
}

function optionsOf(values: Flags): ReadOptions | string {
  const { endian, compression } = values;
  if (endian !== undefined && !isEndian(endian)) return `Invalid --endian: ${endian}\n`;
  if (compression !== undefined && !isCompression(compression)) {
    return `Invalid --compression: ${compression}\n`;
  }
  return {
    ...(endian === undefined ? {} : { endian }),
    ...(compression === undefined ? {} : { compression }),
    ...(values.nameless === true ? { nameless: true } : {}),
  };
}

function targetOf(values: Flags, command: Command): Target | string {
  const { "to-endian": endian, "to-compression": compression } = values;
  if (endian !== undefined && !isEndian(endian)) return `Invalid --to-endian: ${endian}\n`;
  if (compression !== undefined && !isCompression(compression)) {
    return `Invalid --to-compression: ${compression}\n`;
  }
  const nameless = values["to-nameless"] === true;
  if (command !== "convert" && (endian !== undefined || compression !== undefined || nameless)) {
    return "Writing options only apply to convert\n";
  }
  return {
    ...(endian === undefined ? {} : { endian }),
    ...(compression === undefined ? {} : { compression }),
    nameless,
  };
}

function spaceOf(value: string | undefined): number | string {
  if (value === undefined) return 0;
  const space = /^\d+$/u.test(value) ? Number(value) : Number.NaN;
  return space <= 10 ? space : `Invalid --space: ${value}\n`;
}

function parse(args: readonly string[]): Parse {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        endian: { type: "string" },
        compression: { type: "string" },
        nameless: { type: "boolean" },
        "to-endian": { type: "string" },
        "to-compression": { type: "string" },
        "to-nameless": { type: "boolean" },
        space: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) return { help: true };
    const [command, file] = positionals;
    if (command === undefined || file === undefined) return { problem: "" };
    if (!isCommand(command)) return { problem: `Unknown command: ${command}\n` };
    if (positionals.length !== (command === "convert" ? 3 : 2)) return { problem: "" };
    const options = optionsOf(values);
    if (typeof options === "string") return { problem: options };
    const target = targetOf(values, command);
    if (typeof target === "string") return { problem: target };
    const space = spaceOf(values.space);
    if (typeof space === "string") return { problem: space };
    return {
      parsed: {
        command,
        file,
        output: positionals[2],
        options,
        target,
        space,
      },
    };
  } catch (error) {
    return { problem: `${error instanceof Error ? error.message : String(error)}\n` };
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
  const { command, file, output, options, target, space } = result.parsed;
  if (command === "convert") {
    if (output === undefined) return 2;
    return convert(io, { file, output, options, target, space });
  }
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
  const text = stringify(document, { space });
  if (!text.ok) {
    io.err(`${file}: ${formatError(text.error)}\n`);
    return 1;
  }
  io.out(`${text.value}\n`);
  return 0;
}
