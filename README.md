# lectern-nbt

A TypeScript library for reading and writing Minecraft's NBT format. **Schemas are values; data is plain.**

- **Codecs are plain data.** A codec describes the tags of a file. It survives `structuredClone` and `JSON.stringify`, so it can cross a worker boundary with the data.
- **Data is plain JS.** Compounds are objects, lists are arrays, and arrays are typed arrays. Numbers are branded (`Byte`, `Int`, `Float`, …), so TypeScript catches a plain `20` where a `Float` belongs.
- **Errors are values.** Every operation that can fail on data returns a `Result` with a `kind` and a `path`, such as `{ kind: "UnexpectedEnd", offset: 14, path: ["Pos", 0] }`. Only the number constructors throw, and only on values your code chose.
- **No dependencies.** It runs on Node 22+, Bun, Deno and browsers, using `DataView`, `TextDecoder` and `DecompressionStream`.

This is not a drop-in replacement for NBTify or prismarine-nbt. See [Compared with other libraries](#compared-with-other-libraries).

## Install

```sh
npm install lectern-nbt
```

ESM only. TypeScript types are included.

## Usage

### Read a file

`read` takes the bytes of a file as a `Uint8Array` (Node's `Buffer` is one), an `ArrayBuffer` or a `Blob`. It detects gzip, zlib or no compression, big-endian, little-endian or Bedrock varint (network) byte order, and the 8-byte header of a Bedrock `level.dat`. Raw deflate has no header to detect, so pass `compression: "deflate-raw"` for it. Detection can mistake a very small varint file for big-endian, so pass `endian: "little-varint"` when you know the format.

```ts
import { readFile } from "node:fs/promises";
import { formatError, read } from "lectern-nbt";

const file = await read(await readFile("level.dat"));
if (!file.ok) throw new Error(formatError(file.error));

const { name, root, codec, endian, compression } = file.value;
```

In a browser, pass what `fetch` or a file input gives you:

```ts
const file = await read(await (await fetch("level.dat")).arrayBuffer());
```

A `File` from `<input type="file">` is a `Blob`, so `read(input.files[0])` works too.

`root` holds the data, `name` the root tag's name (`undefined` for a nameless root), and `codec` the shape of the data. `endian` and `compression` record how the file was stored, so `write` can put it back the same way.

### Describe the shape with a codec

Without a codec, `root` is a loose `NbtValue`. With one, `read` checks the data against it and `root` is fully typed:

```ts
import {
  byte,
  compound,
  double,
  float,
  int,
  list,
  long,
  optional,
  read,
  string,
} from "lectern-nbt";
import type { Infer } from "lectern-nbt";

const Item = compound({ id: string, Count: byte, Slot: optional(byte) });
const Player = compound({
  Name: string,
  Health: float,
  XpLevel: int,
  Pos: list(double),
  Inventory: list(Item),
  LastPlayed: long,
});
type Player = Infer<typeof Player>;

const file = await read(bytes, Player);
if (file.ok) console.log(file.value.root.Inventory[0]?.id);
```

Builders: `compound`, `list`, `optional`, `strict` (extra keys become an error), `extend`, and the leaves `byte`, `short`, `int`, `long`, `float`, `double`, `string`, `byteArray`, `intArray` and `longArray`. Keys the codec doesn't mention are kept in `root` and added to the returned `codec`, so writing back loses nothing. Wrap a compound in `strict` to reject them instead.

`long` values are `bigint`. Byte, int and long arrays are `Int8Array`, `Int32Array` and `BigInt64Array`.

### Generate a codec from a file

Writing a codec by hand for a large file is tedious. Decode a sample without one and print the codec that was inferred:

```ts
import { decode, printCodec } from "lectern-nbt";

const doc = decode(bytes);
if (doc.ok) console.log(printCodec(doc.value.codec));
```

`printCodec` returns TypeScript source you can paste into your project and edit, for example to mark keys `optional`.

### Use it from the command line

```sh
npx lectern-nbt infer level.dat > level.ts
npx lectern-nbt snbt level.dat --space 2
npx lectern-nbt check level.dat
npx lectern-nbt convert level.dat level.le.dat --to-endian little
npx lectern-nbt convert item.snbt item.nbt --to-compression gzip
```

`infer` writes a TypeScript module with the codec and its `Infer` type. `snbt` prints the file as SNBT, indented by `--space`. `check` reads the file and says whether it is valid NBT. `convert` writes the file again with `--to-endian`, `--to-compression` or `--to-nameless`. A path ending in `.snbt` is read or written as SNBT text. Anything not given keeps the input's format. SNBT input becomes big-endian, uncompressed NBT with an empty root name.

The format is detected. Pass `--endian big|little|little-varint` or `--compression gzip|zlib|deflate-raw|none` to override it, and `--nameless` for NBT without a root name.

The command needs Node 22+. The library itself stays dependency-free and browser-ready.

### Edit and write back

Number leaves double as checked constructors: `int(5)`, `float(20)`, `long(5n)`, `double.of(0, 70, 0)`. `int(7.5)` is a compile error and `byte(300)` throws a `RangeError`. The array leaves build typed arrays with every element checked: `intArray(1, 2, 3)` and `intArray.from(iterable)`.

```ts
import { byte, double, extend, float, int, write } from "lectern-nbt";

const file = await read(bytes, Player);
if (!file.ok) throw new Error(file.error.kind);
const { root, codec } = file.value;

const saved = await write({
  ...file.value,
  root: {
    ...root,
    Health: float(20),
    XpLevel: int(root.XpLevel + 1),
    Pos: double.of(0, 70, 0),
    Glowing: byte(1),
  },
  codec: extend(codec, { Glowing: byte }),
});
if (saved.ok) await writeFile("level.dat", saved.value);
```

`write` encodes with the file's own codec, byte order and compression, and puts back the Bedrock header if the file had one. A new key needs `extend`: without it, `write` returns an `UnknownKey` error for `Glowing`. `Health: 20` is a compile error, because a plain number isn't a `Float`.

### Handle errors

Each function's error type holds exactly the kinds it can return, so an exhaustive `switch` lists only cases that can happen. Every error has a `path` to the tag that failed:

```ts
import { formatError, read } from "lectern-nbt";

const file = await read(bytes, Player);
if (!file.ok) {
  const { error } = file;
  switch (error.kind) {
    case "MissingKey":
      console.error(`This isn't a player file: ${formatError(error)}`);
      break;
    default:
      console.error(formatError(error));
  }
}
```

`formatError` writes any error as one line, such as `TagMismatch at Pos[0]: expected float, found double (offset 14)`: the kind, the path with list indexes in brackets, `expected` and `found` (or the `value` that is out of range), and the `offset` when there is one.

### Validate values from elsewhere

Data that arrives from a worker, a form or a plugin is `unknown`. `validate` checks it against a codec with the same rules `encode` uses, and narrows the type:

```ts
import { validate } from "lectern-nbt";

