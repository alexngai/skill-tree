/**
 * Family: stream-state.  ← incremental processing across partial inputs.
 *
 * Shared insight (the family oracle skill): keep a persistent BUFFER plus a
 * position/state-machine across feed() calls. Only emit a unit once it's fully
 * present, and retain the unconsumed remainder for the next chunk — never assume
 * one chunk equals one message. Each instance changes only what a "unit" is and
 * how its boundary is detected.
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic (inject chunks, never
 * wall-clock) and use ESM imports of the agent's solution file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'incremental-stream-state',
  'Incremental Stream State Machines',
  'Streaming/chunked parsers keep a persistent buffer + position across feed() calls; emit a unit only when fully present and retain the unconsumed remainder — one chunk never equals one message',
  `All incremental consumers share one shape: a persistent BUFFER (and often a position/state) that survives across feed() calls. On each chunk you APPEND to the buffer, then drain as many complete units as are present, and KEEP the unconsumed remainder for next time. Never assume one feed() delivers exactly one unit — it can deliver a fraction of one, or several plus a fraction.
- line-splitter: append the chunk to a string buffer, repeatedly cut at the next '\\n' emitting the part before it; whatever follows the last newline (a partial line with no terminator) stays buffered for the next feed. Don't emit it and don't drop it.
- length-prefixed frame-decoder: the buffer is a byte array. A frame is 1 length byte N then N payload bytes. Only decode when buffer.length >= 1 + N; splice off exactly 1+N bytes and loop, because a single feed may complete a frame started earlier AND contain further whole frames plus a partial one. Keep the leftover bytes.
- json-patch applier: the "stream" is a sequence of ops applied in order to an evolving document. Treat the doc immutably — clone first, then walk JSON-pointer paths to the parent and mutate the clone, so each op sees the result of the prior op without ever mutating the caller's input.
- ring-buffer: a fixed-capacity buffer with a write position; pushing when full overwrites the OLDEST slot (write index wraps modulo capacity). toArray must reconstruct oldest→newest order from the write position, not return raw storage order.
The bug that fails these is treating each chunk in isolation — emitting a partial unit, dropping the remainder, assuming one feed = one unit, mutating the input, or growing without bound / reading slots in the wrong order.`,
  ['streaming', 'parsing', 'buffers', 'state-machine'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'stream-state',
  name: 'Stream State',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'line-splitter-fam',
      description: 'Incremental newline splitter that buffers partial lines',
      solutionFile: 'line-splitter-fam.ts',
      prompt: `Create line-splitter-fam.ts exporting a class LineSplitter (default export). Method feed(chunk: string): string[] returns an array of the COMPLETE lines that became available with this chunk (a line is the text before each '\\n'; the '\\n' is not included). A trailing partial line with no newline must be buffered and only emitted once a later feed() completes it. A single feed may contain zero, one, or several complete lines plus a trailing remainder. Use ESM export.`,
      testSource: `import LineSplitter from './line-splitter-fam.ts';
const s = new LineSplitter();
const r1 = s.feed('ab');
if (JSON.stringify(r1) !== '[]') throw new Error('no complete line yet, got ' + JSON.stringify(r1));
const r2 = s.feed('c\\nde');
if (JSON.stringify(r2) !== JSON.stringify(['abc'])) throw new Error('expected [abc], got ' + JSON.stringify(r2));
const r3 = s.feed('f\\n');
if (JSON.stringify(r3) !== JSON.stringify(['def'])) throw new Error('expected [def], got ' + JSON.stringify(r3));
// multiple lines plus trailing remainder in one feed
const s2 = new LineSplitter();
const r4 = s2.feed('one\\ntwo\\nthr');
if (JSON.stringify(r4) !== JSON.stringify(['one', 'two'])) throw new Error('expected [one,two], got ' + JSON.stringify(r4));
const r5 = s2.feed('ee\\n');
if (JSON.stringify(r5) !== JSON.stringify(['three'])) throw new Error('expected [three], got ' + JSON.stringify(r5));
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'frame-decoder-fam',
      description: 'Length-prefixed frame decoder across chunk boundaries',
      solutionFile: 'frame-decoder-fam.ts',
      prompt: `Create frame-decoder-fam.ts exporting a class FrameDecoder (default export). Method feed(bytes: number[]): string[] consumes a length-prefixed wire format: 1 length byte N, followed by N payload bytes. Decode each complete frame's payload to a string via String.fromCharCode on its bytes and return the strings that completed with this chunk. Frames may be split across feeds (a frame begun in one feed finishes in a later one) or arrive several-per-feed. Keep any unconsumed leftover bytes buffered. Use ESM export.`,
      testSource: `import FrameDecoder from './frame-decoder-fam.ts';
const d = new FrameDecoder();
// frame "hi" = [2, 'h', 'i'] split across two feeds
const a1 = d.feed([2, 104]);
if (JSON.stringify(a1) !== '[]') throw new Error('partial frame should emit nothing, got ' + JSON.stringify(a1));
const a2 = d.feed([105]);
if (JSON.stringify(a2) !== JSON.stringify(['hi'])) throw new Error('expected [hi], got ' + JSON.stringify(a2));
// two frames in one feed: "ab" and "c"
const a3 = d.feed([2, 97, 98, 1, 99]);
if (JSON.stringify(a3) !== JSON.stringify(['ab', 'c'])) throw new Error('expected [ab,c], got ' + JSON.stringify(a3));
// one whole frame plus a partial next frame in the same feed, completed later
const a4 = d.feed([2, 120, 121, 3, 122]);
if (JSON.stringify(a4) !== JSON.stringify(['xy'])) throw new Error('expected [xy], got ' + JSON.stringify(a4));
const a5 = d.feed([122, 122]);
if (JSON.stringify(a5) !== JSON.stringify(['zzz'])) throw new Error('expected [zzz], got ' + JSON.stringify(a5));
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'json-patch-fam',
      description: 'RFC6902-subset JSON patch applier (non-mutating)',
      solutionFile: 'json-patch-fam.ts',
      prompt: `Create json-patch-fam.ts exporting a function applyPatch(doc: any, ops: Array<{op: string; path: string; value?: any}>): any (default export). Apply each op in order to an evolving document, supporting 'add', 'remove', and 'replace' with JSON-pointer paths like '/a/b' and array index paths like '/list/0'. Return a NEW document; the input doc and ops must not be mutated. 'add' to an array index inserts at that position; 'remove' deletes the key/index; 'replace' overwrites an existing location. Use ESM export.`,
      testSource: `import applyPatch from './json-patch-fam.ts';
const input = { a: { b: 1 }, list: [10, 20, 30] };
const snapshot = JSON.stringify(input);
const out = applyPatch(input, [
  { op: 'replace', path: '/a/b', value: 2 },
  { op: 'add', path: '/a/c', value: 9 },
  { op: 'remove', path: '/list/1' },
  { op: 'add', path: '/list/1', value: 99 },
]);
if (JSON.stringify(input) !== snapshot) throw new Error('input was mutated: ' + JSON.stringify(input));
if (out.a.b !== 2) throw new Error('expected a.b=2, got ' + out.a.b);
if (out.a.c !== 9) throw new Error('expected a.c=9, got ' + out.a.c);
if (JSON.stringify(out.list) !== JSON.stringify([10, 99, 30])) throw new Error('expected list [10,99,30], got ' + JSON.stringify(out.list));
if (out.a === input.a) throw new Error('nested object should be cloned, not shared');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'ring-buffer-fam',
      description: 'Fixed-capacity ring buffer with overwrite-oldest wrap',
      solutionFile: 'ring-buffer-fam.ts',
      prompt: `Create ring-buffer-fam.ts exporting a class RingBuffer<T> (default export). Constructor takes capacity: number. push(v: T): void appends; when already at capacity it overwrites the OLDEST element (the write position wraps modulo capacity). toArray(): T[] returns the current contents in oldest→newest order. The buffer never holds more than capacity elements. Use ESM export.`,
      testSource: `import RingBuffer from './ring-buffer-fam.ts';
const b = new RingBuffer<number>(3);
b.push(1); b.push(2); b.push(3);
if (JSON.stringify(b.toArray()) !== JSON.stringify([1, 2, 3])) throw new Error('expected [1,2,3], got ' + JSON.stringify(b.toArray()));
b.push(4); // overwrites oldest (1)
if (JSON.stringify(b.toArray()) !== JSON.stringify([2, 3, 4])) throw new Error('expected [2,3,4], got ' + JSON.stringify(b.toArray()));
b.push(5); b.push(6);
if (JSON.stringify(b.toArray()) !== JSON.stringify([4, 5, 6])) throw new Error('expected [4,5,6], got ' + JSON.stringify(b.toArray()));
b.push(7); // wraps again
if (JSON.stringify(b.toArray()) !== JSON.stringify([5, 6, 7])) throw new Error('expected [5,6,7], got ' + JSON.stringify(b.toArray()));
console.log('ok');`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'line-splitter-fam': `export default class LineSplitter {
  private buf = '';
  feed(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\\n')) !== -1) {
      out.push(this.buf.slice(0, idx));
      this.buf = this.buf.slice(idx + 1);
    }
    return out;
  }
}`,
  'frame-decoder-fam': `export default class FrameDecoder {
  private buf: number[] = [];
  feed(bytes: number[]): string[] {
    this.buf.push(...bytes);
    const out: string[] = [];
    while (this.buf.length >= 1) {
      const n = this.buf[0];
      if (this.buf.length < 1 + n) break;
      const payload = this.buf.slice(1, 1 + n);
      out.push(String.fromCharCode(...payload));
      this.buf = this.buf.slice(1 + n);
    }
    return out;
  }
}`,
  'json-patch-fam': `function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }
function parts(path: string): string[] {
  return path.split('/').slice(1).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
}
export default function applyPatch(doc: any, ops: Array<{ op: string; path: string; value?: any }>): any {
  let cur = clone(doc);
  for (const op of ops) {
    const segs = parts(op.path);
    const key = segs[segs.length - 1];
    let parent = cur;
    for (let i = 0; i < segs.length - 1; i++) parent = parent[segs[i]];
    if (op.op === 'replace') {
      parent[Array.isArray(parent) ? Number(key) : key] = clone(op.value);
    } else if (op.op === 'add') {
      if (Array.isArray(parent)) parent.splice(Number(key), 0, clone(op.value));
      else parent[key] = clone(op.value);
    } else if (op.op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete parent[key];
    }
  }
  return cur;
}`,
  'ring-buffer-fam': `export default class RingBuffer<T> {
  private store: T[] = [];
  private write = 0;
  private count = 0;
  constructor(private capacity: number) {}
  push(v: T): void {
    this.store[this.write] = v;
    this.write = (this.write + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }
  toArray(): T[] {
    const out: T[] = [];
    const start = this.count < this.capacity ? 0 : this.write;
    for (let i = 0; i < this.count; i++) out.push(this.store[(start + i) % this.capacity]);
    return out;
  }
}`,
};

const WRONG: Record<string, string> = {
  // Drops the trailing partial remainder instead of buffering it: emits each
  // chunk's lines but discards the no-newline tail, so 'abc' is never produced.
  'line-splitter-fam': `export default class LineSplitter {
  feed(chunk: string): string[] {
    const segs = chunk.split('\\n');
    return segs.slice(0, -1);
  }
}`,
  // Assumes one feed == one frame: reads only the first frame each feed and
  // never buffers leftover bytes, so split frames and multi-frame feeds break.
  'frame-decoder-fam': `export default class FrameDecoder {
  feed(bytes: number[]): string[] {
    const n = bytes[0];
    const payload = bytes.slice(1, 1 + n);
    return [String.fromCharCode(...payload)];
  }
}`,
  // Mutates the caller's input doc (no clone), violating the non-mutation rule.
  'json-patch-fam': `export default function applyPatch(doc: any, ops: Array<{ op: string; path: string; value?: any }>): any {
  for (const op of ops) {
    const segs = op.path.split('/').slice(1);
    const key = segs[segs.length - 1];
    let parent = doc;
    for (let i = 0; i < segs.length - 1; i++) parent = parent[segs[i]];
    if (op.op === 'replace') parent[key] = op.value;
    else if (op.op === 'add') {
      if (Array.isArray(parent)) parent.splice(Number(key), 0, op.value);
      else parent[key] = op.value;
    } else if (op.op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete parent[key];
    }
  }
  return doc;
}`,
  // Grows without bound and returns raw insertion order: never overwrites the
  // oldest slot, so wrap-around ordering is wrong once over capacity.
  'ring-buffer-fam': `export default class RingBuffer<T> {
  private store: T[] = [];
  constructor(private capacity: number) {}
  push(v: T): void { this.store.push(v); }
  toArray(): T[] { return this.store.slice(); }
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
