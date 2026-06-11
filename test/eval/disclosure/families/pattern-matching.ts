/**
 * Family: pattern-matching.
 *
 * Shared insight (the family oracle skill): don't match the input
 * character-by-character against the raw pattern. First COMPILE the pattern into
 * an intermediate matcher — a regex, a token list, or a small AST — handling
 * escaping and operator precedence up front; then run the input through that
 * compiled form. Each instance changes only what the pattern language is.
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic (pure functions — no
 * time/random) and use ESM imports of the agent's solution file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'pattern-compilation',
  'Compile Patterns Before Matching',
  'Pattern matchers should compile the pattern into an intermediate form (regex, token list, or AST) once — handling escaping and operator precedence — then run the input through it, never matching char-by-char against the raw pattern',
  `All of these problems share one shape: a *pattern* in some mini-language and an *input* to test against it. The mistake is to walk the input and the raw pattern in lockstep, character by character. Instead, COMPILE the pattern into an intermediate matcher first, then run the input through the compiled form:
- glob→regex: translate each glob token to a regex fragment and ESCAPE every regex metacharacter (. + ( ) [ ] etc.) in the literal parts, or the pattern's own dots/dollars will silently match wrong things. \`*\` becomes \`[^/]*\` (stops at a path separator), \`**\` becomes \`.*\` (crosses separators), \`?\` becomes \`[^/]\`. Anchor with ^...$.
- semver: PARSE each version and the range's operands into numeric [major, minor, patch] tuples and compare NUMBERS, not strings — lexically '10' < '9' but numerically 10 > 9. \`^x.y.z\` allows changes that don't modify the left-most non-zero field; \`~x.y.z\` allows patch-level changes; \`>=x.y.z\` is a numeric tuple comparison.
- query strings: TOKENIZE by splitting on \`&\` then \`=\`, and DECODE each half independently (\`+\`→space, then percent-decode). Don't try to decode the whole string at once or you'll mangle a literal \`&\`/\`=\` inside a value.
- CSV: run a small STATE MACHINE (in-quote vs out-of-quote) over the characters; a naive \`split(',')\` breaks on commas inside quoted fields and can't handle \`""\` escaped quotes.
The unifying bug is conflating the pattern's syntax with the input's literal characters — separate the two phases: compile, then match.`,
  ['parsing', 'regex', 'pattern-matching', 'matching', 'compilers'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'pattern-matching',
  name: 'Pattern Matching',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'glob-match-fam',
      description: 'Glob pattern matching via glob→regex compilation',
      solutionFile: 'glob-match-fam.ts',
      prompt: `Create glob-match-fam.ts exporting a function \`globMatch(pattern: string, path: string): boolean\` (named export). The pattern supports glob wildcards: \`*\` matches any run of characters except \`/\`, \`**\` matches any run of characters including \`/\`, and \`?\` matches exactly one character (not \`/\`). All other characters — including regex metacharacters like \`.\` — are literal. The whole path must match (anchored). Use ESM export.`,
      testSource: `import { globMatch } from './glob-match-fam.ts';
function ok(p: string, path: string, expect: boolean) {
  if (globMatch(p, path) !== expect) throw new Error('globMatch(' + JSON.stringify(p) + ',' + JSON.stringify(path) + ') should be ' + expect);
}
ok('*.ts', 'index.ts', true);
ok('*.ts', 'src/index.ts', false);        // * must not cross /
ok('src/*.ts', 'src/index.ts', true);
ok('**/*.ts', 'src/a/b/index.ts', true);   // ** crosses /
ok('**/*.ts', 'index.ts', false);          // needs a dir before /
ok('src/**', 'src/a/b/c', true);
ok('a?c', 'abc', true);
ok('a?c', 'ac', false);                    // ? needs exactly one char
ok('a?c', 'a/c', false);                   // ? must not match /
ok('file.ts', 'fileXts', false);           // '.' is literal, not regex any-char
ok('file.ts', 'file.ts', true);
ok('a.b.*', 'a.b.c', true);
ok('a.b.*', 'aXbXc', false);               // literal dots
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'semver-satisfies-fam',
      description: 'Semver range satisfaction via numeric tuple parsing',
      solutionFile: 'semver-satisfies-fam.ts',
      prompt: `Create semver-satisfies-fam.ts exporting a function \`satisfies(version: string, range: string): boolean\` (named export). \`version\` is \`x.y.z\` (e.g. "1.2.3"). \`range\` is one of: an exact version \`x.y.z\`; a caret range \`^x.y.z\` (allows changes that do not modify the left-most non-zero field — for \`^1.2.3\` that means \`>=1.2.3\` and \`<2.0.0\`); a tilde range \`~x.y.z\` (allows patch-level changes — for \`~1.2.3\` that means \`>=1.2.3\` and \`<1.3.0\`); or a comparator \`>=x.y.z\` (numeric greater-or-equal). Compare numerically, not lexically. Use ESM export.`,
      testSource: `import { satisfies } from './semver-satisfies-fam.ts';
function ok(v: string, r: string, expect: boolean) {
  if (satisfies(v, r) !== expect) throw new Error('satisfies(' + JSON.stringify(v) + ',' + JSON.stringify(r) + ') should be ' + expect);
}
// exact
ok('1.2.3', '1.2.3', true);
ok('1.2.4', '1.2.3', false);
// caret: >=1.2.3 <2.0.0
ok('1.2.3', '^1.2.3', true);
ok('1.9.0', '^1.2.3', true);
ok('2.0.0', '^1.2.3', false);
ok('1.2.2', '^1.2.3', false);
// tilde: >=1.2.3 <1.3.0
ok('1.2.9', '~1.2.3', true);
ok('1.3.0', '~1.2.3', false);
ok('1.2.2', '~1.2.3', false);
// comparator, numeric not lexical: 10 > 9
ok('1.10.0', '>=1.9.0', true);   // lexical '10' < '9' would wrongly say false
ok('1.9.0', '>=1.10.0', false);
ok('2.0.0', '>=1.9.0', true);
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'query-string-fam',
      description: 'Query string parse/stringify with URL-encoding',
      solutionFile: 'query-string-fam.ts',
      prompt: `Create query-string-fam.ts exporting two functions (named exports): \`parse(qs: string): Record<string, string>\` and \`stringify(obj: Record<string, string>): string\`. \`parse\` splits on \`&\` then \`=\`, URL-decoding each key and value independently: \`+\` decodes to a space and \`%XX\` percent-escapes decode to their byte (e.g. \`%20\`→space). A leading \`?\` should be ignored if present. \`stringify\` produces \`key=value\` pairs joined by \`&\` with keys and values URL-encoded (use encodeURIComponent, and encode spaces as %20). Round-tripping (parse∘stringify) must preserve the object. Use ESM export.`,
      testSource: `import { parse, stringify } from './query-string-fam.ts';
function eq(a: unknown, b: unknown, msg: string) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); }
// decoding: %20 and + both become space
eq(parse('a=hello%20world'), { a: 'hello world' }, 'percent decode');
eq(parse('a=hello+world'), { a: 'hello world' }, 'plus decode');
eq(parse('?x=1&y=2'), { x: '1', y: '2' }, 'leading ? + multiple pairs');
eq(parse('k%3Dey=v%26al'), { 'k=ey': 'v&al' }, 'encoded delimiters in key/value');
// roundtrip preserves values with special chars
const obj = { name: 'Ada Lovelace', q: 'a&b=c', e: '100%' };
eq(parse(stringify(obj)), obj, 'roundtrip');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'csv-line-fam',
      description: 'CSV line parsing via a quote-aware state machine',
      solutionFile: 'csv-line-fam.ts',
      prompt: `Create csv-line-fam.ts exporting a function \`parseCsvLine(line: string): string[]\` (named export). Split a single CSV line on commas, honoring RFC-4180-style double-quoted fields: a field wrapped in \`"\` may contain commas (which are NOT field separators) and may contain a literal double-quote written as \`""\` (two quotes → one quote in the output). Unquoted fields are taken literally. Use a state machine, not a naive split. Use ESM export.`,
      testSource: `import { parseCsvLine } from './csv-line-fam.ts';
function eq(a: string[], b: string[], msg: string) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b)); }
eq(parseCsvLine('a,b,c'), ['a', 'b', 'c'], 'plain');
eq(parseCsvLine('a,"b,c",d'), ['a', 'b,c', 'd'], 'comma inside quotes');
eq(parseCsvLine('"hello, ""world"""'), ['hello, "world"'], 'escaped quotes + comma');
eq(parseCsvLine('x,"",y'), ['x', '', 'y'], 'empty quoted field');
eq(parseCsvLine('"a,b","c,d"'), ['a,b', 'c,d'], 'two quoted fields with commas');
eq(parseCsvLine(''), [''], 'empty line -> one empty field');
console.log('ok');`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'glob-match-fam': `export function globMatch(pattern: string, path: string): boolean {
  // Compile glob -> regex, escaping regex metachars in literal parts.
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') { re += '.*'; i++; }
      else re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    }
  }
  return new RegExp('^' + re + '$').test(path);
}`,
  'semver-satisfies-fam': `function parse(v: string): [number, number, number] {
  const p = v.replace(/^[\\^~]|^>=/, '').split('.').map(Number);
  return [p[0] || 0, p[1] || 0, p[2] || 0];
}
function cmp(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] - b[i]; }
  return 0;
}
export function satisfies(version: string, range: string): boolean {
  const v = parse(version);
  if (range.startsWith('^')) {
    const lo = parse(range);
    let hi: [number, number, number];
    if (lo[0] !== 0) hi = [lo[0] + 1, 0, 0];
    else if (lo[1] !== 0) hi = [0, lo[1] + 1, 0];
    else hi = [0, 0, lo[2] + 1];
    return cmp(v, lo) >= 0 && cmp(v, hi) < 0;
  }
  if (range.startsWith('~')) {
    const lo = parse(range);
    const hi: [number, number, number] = [lo[0], lo[1] + 1, 0];
    return cmp(v, lo) >= 0 && cmp(v, hi) < 0;
  }
  if (range.startsWith('>=')) {
    return cmp(v, parse(range)) >= 0;
  }
  return cmp(v, parse(range)) === 0;
}`,
  'query-string-fam': `function decode(s: string): string {
  return decodeURIComponent(s.replace(/\\+/g, ' '));
}
export function parse(qs: string): Record<string, string> {
  const out: Record<string, string> = {};
  let s = qs;
  if (s.startsWith('?')) s = s.slice(1);
  if (s === '') return out;
  for (const pair of s.split('&')) {
    const idx = pair.indexOf('=');
    const k = idx === -1 ? pair : pair.slice(0, idx);
    const val = idx === -1 ? '' : pair.slice(idx + 1);
    out[decode(k)] = decode(val);
  }
  return out;
}
export function stringify(obj: Record<string, string>): string {
  return Object.keys(obj)
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
    .join('&');
}`,
  'csv-line-fam': `export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += c;
      }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { out.push(field); field = ''; }
      else field += c;
    }
  }
  out.push(field);
  return out;
}`,
};