const player = validate(event.data, Player);
if (player.ok) console.log(player.value.Name);
```

### Read and write SNBT

SNBT is the text form of NBT, as in `{Count:1b,id:"minecraft:stone"}`. `parse` reads it into a root and its codec, the same pair `decode` gives. With a codec, it follows `decode`'s rules. `stringify` writes compact SNBT, with keys in codec order, and takes a document or a file as is. Pass `{ space: 2 }` to indent it, as with `JSON.stringify`:

```ts
import { encode, parse, stringify } from "lectern-nbt";

const tree = parse('{Name:"Steve",Health:20f,XpLevel:3,Inventory:[]}');
const item = parse('{id:"minecraft:stone",Count:64b}', Item);

const text = stringify(file.value);
const pretty = stringify(file.value, { space: 2 });
if (tree.ok) {
  const bytes = encode({ ...tree.value, name: "", endian: "big" });
}
```

### Check bytes without decoding

`check` walks the bytes and reports the same error `decode` would, without building any values. It is 4× to 60× faster than `decode`, depending on the file:

```ts
import { check, decompress } from "lectern-nbt";

const raw = await decompress(bytes, "gzip");
if (raw.ok && check(raw.value, Player).ok) console.log("valid player file");
```

### Decode network NBT and several roots

Java network NBT (1.20.2+) has no root name, so pass `nameless: true`. `encode` writes no name when `name` is `undefined`. `detect` can't recognise nameless NBT, so pass `nameless: true` to `read` as well. It still detects gzip and zlib, and reads big-endian unless you pass `endian`. `write` writes a nameless root when `name` is `undefined`.

`decodeFirst` decodes the root at the start of the bytes and returns how many bytes it read, for NBT inside a packet or Bedrock LevelDB values that hold several roots.

```ts
import { decode, decodeFirst, type NbtDocument } from "lectern-nbt";

