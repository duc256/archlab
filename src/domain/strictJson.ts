/**
 * Strict JSON ingestion. JSON.parse silently keeps the last duplicate key and maps 1e999 to
 * Infinity; both are forbidden by the shared contract, so documents are parsed here instead.
 */
export const MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_DEPTH = 64;

export class StrictJsonError extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(`${message} (at character ${offset})`);
    this.name = 'StrictJsonError';
    this.offset = offset;
  }
}

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t',
};

export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    // Each half of a surrogate pair counts 2, giving 4 bytes per pair.
    bytes += code < 0x80 ? 1 : code < 0x800 || (code >= 0xd800 && code <= 0xdfff) ? 2 : 3;
  }
  return bytes;
}

class Parser {
  private readonly text: string;
  private pos = 0;

  constructor(text: string) {
    this.text = text;
  }

  parseDocument(): unknown {
    this.skipWhitespace();
    const value = this.parseValue(1);
    this.skipWhitespace();
    if (this.pos < this.text.length) this.fail('Unexpected content after the JSON document');
    return value;
  }

  private fail(message: string, at = this.pos): never {
    throw new StrictJsonError(message, at);
  }

  private skipWhitespace(): void {
    for (;;) {
      const c = this.text.charCodeAt(this.pos);
      if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) return;
      this.pos += 1;
    }
  }

  private parseValue(depth: number): unknown {
    const c = this.text[this.pos];
    if (c === '{' || c === '[') {
      if (depth > MAX_DEPTH) this.fail(`Nesting deeper than ${MAX_DEPTH} levels`);
      return c === '{' ? this.parseObject(depth) : this.parseArray(depth);
    }
    if (c === '"') return this.parseString();
    if (c === 't') return this.parseLiteral('true', true);
    if (c === 'f') return this.parseLiteral('false', false);
    if (c === 'n') return this.parseLiteral('null', null);
    if (c === undefined) this.fail('Unexpected end of input');
    return this.parseNumber();
  }

  private parseLiteral<T>(word: string, value: T): T {
    if (!this.text.startsWith(word, this.pos)) this.fail('Invalid JSON value');
    this.pos += word.length;
    return value;
  }

  private parseNumber(): number {
    NUMBER.lastIndex = this.pos;
    const match = NUMBER.exec(this.text);
    if (match === null) this.fail('Invalid JSON value');
    const value = Number(match[0]);
    if (!Number.isFinite(value)) this.fail('Number is outside the finite range');
    this.pos += match[0].length;
    return value;
  }

  private parseString(): string {
    const start = this.pos;
    this.pos += 1;
    let out = '';
    let runStart = this.pos;
    for (;;) {
      const c = this.text[this.pos];
      if (c === undefined) this.fail('Unterminated string', start);
      if (c === '"') {
        out += this.text.slice(runStart, this.pos);
        this.pos += 1;
        break;
      }
      if (c === '\\') {
        out += this.text.slice(runStart, this.pos) + this.parseEscape();
        runStart = this.pos;
      } else if (c < ' ') {
        this.fail('Unescaped control character in string');
      } else {
        this.pos += 1;
      }
    }
    if (LONE_SURROGATE.test(out)) this.fail('Unpaired surrogate in string', start);
    return out;
  }

  private parseEscape(): string {
    const kind = this.text[this.pos + 1] ?? '';
    if (kind === 'u') {
      const hex = this.text.slice(this.pos + 2, this.pos + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('Invalid unicode escape');
      this.pos += 6;
      return String.fromCharCode(parseInt(hex, 16));
    }
    const decoded = Object.hasOwn(ESCAPES, kind) ? ESCAPES[kind] : undefined;
    if (decoded === undefined) this.fail('Invalid escape sequence');
    this.pos += 2;
    return decoded;
  }

  private parseArray(depth: number): unknown[] {
    const out: unknown[] = [];
    this.pos += 1;
    this.skipWhitespace();
    if (this.text[this.pos] === ']') {
      this.pos += 1;
      return out;
    }
    for (;;) {
      this.skipWhitespace();
      out.push(this.parseValue(depth + 1));
      this.skipWhitespace();
      const c = this.text[this.pos];
      if (c !== ',' && c !== ']') this.fail("Expected ',' or ']'");
      this.pos += 1;
      if (c === ']') return out;
    }
  }

  private parseObject(depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.pos += 1;
    this.skipWhitespace();
    if (this.text[this.pos] === '}') {
      this.pos += 1;
      return out;
    }
    for (;;) {
      this.skipWhitespace();
      const keyStart = this.pos;
      if (this.text[this.pos] !== '"') this.fail('Expected a quoted object key');
      const key = this.parseString();
      if (Object.hasOwn(out, key)) this.fail(`Duplicate object key ${JSON.stringify(key)}`, keyStart);
      this.skipWhitespace();
      if (this.text[this.pos] !== ':') this.fail("Expected ':'");
      this.pos += 1;
      this.skipWhitespace();
      // defineProperty keeps "__proto__" an ordinary own key instead of mutating the prototype.
      Object.defineProperty(out, key, {
        value: this.parseValue(depth + 1),
        enumerable: true,
        configurable: true,
        writable: true,
      });
      this.skipWhitespace();
      const c = this.text[this.pos];
      if (c !== ',' && c !== '}') this.fail("Expected ',' or '}'");
      this.pos += 1;
      if (c === '}') return out;
    }
  }
}

export function parseStrictJson(text: string): unknown {
  if (text.length > MAX_INPUT_BYTES || utf8Length(text) > MAX_INPUT_BYTES) {
    throw new StrictJsonError(`Input is larger than ${MAX_INPUT_BYTES} bytes`, 0);
  }
  return new Parser(text).parseDocument();
}
