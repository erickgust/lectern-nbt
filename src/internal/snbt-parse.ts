import type { Codec, NbtValue } from "../codec.js";
import { MAX_DEPTH } from "./checks.js";
import { TAG_NAMES } from "./tags.js";
import { toBrand, type Byte } from "./brand.js";
import {
  BYTE,
  BYTE_ARRAY,
  EMPTY_LIST,
  INT_ARRAY,
  LONG_ARRAY,
  STRING,
  createInference,
} from "./infer.js";
import { SnbtFailure, numberOf } from "./snbt-number.js";

export { SnbtFailure };

export interface SnbtTree {
  readonly root: NbtValue;
  readonly codec: Codec;
}

const TOKEN = /[0-9A-Za-z_.+-]*/uy;
const SPACE = /[ \t\n\r]*/uy;
const PLAIN_DOUBLE = /[^"\\]*/uy;
const PLAIN_SINGLE = /[^'\\]*/uy;
const NUMBER_START = /^[-+.0-9]/u;
const HEX = /^[0-9A-Fa-f]+$/u;

const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ["\\", "\\"],
  ['"', '"'],
  ["'", "'"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["s", " "],
  ["t", "\t"],
]);
const HEX_ESCAPES: ReadonlyMap<string, number> = new Map([
  ["x", 2],
  ["u", 4],
  ["U", 8],
]);

function arrayElementTag(prefix: string): number {
  if (prefix === "B") return 1;
  return prefix === "I" ? 3 : 4;
}

export function parseSnbt(text: string): SnbtTree {
  const inference = createInference(text.length);
  const path: (string | number)[] = [];
  let pos = 0;
  let depth = 0;
  let codec: Codec = EMPTY_LIST;

  function syntax(offset: number): never {
    throw new SnbtFailure({ kind: "InvalidSnbt", offset, path: [...path] });
  }

  function tooDeep(offset: number): never {
    throw new SnbtFailure({ kind: "TooDeep", offset, path: [...path] });
  }

  function mismatch(expected: number, found: number, offset: number): never {
    throw new SnbtFailure({
      kind: "TagMismatch",
      expected: TAG_NAMES[expected]!,
      found: TAG_NAMES[found]!,
      offset,
      path: [...path],
    });
  }

  function space(): void {
    const code = text.charCodeAt(pos);
    if (code !== 32 && code !== 9 && code !== 10 && code !== 13) return;
    SPACE.lastIndex = pos;
    pos += SPACE.exec(text)![0].length;
  }

  function token(): string {
    TOKEN.lastIndex = pos;
    return TOKEN.exec(text)![0];
  }

  function expect(char: string): void {
    if (text[pos] !== char) syntax(pos);
    pos++;
  }

  function escape(): string {
    const start = pos;
    const marker = text[pos + 1] ?? "";
    pos += 2;
    const simple = SIMPLE_ESCAPES.get(marker);
    if (simple !== undefined) return simple;
    const length = HEX_ESCAPES.get(marker);
    if (length === undefined) syntax(start);
    const digits = text.slice(pos, pos + length);
    const point = Number.parseInt(digits, 16);
    if (digits.length !== length || !HEX.test(digits) || point > 0x10ffff) syntax(start);
    pos += length;
    return String.fromCodePoint(point);
  }

  function quoted(): string {
    const quote = text[pos]!;
    const plain = quote === '"' ? PLAIN_DOUBLE : PLAIN_SINGLE;
    pos++;
    let result = "";
    for (;;) {
      plain.lastIndex = pos;
      const chunk = plain.exec(text)![0];
      result += chunk;
      pos += chunk.length;
      const char = text[pos];
      if (char === undefined) syntax(text.length);
      if (char === quote) {
        pos++;
        return result;
      }
      result += escape();
    }
  }

  function key(): string {
    const first = text[pos];
    if (first === '"' || first === "'") return quoted();
    const name = token();
    if (name.length === 0) syntax(pos);
    pos += name.length;
    return name;
  }

  function literal(): NbtValue {
    const start = pos;
    const word = token();
    if (word.length === 0) syntax(pos);
    pos += word.length;
    if (word === "true" || word === "false") {
      codec = BYTE;
      return toBrand<Byte>(word === "true" ? 1 : 0);
    }
    if (!NUMBER_START.test(word)) {
      codec = STRING;
      return word;
    }
    const number = numberOf(word, start, path);
    codec = number.codec;
    return number.value;
  }

  function value(): NbtValue {
    const first = text[pos];
    if (first === "{") return compound();
    if (first === "[") return listOrArray();
    if (first === '"' || first === "'") {
      const result = quoted();
      codec = STRING;
      return result;
    }
    return literal();
  }

  function compound(): NbtValue {
    if (++depth > MAX_DEPTH) tooDeep(pos);
    pos++;
    const result: Record<string, NbtValue> = {};
    let shape = inference.root;
    for (;;) {
      space();
      if (text[pos] === "}") {
        pos++;
        break;
      }
      const keyStart = pos;
      const name = key();
      space();
      expect(":");
      space();
      if (Object.hasOwn(result, name)) {
        path.push(name);
        throw new SnbtFailure({ kind: "DuplicateKey", offset: keyStart, path: [...path] });
      }
      path.push(name);
      const item = value();
      path.pop();
      if (name === "__proto__") {
        Object.defineProperty(result, name, {
          value: item,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        result[name] = item;
      }
      shape = inference.find(shape, name, codec, false) ?? inference.add(shape, name, codec, false);
      space();
      if (text[pos] === ",") {
        pos++;
      } else if (text[pos] === "}") {
        pos++;
        break;
      } else {
        syntax(pos);
      }
    }
    depth--;
    codec = inference.compoundOf(shape);
    return result;
  }

  function elements(close: string, accept: (start: number) => void): void {
    let index = 0;
    for (;;) {
      space();
      if (text[pos] === close) {
        pos++;
        return;
      }
      const start = pos;
      path.push(index++);
      accept(start);
      path.pop();
      space();
      if (text[pos] === ",") {
        pos++;
      } else if (text[pos] === close) {
        pos++;
        return;
      } else {
        syntax(pos);
      }
    }
  }

  function listOrArray(): NbtValue {
    const prefix = text[pos + 1];
    if ((prefix === "B" || prefix === "I" || prefix === "L") && text[pos + 2] === ";") {
      return typedArray(prefix);
    }
    return list();
  }

  function list(): NbtValue {
    if (++depth > MAX_DEPTH) tooDeep(pos);
    pos++;
    const items: NbtValue[] = [];
    const codecs: Codec[] = [];
    elements("]", (start) => {
      const item = value();
      const first = codecs[0];
      if (first !== undefined && codec.tag !== first.tag) mismatch(first.tag, codec.tag, start);
      items.push(item);
      codecs.push(codec);
    });
    depth--;
    codec = codecs.length === 0 ? EMPTY_LIST : inference.listOfEach(codecs);
    return items;
  }

  function typedArray(prefix: string): NbtValue {
    const expected = arrayElementTag(prefix);
    pos += 3;
    const numbers: number[] = [];
    const longs: bigint[] = [];
    elements("]", (start) => {
      const item = value();
      if (codec.tag !== expected) mismatch(expected, codec.tag, start);
      if (typeof item === "number") numbers.push(item);
      if (typeof item === "bigint") longs.push(item);
    });
    if (prefix === "B") {
      codec = BYTE_ARRAY;
      return Int8Array.from(numbers);
    }
    if (prefix === "I") {
      codec = INT_ARRAY;
      return Int32Array.from(numbers);
    }
    codec = LONG_ARRAY;
    return BigInt64Array.from(longs);
  }

  space();
  const root = value();
  space();
  if (pos < text.length) syntax(pos);
  return { root, codec };
}