const item = decode(packetNbt, { nameless: true });

const roots: NbtDocument[] = [];
for (let at = 0; at < levelDbValue.length;) {
  const next = decodeFirst(levelDbValue.subarray(at), { endian: "little" });
  if (!next.ok) throw new Error(next.error.kind);
  roots.push(next.value.doc);
  at += next.value.length;
}
```

## API

| Function                                                                        | What it does                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read(data, codec?, { compression?, endian?, nameless?, maxSize? })`            | Detect, decompress and decode a whole file from a `Uint8Array`, `ArrayBuffer` or `Blob`. Async.                                                                                                                                          |
| `write(file)`                                                                   | Encode and compress a file with its own codec, byte order and compression. Async.                                                                                                                                                        |
| `decode(bytes, codec?, { endian?, nameless? })`                                 | Decode uncompressed bytes. Without a codec, infers one.                                                                                                                                                                                  |
| `decodeFirst(bytes, codec?, { endian?, nameless? })`                            | Decode the root at the start of the bytes. Returns the document and how many bytes it read.                                                                                                                                              |
| `encode(doc)`                                                                   | Encode a document with `doc.codec` and `doc.endian`.                                                                                                                                                                                     |
| `check(bytes, codec?, { endian?, nameless? })`                                  | Check the structure without building values. Returns the same error as `decode`.                                                                                                                                                         |
| `validate(value, codec)`                                                        | Check a value you don't control against a codec, with `encode`'s rules.                                                                                                                                                                  |
| `detect(bytes)`                                                                 | Find the compression, and for uncompressed bytes the byte order and `storageVersion`, from the first bytes. For gzip and zlib it reports only the compression, because it doesn't decompress. `read` finds the rest after decompressing. |
| `compress(bytes, compression)` / `decompress(bytes, compression, { maxSize? })` | gzip, zlib, raw deflate (`"deflate-raw"`) or `"none"`. Async.                                                                                                                                                                            |
| `parse(text, codec?)`                                                           | Parse SNBT into a root and its codec. With a codec, follows `decode`'s rules.                                                                                                                                                            |
| `stringify({ root, codec }, { space? })`                                        | Write SNBT, compact unless `space` is set. Takes a document or file as is.                                                                                                                                                               |
| `printCodec(codec)`                                                             | Print a codec as TypeScript source.                                                                                                                                                                                                      |
| `formatError(error)`                                                            | Write any error as one line of text.                                                                                                                                                                                                     |

`decode` and `encode` work on uncompressed NBT. Changing `endian` on a document converts it between Java (`"big"`), Bedrock (`"little"`) and Bedrock network (`"little-varint"`) byte order. In `"little-varint"`, ints, longs and every length are varints.

### Errors

`decode`, `decodeFirst`, `check`, `encode`, `validate`, `parse`, `stringify`, `detect`, `printCodec` and `formatError` never throw, and `read`, `write`, `compress` and `decompress` never reject.