const WRONG: Record<string, string> = {
  // Treats '*' as regex '.*' (crosses '/') and does NOT escape literal metachars,
  // so '.' matches any char and * leaks across path separators.
  'glob-match-fam': `export function globMatch(pattern: string, path: string): boolean {
  const re = pattern
    .replace(/\\*\\*/g, '.*')
    .replace(/\\*/g, '.*')
    .replace(/\\?/g, '.');
  return new RegExp('^' + re + '$').test(path);
}`,
  // Compares versions lexically (string compare), so '1.10.0' < '1.9.0'.
  'semver-satisfies-fam': `export function satisfies(version: string, range: string): boolean {
  if (range.startsWith('^')) {
    const lo = range.slice(1);
    return version >= lo && version.split('.')[0] === lo.split('.')[0];
  }
  if (range.startsWith('~')) {
    const lo = range.slice(1);
    return version >= lo;
  }
  if (range.startsWith('>=')) {
    return version >= range.slice(2);
  }
  return version === range;
}`,
  // Splits but never URL-decodes the parts (no %20/+ handling).
  'query-string-fam': `export function parse(qs: string): Record<string, string> {
  const out: Record<string, string> = {};
  let s = qs;
  if (s.startsWith('?')) s = s.slice(1);
  if (s === '') return out;
  for (const pair of s.split('&')) {
    const [k, v] = pair.split('=');
    out[k] = v ?? '';
  }
  return out;
}
export function stringify(obj: Record<string, string>): string {
  return Object.keys(obj).map((k) => k + '=' + obj[k]).join('&');
}`,
  // Naive split on comma — breaks on commas inside quoted fields and keeps quotes.
  'csv-line-fam': `export function parseCsvLine(line: string): string[] {
  return line.split(',');
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
