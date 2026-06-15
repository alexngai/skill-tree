/**
 * Family: eviction-caches.  ← canonical template for authoring a family module.
 *
 * Shared insight (the family oracle skill): O(1) cache ops need a hash map
 * paired with an auxiliary structure tracking eviction order/priority, kept in
 * sync on EVERY access. Each instance changes only the eviction policy.
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic (inject time/ops, never
 * wall-clock) and use ESM imports of the agent's solution file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'cache-eviction-structures',
  'O(1) Cache Eviction Structures',
  'O(1) caches pair a Map (key→node) with an auxiliary order structure; the eviction policy is which auxiliary structure you keep in sync on every get/put',
  `All bounded caches share one shape: a Map from key to an entry, plus an auxiliary structure that encodes the eviction policy, updated on EVERY access so eviction is O(1):
- LRU: recency order; on get/put move the entry to most-recent, evict least-recent. With a JS Map exploit insertion order: delete-then-set moves a key to the end; the first Map key is the LRU victim.
- MRU: same recency order, but evict the MOST-recently-used entry instead of the least.
- LFU: a frequency count per key plus tie-break by recency; track the current minimum frequency so eviction is O(1); on access bump the frequency, evict least-frequent breaking ties by least-recently-used.
- TTL: store an expiry timestamp per entry; treat expired entries as absent on read (lazy expiry) and prefer evicting an already-expired entry.
The bug that fails these is updating the Map but not the auxiliary structure (or vice-versa) on access — they must move together.`,
  ['caches', 'data-structures', 'algorithms', 'eviction'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'eviction-caches',
  name: 'Eviction Caches',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'lru-cache-fam',
      description: 'O(1) LRU cache',
      solutionFile: 'lru-cache-fam.ts',
      prompt: `Create lru-cache-fam.ts exporting a class LRUCache<V> (default export). Constructor takes capacity: number. Methods: get(key: string): V | undefined (returns value, marks most-recently-used); put(key: string, value: V): void (insert/update, marks most-recently-used, evicts the least-recently-used entry when over capacity). Use ESM export.`,
      testSource: `import LRUCache from './lru-cache-fam.ts';
const c = new LRUCache<number>(2);
c.put('a', 1); c.put('b', 2);
if (c.get('a') !== 1) throw new Error('a should be 1');
c.put('c', 3);
if (c.get('b') !== undefined) throw new Error('b should be evicted');
if (c.get('a') !== 1 || c.get('c') !== 3) throw new Error('a,c should remain');
c.put('a', 10); c.put('d', 4);
if (c.get('c') !== undefined) throw new Error('c should be evicted after update-recency');
if (c.get('a') !== 10 || c.get('d') !== 4) throw new Error('a=10,d=4 expected');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'mru-cache-fam',
      description: 'O(1) MRU cache (evicts most-recently-used)',
      solutionFile: 'mru-cache-fam.ts',
      prompt: `Create mru-cache-fam.ts exporting a class MRUCache<V> (default export). Constructor takes capacity: number. get(key): V | undefined marks the key most-recently-used. put(key, value) inserts/updates and, when over capacity, evicts the MOST-recently-used entry (not the least). Use ESM export.`,
      testSource: `import MRUCache from './mru-cache-fam.ts';
const c = new MRUCache<number>(2);
c.put('a', 1); c.put('b', 2);
if (c.get('a') !== 1) throw new Error('a should be 1');
c.put('c', 3);
if (c.get('a') !== undefined) throw new Error('a (MRU) should be evicted');
if (c.get('b') !== 2 || c.get('c') !== 3) throw new Error('b,c should remain');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'lfu-cache-fam',
      description: 'O(1) LFU cache (tie-break by recency)',
      solutionFile: 'lfu-cache-fam.ts',
      prompt: `Create lfu-cache-fam.ts exporting a class LFUCache<V> (default export). Constructor takes capacity: number. get(key): V | undefined increments the key's use frequency. put(key, value) inserts/updates (update increments frequency); when over capacity, evict the least-frequently-used entry, breaking ties by least-recently-used. Use ESM export.`,
      testSource: `import LFUCache from './lfu-cache-fam.ts';
const c = new LFUCache<number>(2);
c.put('a', 1); c.put('b', 2);
c.get('a'); c.get('a');
c.put('c', 3);
if (c.get('b') !== undefined) throw new Error('b (LFU) should be evicted');
if (c.get('a') !== 1 || c.get('c') !== 3) throw new Error('a,c remain');
c.put('d', 4);
if (c.get('c') !== undefined) throw new Error('c should be evicted (lower freq than a)');
if (c.get('a') !== 1 || c.get('d') !== 4) throw new Error('a,d remain');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'ttl-cache-fam',
      description: 'TTL cache with lazy expiry (explicit clock)',
      solutionFile: 'ttl-cache-fam.ts',
      prompt: `Create ttl-cache-fam.ts exporting a class TTLCache<V> (default export). Constructor takes capacity: number. Methods take explicit time so tests are deterministic: put(key: string, value: V, nowMs: number, ttlMs: number): void; get(key: string, nowMs: number): V | undefined. An entry is absent once nowMs >= its insertion time + ttlMs (lazy expiry). When inserting over capacity, prefer evicting an already-expired entry; otherwise evict the least-recently-inserted. Use ESM export.`,
      testSource: `import TTLCache from './ttl-cache-fam.ts';
const c = new TTLCache<number>(2);
c.put('a', 1, 0, 100);
c.put('b', 2, 0, 50);
if (c.get('a', 10) !== 1) throw new Error('a alive at t=10');
if (c.get('b', 60) !== undefined) throw new Error('b expired at t=60 (ttl 50)');
c.put('c', 3, 60, 100);
if (c.get('a', 60) !== 1) throw new Error('a should survive');
if (c.get('c', 60) !== 3) throw new Error('c present');
if (c.get('a', 200) !== undefined) throw new Error('a expired at t=200 (ttl 100)');
console.log('ok');`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'lru-cache-fam': `export default class LRUCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string): V | undefined {
    if (!this.m.has(key)) return undefined;
    const v = this.m.get(key)!; this.m.delete(key); this.m.set(key, v); return v;
  }
  put(key: string, value: V): void {
    if (this.m.has(key)) this.m.delete(key);
    this.m.set(key, value);
    if (this.m.size > this.capacity) this.m.delete(this.m.keys().next().value as string);
  }
}`,
  'mru-cache-fam': `export default class MRUCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string): V | undefined {
    if (!this.m.has(key)) return undefined;
    const v = this.m.get(key)!; this.m.delete(key); this.m.set(key, v); return v;
  }
  put(key: string, value: V): void {
    if (this.m.has(key)) { this.m.delete(key); this.m.set(key, value); return; }
    if (this.m.size >= this.capacity) {
      let last: string | undefined; for (const k of this.m.keys()) last = k;
      if (last !== undefined) this.m.delete(last);
    }
    this.m.set(key, value);
  }
}`,
  'lfu-cache-fam': `export default class LFUCache<V> {
  private vals = new Map<string, V>();
  private freq = new Map<string, number>();
  private order = new Map<string, number>();
  private tick = 0;
  constructor(private capacity: number) {}
  get(key: string): V | undefined {
    if (!this.vals.has(key)) return undefined;
    this.freq.set(key, (this.freq.get(key) || 0) + 1); this.order.set(key, this.tick++);
    return this.vals.get(key);
  }
  put(key: string, value: V): void {
    if (this.capacity <= 0) return;
    if (this.vals.has(key)) { this.vals.set(key, value); this.freq.set(key, (this.freq.get(key) || 0) + 1); this.order.set(key, this.tick++); return; }
    if (this.vals.size >= this.capacity) {
      let victim: string | undefined, vf = Infinity, vo = Infinity;
      for (const k of this.vals.keys()) {
        const f = this.freq.get(k) || 0, o = this.order.get(k) || 0;
        if (f < vf || (f === vf && o < vo)) { vf = f; vo = o; victim = k; }
      }
      if (victim !== undefined) { this.vals.delete(victim); this.freq.delete(victim); this.order.delete(victim); }
    }
    this.vals.set(key, value); this.freq.set(key, 1); this.order.set(key, this.tick++);
  }
}`,
  'ttl-cache-fam': `export default class TTLCache<V> {
  private m = new Map<string, { v: V; exp: number; ins: number }>();
  private tick = 0;
  constructor(private capacity: number) {}
  get(key: string, nowMs: number): V | undefined {
    const e = this.m.get(key); if (!e) return undefined;
    if (nowMs >= e.exp) { this.m.delete(key); return undefined; } return e.v;
  }
  put(key: string, value: V, nowMs: number, ttlMs: number): void {
    if (this.capacity <= 0) return;
    if (!this.m.has(key) && this.m.size >= this.capacity) {
      let victim: string | undefined, vIns = Infinity;
      for (const [k, e] of this.m) {
        if (nowMs >= e.exp) { victim = k; break; }
        if (e.ins < vIns) { vIns = e.ins; victim = k; }
      }
      if (victim !== undefined) this.m.delete(victim);
    }
    this.m.set(key, { v: value, exp: nowMs + ttlMs, ins: this.tick++ });
  }
}`,
};

const WRONG: Record<string, string> = {
  'lru-cache-fam': `export default class LRUCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string): V | undefined { return this.m.get(key); }
  put(key: string, value: V): void {
    if (this.m.has(key)) this.m.delete(key);
    this.m.set(key, value);
    if (this.m.size > this.capacity) this.m.delete(this.m.keys().next().value as string);
  }
}`,
  'mru-cache-fam': `export default class MRUCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string): V | undefined {
    if (!this.m.has(key)) return undefined;
    const v = this.m.get(key)!; this.m.delete(key); this.m.set(key, v); return v;
  }
  put(key: string, value: V): void {
    if (this.m.has(key)) this.m.delete(key);
    this.m.set(key, value);
    if (this.m.size > this.capacity) this.m.delete(this.m.keys().next().value as string);
  }
}`,
  'lfu-cache-fam': `export default class LFUCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string): V | undefined {
    if (!this.m.has(key)) return undefined;
    const v = this.m.get(key)!; this.m.delete(key); this.m.set(key, v); return v;
  }
  put(key: string, value: V): void {
    if (this.m.has(key)) this.m.delete(key);
    this.m.set(key, value);
    if (this.m.size > this.capacity) this.m.delete(this.m.keys().next().value as string);
  }
}`,
  'ttl-cache-fam': `export default class TTLCache<V> {
  private m = new Map<string, V>();
  constructor(private capacity: number) {}
  get(key: string, _nowMs: number): V | undefined { return this.m.get(key); }
  put(key: string, value: V, _nowMs: number, _ttlMs: number): void { this.m.set(key, value); }
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