| kind                                                                          | When                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UnexpectedEnd`, `BadTag`, `NegativeLength`, `TrailingBytes`, `InvalidString` | The bytes aren't valid NBT. `decodeFirst` never returns `TrailingBytes`.                                                                                                                                                                                 |
| `InvalidSnbt`                                                                 | The text isn't valid SNBT. `offset` is the index in the text.                                                                                                                                                                                            |
| `DuplicateKey`                                                                | A compound repeats a key.                                                                                                                                                                                                                                |
| `TagMismatch`                                                                 | The data disagrees with the codec, or an SNBT list or array mixes types. Includes `expected` and `found`.                                                                                                                                                |
| `MissingKey`, `UnknownKey`                                                    | A required key is absent, or a key isn't in the codec (on encode, or under `strict`).                                                                                                                                                                    |
| `TooDeep`                                                                     | Nesting goes past 512 levels.                                                                                                                                                                                                                            |
| `InvalidVarint`                                                               | A varint is longer than its field allows (5 bytes for a 32-bit value, 10 for a 64-bit one), or doesn't fit it.                                                                                                                                           |
| `OutOfRange`, `StringTooLong`                                                 | A number or string can't be written, an SNBT number doesn't fit its type, or `stringify` meets a NaN or infinite float or double. A string is too long past 65,535 bytes, or 4,294,967,295 in varint mode. `validate` always uses the 65,535-byte limit. |
| `UnknownFormat`, `CompressionFailed`                                          | The file isn't recognised, or decompression failed.                                                                                                                                                                                                      |
| `TooLarge`                                                                    | Decompressing would produce more than `maxSize` bytes: 256 MiB unless set, and `Infinity` turns the limit off.                                                                                                                                           |
| `BlobUnreadable`                                                              | `read` couldn't read the bytes of a `Blob`, for example a `File` deleted from disk.                                                                                                                                                                      |

Errors `parse` finds by checking against a codec have no `offset`.

### Limitations

- Writing directly into a decoded typed array wraps out-of-range values silently, because TypeScript has no read-only typed arrays.
- A float or double `NaN` may lose its payload bits in a round trip.
- Round trips are byte-exact when the compounds in a list share key order and empty lists are End-typed, which is how Minecraft writes files. The data is always equal, but a list element whose keys were in another order comes back in the merged codec's order.
- `parse` accepts the classic SNBT grammar plus the 1.21.5 string escapes. It rejects hex, binary and underscore numbers, signedness suffixes like `1ub`, `bool()` and `uuid()`, `\N{...}` escapes, and lists of mixed types.
- `stringify` can't write NaN or infinite floats and doubles.
- `printCodec` can't keep the order of integer-like keys (`"0"`, `"12"`), because JavaScript orders them numerically in object literals.
- `validate`, `encode`, `write` and `stringify` read compound fields as ordinary properties. A getter or Proxy that throws makes them throw, or makes `write` reject. Pass them plain objects.

## Benchmarks

Node 26.13, uncompressed synthetic fixtures from `bench/fixtures`, average time per call measured with mitata. NBTify 2.2.0 and prismarine-nbt 2.8.0 run on the same files. Run them with `bun run bench` and `bun run bench:memory`.

### Speed

Decode / encode time per call:

| File             | lectern-nbt    | NBTify        | prismarine-nbt |
| ---------------- | -------------- | ------------- | -------------- |
| entities, 527 KB | 2.4 / 1.3 ms   | 5.7 / 3.3 ms  | 4.6 / 3.5 ms   |
| chunks, 305 KB   | 0.10 / 0.15 ms | 1.6 / 0.37 ms | 1.1 / 0.47 ms  |
| strings, 157 KB  | 0.88 / 0.59 ms | 1.0 / 1.3 ms  | 1.1 / 1.4 ms   |

lectern-nbt decodes the entities file 2.3× faster than NBTify and 1.9× faster than prismarine-nbt. The chunks file is mostly long arrays, which lectern-nbt reads as typed arrays straight from the bytes: 17× faster than NBTify. The strings file, one compound with 5,000 keys, is 1.2× faster than NBTify.

lectern-nbt encodes 2.1× to 3.2× faster than either.

### Memory

Heap and array buffer memory retained by the decoded result, as a multiple of the file size, codec included:

| File     | lectern-nbt    | NBTify         | prismarine-nbt |
| -------- | -------------- | -------------- | -------------- |
| entities | 1.6 MB (3.1×)  | 3.2 MB (6.1×)  | 3.7 MB (7.1×)  |
| chunks   | 0.32 MB (1.1×) | 0.33 MB (1.1×) | 2.5 MB (8.5×)  |
| strings  | 0.63 MB (4.1×) | 0.50 MB (3.3×) | 0.70 MB (4.6×) |

lectern-nbt keeps half the memory of the others on the entities file. On the strings file it keeps more than NBTify, because the inferred codec holds an entry per key. Decoding with a codec avoids building one.

### Bundle size

What a web app ships, by what it imports. Minified with rolldown 1.2.19 and gzipped:

| Imports                                        | Minified | Gzipped |
| ---------------------------------------------- | -------- | ------- |
| everything                                     | 32.6 kB  | 11.7 kB |
| `read`                                         | 17.0 kB  | 6.4 kB  |
| `read`, `write`                                | 22.1 kB  | 8.1 kB  |
| `read`, `write`, codec builders, `formatError` | 24.1 kB  | 8.8 kB  |
| `decode`                                       | 13.9 kB  | 5.4 kB  |
| `check`                                        | 7.2 kB   | 3.1 kB  |
| `parse`, `stringify`                           | 24.9 kB  | 9.2 kB  |

`bun run bench:size` prints these numbers, and CI fails when one goes over its budget in `bench/size.ts`.

## Compared with other libraries

lectern-nbt is built around codecs, typed results and plain values. NBTify and prismarine-nbt cover more of the wire formats Minecraft uses.

| Feature                                       | lectern-nbt | NBTify 2.2 | prismarine-nbt 2.8 |
| --------------------------------------------- | ----------- | ---------- | ------------------ |
| Java big-endian and Bedrock little-endian NBT | ✓           | ✓          | ✓                  |
| Detect compression and byte order             | ✓           | ✓          | ✓                  |
| gzip and zlib                                 | ✓           | ✓          | ✓                  |
| Raw deflate                                   | ✓           | ✓          | ✗                  |
| Bedrock `level.dat` header                    | ✓           | ✓          | read only          |
| Bedrock network NBT (varints)                 | ✓           | ✓          | ✓                  |
| Nameless root (Java network NBT, 1.20.2+)     | ✓           | ✓          | ✓                  |
| SNBT parse and stringify                      | ✓           | ✓          | ✗                  |
| Ignore trailing bytes after the root          | ✓           | ✓          | ✓                  |
| ProtoDef types for packet parsers             | ✗           | ✗          | ✓                  |
| Deep equality helper                          | ✗           | ✗          | ✓                  |
| Browsers without a bundler setup              | ✓           | ✓          | ✗                  |
| CommonJS                                      | ✗           | ✗          | ✓                  |
| Typed schemas (codecs)                        | ✓           | ✗          | ✗                  |
| Errors as values, with a path                 | ✓           | ✗          | ✗                  |
| Structure check without decoding              | ✓           | ✗          | ✗                  |
| Validate values before writing                | ✓           | ✗          | ✗                  |
| Generate TypeScript from a file               | ✓           | ✗          | ✗                  |
| Limit on decompressed size                    | ✓           | ✗          | ✗                  |

Pick prismarine-nbt for packet parsing in a ProtoDef-based protocol stack.

## Roadmap

- [x] SNBT parse / stringify
- [x] Varint (network) NBT
- [x] Nameless root (Java network NBT, 1.20.2+)
- [x] LevelDB values: several roots back to back (Bedrock chunk data)
- [ ] Region files (.mca)
- [ ] pick: schema-guided read that skips unrequested fields (fast, lossy, not writable back)
- [ ] oneOf codec (fields whose tag changed across Minecraft versions)
- [x] CLI: `lectern-nbt infer level.dat > level.ts`
