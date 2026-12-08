# Glossary

**Format**: how an NBT file is stored on disk: its compression, its byte order (endian), whether it has a Bedrock header and whether its root is nameless.

**Format resolution**: turning a file's bytes and the caller's options into a format and the decompressed NBT payload. Detection fills in whatever the options leave open. `read` resolves the whole format. `detect` is the synchronous first step, and it stops before decompressing.

**Bedrock header**: the 8 bytes before a Bedrock `level.dat`: a little-endian `storageVersion` int and then the payload length. Only little-endian files have one.

**Nameless root**: a root tag with no name, as in Java network NBT. Format resolution can't detect the byte order of a nameless root, so it uses the `endian` option or `big`.
