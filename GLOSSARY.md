# Glossary

**Tag**: the type of an NBT value, written in the bytes as an id from 0 (`end`) to 12 (`longArray`). Every fact about a tag id, such as its name and its sizes, lives in `src/internal/tags.ts`.

**Leaf**: a tag that holds no other tags: every tag except `end`, `list` and `compound`. A leaf's name is also the name of its exported codec builder, so `printCodec` prints `int` for an int codec.

**Format**: how an NBT file is stored on disk: its compression, its byte order (endian), whether it has a Bedrock header and whether its root is nameless.

**Format resolution**: turning a file's bytes and the caller's options into a format and the decompressed NBT payload. Detection fills in whatever the options leave open. `read` resolves the whole format. `detect` is the synchronous first step, and it stops before decompressing.

**Bedrock header**: the 8 bytes before a Bedrock `level.dat`: a little-endian `storageVersion` int and then the payload length. Only little-endian files have one.

**Nameless root**: a root tag with no name, as in Java network NBT. Format resolution can't detect the byte order of a nameless root, so it uses the `endian` option or `big`.
