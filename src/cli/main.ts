#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";
import { run } from "./run.js";

process.exitCode = await run(process.argv.slice(2), {
  readFile: (path) => readFile(path),
  out: (text) => {
    process.stdout.write(text);
  },
  err: (text) => {
    process.stderr.write(text);
  },
});
