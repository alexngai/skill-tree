/**
 * Family: async-coordination.  ← follows the eviction-caches canonical template.
 *
 * Shared insight (the family oracle skill): bounded async coordination is a
 * counter of in-flight work plus a waiting queue. You release a permit on
 * completion, which dequeues the next waiter — and results must be stored by
 * ORIGINAL index so order is preserved regardless of completion order. Each
 * instance is the same skeleton with a different release/refill trigger.
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic (inject time/counters,
 * never wall-clock or real setTimeout) and use ESM imports of the agent's file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'bounded-async-coordination',
  'Bounded Async Coordination Primitives',
  'Every concurrency primitive is a counter of in-flight work plus a waiting queue; you release a permit on completion which dequeues the next waiter, and results must be stored by original index to preserve order',
  `All bounded-concurrency primitives share one shape: a counter of in-flight/available work plus a FIFO queue of waiters. The non-obvious trick is what happens on completion — you RELEASE a permit, and the release must hand the freed slot directly to the next dequeued waiter (resolve its pending promise) rather than just bumping a number, otherwise queued work never wakes up.
- Promise pool: spawn exactly \`concurrency\` workers that pull the next index from a shared cursor; a worker only starts task i+k after task i finishes, so at most \`concurrency\` run at once. CRITICAL: write each result to results[originalIndex], never results.push(...) — tasks finish out of order, so push() corrupts the output order. Return order must equal input order.
- Semaphore: count of free permits + queue of waiter resolvers. acquire(): if a permit is free, decrement and resolve immediately with a release fn; else push the resolver onto the queue and stay pending. release(): if a waiter is queued, shift it and hand it the permit directly (resolve it); else increment the count. Make release idempotent so calling it twice doesn't over-credit.
- Rate limiter (token bucket): tokens refilled lazily by elapsed time, but the refill MUST be capped at capacity (Math.min(capacity, tokens + elapsed*rate)) — uncapped accrual lets a long-idle bucket burst far beyond its limit. tryRemove succeeds only if tokens >= n at the given timestamp; pass time explicitly so it's deterministic.
- Batcher: buffer items in add(); flush() processes the WHOLE buffer in one flushFn call, returns results aligned to add order, then CLEARS the buffer so the next flush starts empty. Forgetting to clear reprocesses stale items.
The bug that fails these is bumping a counter without waking the queued waiter, or losing original ordering by storing results in completion order.`,
  ['async', 'concurrency', 'coordination', 'algorithms'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'async-coordination',
  name: 'Async Coordination',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'promise-pool-fam',
      description: 'bounded-concurrency promise pool preserving input order',
      solutionFile: 'promise-pool-fam.ts',
      prompt: `Create promise-pool-fam.ts exporting (default export) an async function promisePool<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]>. Run the task functions with at most \`concurrency\` in flight at any moment, and resolve to the results array in the SAME order as the input tasks (NOT completion order). Use ESM export.`,
      testSource: `import promisePool from './promise-pool-fam.ts';
// deterministic yield: await N microtasks (no timers, no wall-clock)
async function yieldN(n: number) { for (let k = 0; k < n; k++) await Promise.resolve(); }
async function main() {
  let inFlight = 0, maxInFlight = 0;
  const concurrency = 2;
  const N = 6;
  // Earlier indices yield MORE microtasks => they finish later than later indices,
  // so completion order deliberately differs from input order. A correct pool must
  // store by original index, capping at-most-2-in-flight the whole time.
  const tasks = Array.from({ length: N }, (_, i) => async () => {
    inFlight++; if (inFlight > maxInFlight) maxInFlight = inFlight;
    await yieldN((N - i) * 2);
    inFlight--;
    return i * 10;
  });
  const res = await promisePool(tasks, concurrency);
  if (maxInFlight > concurrency) throw new Error('exceeded concurrency: ' + maxInFlight);
  if (maxInFlight < 2) throw new Error('did not run concurrently (in-flight never reached 2): ' + maxInFlight);
  const expected = Array.from({ length: N }, (_, i) => i * 10);
  if (JSON.stringify(res) !== JSON.stringify(expected)) throw new Error('results not in input order: ' + JSON.stringify(res));
  console.log('ok');
}
main().catch((e) => { console.error(e); process.exit(1); });`,
    }),
    familyInstance(fam, {
      id: 'semaphore-fam',
      description: 'counting semaphore that blocks when permits exhausted',
      solutionFile: 'semaphore-fam.ts',
      prompt: `Create semaphore-fam.ts exporting (named export) a class Semaphore. Constructor takes permits: number. Method acquire(): Promise<() => void> resolves when a permit is free, yielding a release function; calling the returned release frees the permit (and must wake the next queued acquire). While no permit is free, acquire() must stay pending. Make release idempotent (calling it twice frees only one permit). Use ESM export.`,
      testSource: `import { Semaphore } from './semaphore-fam.ts';
// drain the microtask queue so a "resolved" promise's .then has run
async function drain() { for (let k = 0; k < 10; k++) await Promise.resolve(); }
async function main() {
  const s = new Semaphore(2);
  const r1 = await s.acquire();
  const r2 = await s.acquire();
  // No permits left: the third acquire must be pending.
  let acquired3 = false;
  let release3: (() => void) | undefined;
  const p3 = s.acquire().then((rel) => { acquired3 = true; release3 = rel; });
  await drain();
  if (acquired3) throw new Error('third acquire should be pending while 0 permits free');
  // Releasing one permit must wake the queued acquire.
  r1();
  await p3; await drain();
  if (!acquired3) throw new Error('third acquire should resolve after a release wakes it');
  // A fourth acquire pends again (still full), then resolves on the next release.
  let acquired4 = false;
  const p4 = s.acquire().then(() => { acquired4 = true; });
  await drain();
  if (acquired4) throw new Error('fourth acquire should pend while still full');
  r2();
  await p4; await drain();
  if (!acquired4) throw new Error('fourth acquire should resolve after second release');
  // Idempotent release: calling release3 twice must not over-credit.
  release3 && release3(); release3 && release3();
  let acquired5 = false;
  const p5 = s.acquire().then(() => { acquired5 = true; });
  const p6 = s.acquire().then(() => { acquired5 = acquired5; });
  await drain();
  if (!acquired5) throw new Error('one free permit expected after a single net release');
  console.log('ok');
}
main().catch((e) => { console.error(e); process.exit(1); });`,
    }),
    familyInstance(fam, {
      id: 'rate-limiter-fam',
      description: 'token-bucket rate limiter with explicit time and capped refill',
      solutionFile: 'rate-limiter-fam.ts',
      prompt: `Create rate-limiter-fam.ts exporting (named export) a class RateLimiter implementing a token bucket. Constructor takes capacity: number and refillPerMs: number; the bucket starts full. Method tryRemove(nowMs: number, n: number = 1): boolean refills tokens for the time elapsed since the last call (refillPerMs tokens per ms), CAPPED at capacity, then removes n tokens and returns true only if at least n were available at nowMs (otherwise returns false and removes nothing). Time is passed explicitly so the test is deterministic. Use ESM export.`,
      testSource: `import { RateLimiter } from './rate-limiter-fam.ts';
function main() {
  // capacity 10, refill 1 token/ms, starts full.
  const rl = new RateLimiter(10, 1);
  if (!rl.tryRemove(0, 4)) throw new Error('should remove 4 at t=0');   // 6 left
  if (!rl.tryRemove(0, 6)) throw new Error('should remove 6 at t=0');   // 0 left
  if (rl.tryRemove(0, 1)) throw new Error('bucket empty at t=0 must fail');
  // Refill: at t=3, 3 tokens accrued.
  if (rl.tryRemove(3, 4)) throw new Error('only 3 tokens at t=3, removing 4 must fail');
  if (!rl.tryRemove(3, 3)) throw new Error('removing 3 at t=3 should succeed'); // 0 left
  // Refill capped at capacity: at t=100, only 10 (not 97) tokens are available.
  if (!rl.tryRemove(100, 10)) throw new Error('full bucket at t=100 should allow 10');
  if (rl.tryRemove(100, 1)) throw new Error('cap means no more than 10 — this must fail');
  // default n = 1
  if (!rl.tryRemove(101, undefined as any)) throw new Error('default n=1 with 1 refilled token should succeed');
  console.log('ok');
}
main();`,
    }),
    familyInstance(fam, {
      id: 'batcher-fam',
      description: 'async batcher that flushes the whole buffer in one call and clears',
      solutionFile: 'batcher-fam.ts',
      prompt: `Create batcher-fam.ts exporting (named export) a class Batcher<T, R>. Constructor takes flushFn: (items: T[]) => R[]. Method add(item: T): void buffers an item. Method flush(): R[] processes the WHOLE buffered batch in a SINGLE flushFn call, returns the results aligned to add order, and then CLEARS the buffer so the next flush starts empty (an empty flush returns []). Use ESM export.`,
      testSource: `import { Batcher } from './batcher-fam.ts';
function main() {
  let calls = 0;
  // flushFn must be invoked once per flush with the whole batch; results align to add order.
  const b = new Batcher<number, number>((items: number[]) => { calls++; return items.map((x) => x * x); });
  b.add(2); b.add(3); b.add(4);
  const r1 = b.flush();
  if (JSON.stringify(r1) !== JSON.stringify([4, 9, 16])) throw new Error('flush results wrong/misaligned: ' + JSON.stringify(r1));
  if (calls !== 1) throw new Error('flushFn must be called exactly once per flush, got ' + calls);
  // Buffer cleared: a flush with nothing added returns [] and does not reprocess.
  const r2 = b.flush();
  if (JSON.stringify(r2) !== JSON.stringify([])) throw new Error('empty flush after clear must be []: ' + JSON.stringify(r2));
  // A fresh batch is independent.
  b.add(5);
  const r3 = b.flush();
  if (JSON.stringify(r3) !== JSON.stringify([25])) throw new Error('second batch wrong: ' + JSON.stringify(r3));
  console.log('ok');
}
main();`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'promise-pool-fam': `export default async function promisePool<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = next++;
      if (i >= tasks.length) return;
      results[i] = await tasks[i]();   // store by ORIGINAL index, not push
    }
  }
  const n = Math.max(1, Math.min(concurrency, tasks.length));
  const workers: Promise<void>[] = [];
  for (let w = 0; w < n; w++) workers.push(worker());
  await Promise.all(workers);
  return results;
}`,
  'semaphore-fam': `export class Semaphore {
  private count: number;
  private waiters: Array<() => void> = [];
  constructor(permits: number) { this.count = permits; }
  acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const grant = () => {
        let released = false;
        const release = () => {
          if (released) return;            // idempotent
          released = true;
          const next = this.waiters.shift();
          if (next) next();                // hand the permit directly to the next waiter
          else this.count++;
        };
        resolve(release);
      };
      if (this.count > 0) { this.count--; grant(); }
      else this.waiters.push(grant);
    });
  }
}`,
  'rate-limiter-fam': `export class RateLimiter {
  private tokens: number;
  private lastMs = 0;
  constructor(private capacity: number, private refillPerMs: number) {
    this.tokens = capacity;
  }
  private refill(nowMs: number): void {
    if (nowMs <= this.lastMs) return;
    const added = (nowMs - this.lastMs) * this.refillPerMs;
    this.tokens = Math.min(this.capacity, this.tokens + added);   // capped refill
    this.lastMs = nowMs;
  }
  tryRemove(nowMs: number, n: number = 1): boolean {
    this.refill(nowMs);
    if (this.tokens >= n) { this.tokens -= n; return true; }
    return false;
  }
}`,
  'batcher-fam': `export class Batcher<T, R> {
  private buffer: T[] = [];
  constructor(private flushFn: (items: T[]) => R[]) {}
  add(item: T): void { this.buffer.push(item); }
  flush(): R[] {
    const items = this.buffer;
    this.buffer = [];                 // clear so the next flush starts empty
    if (items.length === 0) return [];
    return this.flushFn(items);       // one call for the whole batch
  }
}`,
};

const WRONG: Record<string, string> = {
  // runs every task at once, ignoring concurrency — exceeds the in-flight bound.
  'promise-pool-fam': `export default async function promisePool<T>(tasks: Array<() => Promise<T>>, _concurrency: number): Promise<T[]> {
  return Promise.all(tasks.map((t) => t()));
}`,
  // never blocks: always grants a permit immediately, the counter/queue are unused.
  'semaphore-fam': `export class Semaphore {
  constructor(_permits: number) {}
  acquire(): Promise<() => void> {
    return Promise.resolve(() => {});
  }
}`,
  // ignores tokens entirely — always succeeds, no bucket math.
  'rate-limiter-fam': `export class RateLimiter {
  constructor(private capacity: number, private refillPerMs: number) {}
  tryRemove(_nowMs: number, _n: number = 1): boolean { return true; }
}`,
  // never clears the buffer, so the next flush reprocesses stale items.
  'batcher-fam': `export class Batcher<T, R> {
  private buffer: T[] = [];
  constructor(private flushFn: (items: T[]) => R[]) {}
  add(item: T): void { this.buffer.push(item); }
  flush(): R[] { return this.flushFn(this.buffer); }
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
