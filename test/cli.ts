import { readFileSync } from "node:fs";
import { run } from "../src/cli/run.js";

export interface Outcome {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

export const fixtureBytes = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));

export async function cli(
  args: readonly string[],
  files: Record<string, Uint8Array> = {},
  written: Record<string, Uint8Array> = {},
): Promise<Outcome> {
  let out = "";
  let err = "";
  const code = await run(args, {
    readFile: (path) => {
      const inMemory = files[path];
      if (inMemory !== undefined) return Promise.resolve(inMemory);
      try {
        return Promise.resolve(fixtureBytes(path));
      } catch {
        return Promise.reject(new Error("not found"));
      }
    },
    writeFile: (path, bytes) => {
      if (path.startsWith("denied/")) return Promise.reject(new Error("denied"));
      written[path] = bytes;
      return Promise.resolve();
    },
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}
