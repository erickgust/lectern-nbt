export interface Io {
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly writeFile: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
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
