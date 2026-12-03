import type { NbtError, Path } from "./result.js";

const PLAIN_KEY = /^[^\s.[\]"]+$/u;

function step(part: string | number, index: number): string {
  if (typeof part === "number") return `[${part}]`;
  if (!PLAIN_KEY.test(part)) return `[${JSON.stringify(part)}]`;
  return index === 0 ? part : `.${part}`;
}

const pathText = (path: Path): string => path.map((part, index) => step(part, index)).join("");

function details(error: NbtError): string {
  if (error.kind === "TagMismatch") return `: expected ${error.expected}, found ${error.found}`;
  if (error.kind === "OutOfRange")
    return `: expected ${error.expected}, got ${String(error.value)}`;
  return "";
}

export function formatError(error: NbtError): string {
  const at = error.path.length === 0 ? "" : ` at ${pathText(error.path)}`;
  const offset = error.offset === undefined ? "" : ` (offset ${error.offset})`;
  return `${error.kind}${at}${details(error)}${offset}`;
}
