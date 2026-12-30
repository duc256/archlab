import { describe, expect, it } from 'vitest';
import { MAX_INPUT_BYTES, parseStrictJson } from '../../src/domain/strictJson.ts';
import { read } from './helpers.ts';

describe('strict JSON', () => {
  it.each([
    'examples/baseline.json', 'examples/import/synthetic-measured.json', 'contracts/result.schema.json',
    'contracts/fixtures/workload-vectors.json', 'models/illustrative.json',
  ])('agrees with JSON.parse on %s', (path) => {
    expect(parseStrictJson(read(path))).toEqual(JSON.parse(read(path)));
  });

  it.each(['0', '-0', '1.5e-3', '1E+2', '""', '"\\u00e9\\n\\/\\ud83d\\ude00"', '[]', '{}', ' [1 , {"a":null}] ', 'true'])(
    'accepts %s', (text) => { expect(parseStrictJson(text)).toEqual(JSON.parse(text)); });

  it.each([
    ['duplicate key', '{"a":1,"a":1}', /Duplicate/],
    ['duplicate key after decoding', '{"a":1,"\\u0061":2}', /Duplicate/],
    ['nested duplicate key', '{"x":[{"b":1,"\\u0062":2}]}', /Duplicate/],
    ['duplicate __proto__', '{"__proto__":1,"__proto__":2}', /Duplicate/],
    ['trailing document', '{} {}', /after the JSON/],
    ['trailing text', '1 x', /after the JSON/],
    ['overflow', '[1e999]', /finite/],
    ['negative overflow', '-1e999', /finite/],
    ['NaN', 'NaN', /Invalid/],
    ['Infinity', 'Infinity', /Invalid/],
    ['leading zero', '01', /after the JSON/],
    ['plus sign', '+1', /Invalid/],
    ['bare fraction', '.5', /Invalid/],
    ['trailing comma in object', '{"a":1,}', /quoted/],
    ['trailing comma in array', '[1,]', /Invalid/],
    ['comment', '/*x*/1', /Invalid/],
    ['single quotes', "'a'", /Invalid/],
    ['control character', '"a\nb"', /control/],
    ['bad escape', '"\\x41"', /escape/],
    ['inherited name as escape', '"\\constructor"', /escape/],
    ['bad unicode escape', '"\\u12g4"', /escape/],
    ['lone surrogate', '"\\ud800"', /surrogate/],
    ['unterminated string', '"abc', /Unterminated/],
    ['empty input', '  ', /end of input/],
    ['byte order mark', '\ufeff{}', /Invalid/],
    ['non-JSON whitespace', '\u00a01', /Invalid/],
  ])('rejects %s', (_name, text, message) => { expect(() => parseStrictJson(text)).toThrow(message); });

  it('bounds nesting before recursing', () => {
    expect(() => parseStrictJson('['.repeat(64) + ']'.repeat(64))).not.toThrow();
    expect(() => parseStrictJson('['.repeat(65) + ']'.repeat(65))).toThrow(/64/);
    expect(() => parseStrictJson('{"a":'.repeat(400_000))).toThrow(/64/);
  });
  it('bounds size in bytes, not characters', () => {
    expect(() => parseStrictJson(`"${'a'.repeat(MAX_INPUT_BYTES - 2)}"`)).not.toThrow();
    expect(() => parseStrictJson(`"${'a'.repeat(MAX_INPUT_BYTES - 1)}"`)).toThrow(/larger/);
    expect(() => parseStrictJson(`"${'é'.repeat(MAX_INPUT_BYTES / 2)}"`)).toThrow(/larger/);
  });
  it('keeps __proto__ as data without touching prototypes', () => {
    const value = parseStrictJson('{"__proto__":{"polluted":true}}') as object;
    expect(Object.hasOwn(value, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect('polluted' in {}).toBe(false);
  });
});
