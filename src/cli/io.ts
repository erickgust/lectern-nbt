export interface Io {
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

interface FailedRead {
  readonly kind: string;
  readonly path: readonly (string | number)[];
  readonly offset?: number | undefined;
}

export function formatError(error: FailedRead): string {
  const where = error.path.length === 0 ? "" : ` at ${error.path.join(".")}`;
  const offset = error.offset === undefined ? "" : ` (offset ${error.offset})`;
  return `${error.kind}${where}${offset}`;
}

export async function load(io: Io, file: string): Promise<Uint8Array | undefined> {
  try {
    return await io.readFile(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`${file}: cannot read (${message})\n`);
    return undefined;
  }
}
