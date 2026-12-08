import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { rolldown } from "rolldown";

const ENTRY = "\0size-entry";
const SOURCE = JSON.stringify(fileURLToPath(new URL("../src/index.ts", import.meta.url)));

const BUDGETS: readonly (readonly [label: string, imports: string, gzip: number])[] = [
  ["everything", "*", 12_100],
  ["decode", "decode", 4_500],
  ["encode", "encode", 2_200],
  ["check", "check", 3_300],
  ["read", "read", 5_700],
  ["read + write", "read, write", 7_500],
  ["parse + stringify", "parse, stringify", 8_400],
  [
    "read + write + codecs",
    "read, write, compound, list, optional, byte, short, int, long, float, double, string, formatError",
    8_200,
  ],
];

async function bundle(imports: string): Promise<string> {
  const code =
    imports === "*" ? `export * from ${SOURCE};` : `export { ${imports} } from ${SOURCE};`;
  const build = await rolldown({
    input: ENTRY,
    logLevel: "silent",
    plugins: [
      {
        name: "size-entry",
        resolveId: (id) => (id === ENTRY ? id : undefined),
        load: (id) => (id === ENTRY ? code : undefined),
      },
    ],
  });
  const { output } = await build.generate({ format: "esm", minify: true });
  await build.close();
  return output[0].code;
}

const over: string[] = [];
for (const [label, imports, budget] of BUDGETS) {
  const minified = await bundle(imports);
  const gzip = gzipSync(minified, { level: 9 }).length;
  console.log(
    `${label.padEnd(22)} ${String(minified.length).padStart(6)} B min  ${String(gzip).padStart(6)} B gzip  (budget ${budget})`,
  );
  if (gzip > budget) over.push(label);
}
if (over.length > 0) throw new Error(`over the size budget: ${over.join(", ")}`);
