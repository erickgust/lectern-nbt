# lectern-nbt

A TypeScript library for reading and writing Minecraft's NBT format. **Schemas are values; data is plain.**

- **Codecs are plain data.** A codec describes the tags of a file. It survives `structuredClone` and `JSON.stringify`, so it can cross a worker boundary with the data.
- **Data is plain JS.** Compounds are objects, lists are arrays, and arrays are typed arrays. Numbers are branded (`Byte`, `Int`, `Float`, …), so TypeScript catches a plain `20` where a `Float` belongs.
- **Errors are values.** Every operation that can fail on data returns a `Result` with a `kind` and a `path`, such as `{ kind: "UnexpectedEnd", offset: 14, path: ["Pos", 0] }`. Only the number and array constructors throw, and only on values your code chose.
- **No dependencies.** It runs on Node 22+, Bun, Deno and browsers. ESM only, with TypeScript types included.

It is not a drop-in replacement for NBTify or prismarine-nbt. See [Compared with other libraries](#compared-with-other-libraries).

```sh
npm install lectern-nbt
```

## Contents

- [Read a file](#read-a-file)
- [Describe the shape with a codec](#describe-the-shape-with-a-codec)
- [Edit and write back](#edit-and-write-back)
- [Handle errors](#handle-errors)
- [Other tasks](#other-tasks): SNBT, validating values, checking bytes, network NBT
- [Command line](#command-line)
- [API](#api), [Errors](#errors), [Limitations](#limitations)
- [Performance](#performance)
- [Compared with other libraries](#compared-with-other-libraries)
- [Roadmap](#roadmap)

## Read a file

`read` takes a `Uint8Array` (Node's `Buffer` is one), an `ArrayBuffer` or a `Blob` (a browser `File` is one). It detects gzip, zlib or no compression, the byte order (big-endian, little-endian or Bedrock varint) and the 8-byte header of a Bedrock `level.dat`. Pass `compression: "deflate-raw"` for raw deflate, which has no header to detect, and `endian: "little-varint"` for a very small varint file, which can pass for big-endian.

```ts
import { readFile } from "node:fs/promises";
import { formatError, read } from "lectern-nbt";

const file = await read(await readFile("level.dat"));
if (!file.ok) throw new Error(formatError(file.error));

const { name, root, codec, endian, compression } = file.value;
```

`root` holds the data, `name` the root tag's name (`undefined` for a nameless root), and `codec` the shape of the data. `endian` and `compression` record how the file was stored, so `write` can put it back the same way.

## Describe the shape with a codec

Without a codec, `root` is a loose `NbtValue`. With one, `read` checks the data against it and `root` is fully typed:

```ts
import { byte, compound, double, float, int, list, optional, read, string } from "lectern-nbt";
import type { Infer } from "lectern-nbt";

const Item = compound({ id: string, Count: byte, Slot: optional(byte) });
const Player = compound({
  Name: string,
  Health: float,
  XpLevel: int,
  Pos: list(double),
  Inventory: list(Item),
});
type Player = Infer<typeof Player>;

const file = await read(bytes, Player);
if (file.ok) console.log(file.value.root.Inventory[0]?.id);
```

Builders: `compound`, `list`, `optional`, `strict`, `extend`, and the leaves `byte`, `short`, `int`, `long`, `float`, `double`, `string`, `byteArray`, `intArray` and `longArray`. `long` values are `bigint`, and the array leaves are `Int8Array`, `Int32Array` and `BigInt64Array`. Keys the codec doesn't mention are kept in `root` and added to the returned `codec`, so writing back loses nothing. Wrap a compound in `strict` to reject them instead.

For a large file, let the library write the codec: decode a sample without one, print the inferred codec as TypeScript, and paste it into your project, for example to mark keys `optional`.

```ts
import { decode, printCodec } from "lectern-nbt";

const doc = decode(bytes);
if (doc.ok) console.log(printCodec(doc.value.codec));
```

## Edit and write back

Number leaves double as checked constructors: `int(5)`, `float(20)`, `long(5n)`, `double.of(0, 70, 0)`. Array leaves check every element: `intArray(1, 2, 3)`, `intArray.from(iterable)`. `int(7.5)` is a compile error and `byte(300)` throws a `RangeError`.

```ts
import { writeFile } from "node:fs/promises";
import { byte, double, extend, float, formatError, int, read, write } from "lectern-nbt";

const file = await read(bytes, Player);
if (!file.ok) throw new Error(formatError(file.error));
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

`write` uses the file's own codec, byte order and compression, and puts back the Bedrock header if the file had one. Only little-endian files get a header: `write` ignores `storageVersion` for the other byte orders. A new key needs `extend`, or `write` returns an `UnknownKey` error. `Health: 20` is a compile error, because a plain number isn't a `Float`.

## Handle errors

Each function's error type holds exactly the kinds it can return, so an exhaustive `switch` on `error.kind` lists only cases that can happen. Every error has a `path` to the tag that failed. `formatError` writes any error as one line, such as `TagMismatch at Pos[0]: expected float, found double (offset 14)`. See [Errors](#errors) for every kind.

## Other tasks

### SNBT

SNBT is the text form of NBT, as in `{Count:1b,id:"minecraft:stone"}`. `parse` reads it into a root and its codec, like `decode`, and follows `decode`'s rules when given a codec. `stringify` writes compact SNBT with keys in codec order, from a document or a file as is. Pass `{ space: 2 }` to indent it, as with `JSON.stringify`.

```ts
import { encode, parse, stringify } from "lectern-nbt";

const item = parse('{id:"minecraft:stone",Count:64b}', Item);
if (item.ok) encode({ ...item.value, name: "", endian: "big" });
const text = stringify(file.value, { space: 2 });
```

### Validate values from elsewhere

Data from a worker, a form or a plugin is `unknown`. `validate(event.data, Player)` checks it with the same rules `encode` uses and narrows its type.

### Check bytes without decoding

`check(bytes, Player)` reports the same error `decode` would, without building any values. It is 4× to 60× faster than `decode`, depending on the file. It takes uncompressed bytes, so call `decompress` first for a gzip or zlib file.

### Network NBT and several roots

Java network NBT (1.20.2+) has no root name. Pass `nameless: true` to `decode` or `read`: `read` can't detect it, but still detects gzip and zlib and reads big-endian unless you pass `endian`. `encode` and `write` write a nameless root when `name` is `undefined`.

`decodeFirst` decodes the root at the start of the bytes and returns how many bytes it read, for NBT inside a packet or Bedrock LevelDB values that hold several roots:

```ts
import { decodeFirst, formatError, type NbtDocument } from "lectern-nbt";

const roots: NbtDocument[] = [];
for (let at = 0; at < levelDbValue.length;) {
  const next = decodeFirst(levelDbValue.subarray(at), { endian: "little" });
  if (!next.ok) throw new Error(formatError(next.error));
  roots.push(next.value.doc);
  at += next.value.length;
}
```

## Command line

```sh
npx lectern-nbt infer level.dat > level.ts
npx lectern-nbt snbt level.dat --space 2
npx lectern-nbt check level.dat
npx lectern-nbt convert level.dat level.le.dat --to-endian little
npx lectern-nbt convert item.snbt item.nbt --to-compression gzip
```

`infer` writes a TypeScript module with the codec and its `Infer` type, `snbt` prints the file as SNBT, and `check` says whether it is valid NBT. `convert` writes the file again with `--to-endian`, `--to-compression` or `--to-nameless`, keeping the input's format otherwise. A `.snbt` path is read or written as SNBT, and SNBT input becomes big-endian, uncompressed NBT with an empty root name. The input format is detected. Override it with `--endian big|little|little-varint`, `--compression gzip|zlib|deflate-raw|none` or `--nameless`. The command needs Node 22+.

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

| kind                                                                          | When                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UnexpectedEnd`, `BadTag`, `NegativeLength`, `TrailingBytes`, `InvalidString` | The bytes aren't valid NBT. `decodeFirst` never returns `TrailingBytes`.                                                                                                                                                                                                                                                   |
| `InvalidSnbt`                                                                 | The text isn't valid SNBT. `offset` is the index in the text.                                                                                                                                                                                                                                                              |
| `DuplicateKey`                                                                | A compound repeats a key.                                                                                                                                                                                                                                                                                                  |
| `TagMismatch`                                                                 | The data disagrees with the codec, or an SNBT list or array mixes types. Includes `expected` and `found`.                                                                                                                                                                                                                  |
| `MissingKey`, `UnknownKey`                                                    | A required key is absent, or a key isn't in the codec (on encode, or under `strict`).                                                                                                                                                                                                                                      |
| `TooDeep`                                                                     | Nesting goes past 512 levels.                                                                                                                                                                                                                                                                                              |
| `InvalidVarint`                                                               | A varint is longer than its field allows (5 bytes for a 32-bit value, 10 for a 64-bit one), or doesn't fit it.                                                                                                                                                                                                             |
| `OutOfRange`, `StringTooLong`                                                 | A number or string can't be written, an SNBT number doesn't fit its type, or `stringify` meets a NaN or infinite float or double. A string is too long past 65,535 bytes, or 4,294,967,295 in varint mode. `validate` always uses the 65,535-byte limit. `OutOfRange` includes `expected` and the `value` that didn't fit. |
| `UnknownFormat`, `CompressionFailed`                                          | The file isn't recognised, or decompression failed.                                                                                                                                                                                                                                                                        |
| `TooLarge`                                                                    | Decompressing would produce more than `maxSize` bytes: 256 MiB unless set, and `Infinity` turns the limit off.                                                                                                                                                                                                             |
| `BlobUnreadable`                                                              | `read` couldn't read the bytes of a `Blob`, for example a `File` deleted from disk.                                                                                                                                                                                                                                        |

Errors `parse` finds by checking against a codec have no `offset`.

### Limitations

- Writing directly into a decoded typed array wraps out-of-range values silently, because TypeScript has no read-only typed arrays.
- A float or double `NaN` may lose its payload bits in a round trip.
- `maxSize` limits the decompressed bytes, not memory. Decoding a crafted file can take over 100 times its decompressed size, so set `maxSize` to a few MiB for files you don't trust.
- Round trips are byte-exact when the compounds in a list share key order and empty lists are End-typed, which is how Minecraft writes files. The data is always equal, but a list element whose keys were in another order comes back in the merged codec's order.
- `parse` accepts the classic SNBT grammar plus the 1.21.5 string escapes. It rejects hex, binary and underscore numbers, signedness suffixes like `1ub`, `bool()` and `uuid()`, `\N{...}` escapes, and lists of mixed types.
- `stringify` can't write NaN or infinite floats and doubles.
- `printCodec` can't keep the order of integer-like keys (`"0"`, `"12"`), because JavaScript orders them numerically in object literals.
- `validate`, `encode`, `write` and `stringify` read compound fields as ordinary properties. A getter or Proxy that throws makes them throw, or makes `write` reject. Pass them plain objects.

## Performance

Node 26.13, uncompressed synthetic fixtures from `bench/fixtures`, against NBTify 2.2.0 and prismarine-nbt 2.8.0. Run `bun run bench`, `bun run bench:memory` and `bun run bench:size`.

Decode / encode time per call, measured with mitata:

| File             | lectern-nbt    | NBTify        | prismarine-nbt |
| ---------------- | -------------- | ------------- | -------------- |
| entities, 527 KB | 2.4 / 1.3 ms   | 5.7 / 3.3 ms  | 4.6 / 3.5 ms   |
| chunks, 305 KB   | 0.10 / 0.15 ms | 1.6 / 0.37 ms | 1.1 / 0.47 ms  |
| strings, 157 KB  | 0.88 / 0.59 ms | 1.0 / 1.3 ms  | 1.1 / 1.4 ms   |

The chunks file is mostly long arrays, which lectern-nbt reads as typed arrays straight from the bytes. The strings file is one compound with 5,000 keys.

Memory retained by the decoded result, codec included, and as a multiple of the file size:

| File     | lectern-nbt    | NBTify         | prismarine-nbt |
| -------- | -------------- | -------------- | -------------- |
| entities | 1.6 MB (3.1×)  | 3.2 MB (6.1×)  | 3.7 MB (7.1×)  |
| chunks   | 0.32 MB (1.1×) | 0.33 MB (1.1×) | 2.5 MB (8.5×)  |
| strings  | 0.63 MB (4.1×) | 0.50 MB (3.3×) | 0.70 MB (4.6×) |

On the strings file, the inferred codec holds an entry per key. Decoding with a codec avoids building one.

What a web app ships, by what it imports, minified with rolldown 1.2.19 and gzipped. CI fails when one goes over its budget in `bench/size.ts`:

| Imports                                        | Minified | Gzipped |
| ---------------------------------------------- | -------- | ------- |
| everything                                     | 32.9 kB  | 11.7 kB |
| `read`                                         | 14.6 kB  | 5.5 kB  |
| `read`, `write`                                | 19.7 kB  | 7.2 kB  |
| `read`, `write`, codec builders, `formatError` | 21.7 kB  | 7.9 kB  |
| `decode`                                       | 11.0 kB  | 4.3 kB  |
| `check`                                        | 7.2 kB   | 3.1 kB  |
| `parse`, `stringify`                           | 21.9 kB  | 8.1 kB  |

## Compared with other libraries

All three libraries read and write Java and Bedrock NBT, Bedrock network (varint) NBT and nameless roots, handle gzip and zlib, detect the format, and ignore trailing bytes after the root. Where they differ:

| Feature                           | lectern-nbt | NBTify 2.2 | prismarine-nbt 2.8 |
| --------------------------------- | ----------- | ---------- | ------------------ |
| Typed schemas (codecs)            | ✓           | ✗          | ✗                  |
| Errors as values, with a path     | ✓           | ✗          | ✗                  |
| Structure check without decoding  | ✓           | ✗          | ✗                  |
| Validate values before writing    | ✓           | ✗          | ✗                  |
| Generate TypeScript from a file   | ✓           | ✗          | ✗                  |
| Limit on decompressed size        | ✓           | ✗          | ✗                  |
| SNBT parse and stringify          | ✓           | ✓          | ✗                  |
| Raw deflate                       | ✓           | ✓          | ✗                  |
| Bedrock `level.dat` header        | ✓           | ✓          | read only          |
| Browsers without a bundler setup  | ✓           | ✓          | ✗                  |
| ProtoDef types for packet parsers | ✗           | ✗          | ✓                  |
| Deep equality helper              | ✗           | ✗          | ✓                  |
| CommonJS                          | ✗           | ✗          | ✓                  |

Pick prismarine-nbt for packet parsing in a ProtoDef-based protocol stack.

## Roadmap

- Region files (`.mca`)
- `pick`: a schema-guided read that skips unrequested fields (fast, lossy, not writable back)
- `oneOf` codec, for fields whose tag changed across Minecraft versions
