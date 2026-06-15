/**
 * Family: reactive-graph.  ← dependency-tracked recomputation.
 *
 * Shared insight (the family oracle skill): record which sources are READ during
 * a derivation to build a dependency edge automatically; when a source changes,
 * mark dependents dirty and recompute lazily/memoized — never recompute
 * everything. Each instance changes only what the derivation drives (a value, an
 * effect, a history pointer, or a subscriber notification).
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic and synchronous (no
 * timers, no async) and use ESM imports of the agent's solution file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'reactive-dependency-tracking',
  'Reactive Dependency Tracking',
  'Reactive systems record which sources are READ during a derivation to build dependency edges automatically; a changed source marks only its dependents dirty, which recompute lazily/memoized — never recompute everything',
  `Every reactive system shares one shape: a derivation declares its dependencies by READING them, and the system records those reads so a changed source can mark exactly its dependents dirty and recompute lazily — never recompute everything:
- Auto-tracking: keep a module-level "current observer" slot. When a derivation runs, set the slot to itself, run the function, and have every source's read register the current observer as a subscriber. The derivation never lists its deps by hand — they are whatever it read this run. Re-collect deps on every recompute so dropped reads stop triggering it.
- Memoize + dirty flag: a computed caches its last value and a dirty bit. get() recomputes only when dirty, then clears the bit; a dependency's set() flips the dirty bit (and propagates to that computed's own dependents) so an UNRELATED source's change never recomputes it. Bail out early if the new value equals the old.
- Effects are derivations with a side effect instead of a return: run once eagerly to collect deps, then re-run only when a source it read changes. Count re-runs in tests to prove it fires exactly on relevant change, never on unrelated change.
- History as two stacks / an index pointer: model undo/redo as a list plus a cursor. undo moves the cursor back, redo forward; a fresh push truncates everything after the cursor so the redo branch is discarded — redo after a push must be impossible.
- Selector subscriptions: a store subscriber selects a slice; on setState compute prev vs next selected value and notify ONLY when that slice changed (Object.is/===), so a write to an unrelated field never fires the subscriber. The selector IS the dependency declaration.
The bug that fails these is recomputing/notifying on every access or every change regardless of what was actually read — dependencies must be tracked, and only dependents react.`,
  ['reactive', 'state-management', 'signals', 'dependency-tracking'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'reactive-graph',
  name: 'Reactive Graph',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'signal-computed-fam',
      description: 'Auto-tracking memoized computed over signals',
      solutionFile: 'signal-computed-fam.ts',
      prompt: `Create signal-computed-fam.ts exporting two functions (named ESM exports):
- export function signal<T>(v: T): { get(): T; set(v: T): void }
- export function computed<T>(fn: () => T): { get(): T }
A computed auto-tracks the signals read inside fn (do NOT pass dependencies explicitly). It memoizes: calling get() repeatedly without any dependency change must NOT re-run fn. It recomputes (lazily, on the next get()) only after a signal it actually read has changed. Changing an unrelated signal that fn did not read must NOT cause a recompute. Keep everything synchronous and deterministic. Use ESM export.`,
      testSource: `import { signal, computed } from './signal-computed-fam.ts';
let runs = 0;
const a = signal(1);
const b = signal(10);
const unrelated = signal(100);
const c = computed(() => { runs++; return a.get() + b.get(); });
if (c.get() !== 11) throw new Error('initial value should be 11');
if (runs !== 1) throw new Error('should compute exactly once, got ' + runs);
// memoize: repeated get without change must not recompute
c.get(); c.get();
if (runs !== 1) throw new Error('memoized get must not recompute, runs=' + runs);
// unrelated change must NOT recompute
unrelated.set(999);
c.get();
if (runs !== 1) throw new Error('unrelated change must not recompute, runs=' + runs);
// dependency change MUST recompute (lazily on next get)
a.set(5);
if (c.get() !== 15) throw new Error('after a=5 value should be 15');
if (runs !== 2) throw new Error('dependency change must recompute exactly once, runs=' + runs);
// second dependency too
b.set(20);
if (c.get() !== 25) throw new Error('after b=20 value should be 25');
if (runs !== 3) throw new Error('second dependency change must recompute, runs=' + runs);
c.get();
if (runs !== 3) throw new Error('still memoized after recompute, runs=' + runs);
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'effect-system-fam',
      description: 'Effect re-runs only when a signal it read changes',
      solutionFile: 'effect-system-fam.ts',
      prompt: `Create effect-system-fam.ts exporting (named ESM exports):
- export function signal<T>(v: T): { get(): T; set(v: T): void }
- export function effect(fn: () => void): void
effect(fn) runs fn once immediately (eagerly), auto-tracking the signals read during that run, and re-runs fn synchronously whenever one of those signals changes. A change to a signal the effect did not read must NOT re-run it. Keep everything synchronous — re-run on set() directly (no async, no timers). Use ESM export.`,
      testSource: `import { signal, effect } from './effect-system-fam.ts';
let runs = 0;
const a = signal(1);
const unrelated = signal(0);
let seen = -1;
effect(() => { runs++; seen = a.get(); });
if (runs !== 1) throw new Error('effect must run once immediately, runs=' + runs);
if (seen !== 1) throw new Error('effect should have read a=1, seen=' + seen);
// unrelated change must NOT re-run
unrelated.set(42);
if (runs !== 1) throw new Error('unrelated change must not re-run effect, runs=' + runs);
// dependency change MUST re-run
a.set(2);
if (runs !== 2) throw new Error('dependency change must re-run effect, runs=' + runs);
if (seen !== 2) throw new Error('effect should have re-read a=2, seen=' + seen);
a.set(3);
if (runs !== 3) throw new Error('each dependency change re-runs once, runs=' + runs);
if (seen !== 3) throw new Error('seen should be 3, got ' + seen);
// still no reaction to unrelated
unrelated.set(7);
if (runs !== 3) throw new Error('unrelated change still must not re-run, runs=' + runs);
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'undo-redo-fam',
      description: 'Undo/redo history where push truncates the redo branch',
      solutionFile: 'undo-redo-fam.ts',
      prompt: `Create undo-redo-fam.ts exporting a class History<T> (named ESM export). Constructor(initial: T) seeds the history with one state. Methods:
- push(state: T): void — record a new current state; this TRUNCATES any redo branch (states that were undone are discarded).
- undo(): T — move back one state and return the new current; if already at the oldest state, stay and return it.
- redo(): T — move forward one state and return the new current; if there is nothing to redo, stay and return current.
- current(): T — return the current state.
Model it with an index pointer (or two stacks). Use ESM export.`,
      testSource: `import { History } from './undo-redo-fam.ts';
const h = new History<number>(0);
if (h.current() !== 0) throw new Error('initial current should be 0');
h.push(1); h.push(2);
if (h.current() !== 2) throw new Error('current should be 2');
if (h.undo() !== 1) throw new Error('undo -> 1');
if (h.undo() !== 0) throw new Error('undo -> 0');
if (h.undo() !== 0) throw new Error('undo past oldest stays at 0');
if (h.redo() !== 1) throw new Error('redo -> 1');
if (h.redo() !== 2) throw new Error('redo -> 2');
if (h.redo() !== 2) throw new Error('redo past newest stays at 2');
// push after undo must clear the redo branch
h.undo(); // back to 1
if (h.current() !== 1) throw new Error('current should be 1 before push');
h.push(9);
if (h.current() !== 9) throw new Error('current should be 9');
if (h.redo() !== 9) throw new Error('push must truncate redo branch: redo should stay at 9, not resurrect 2');
// and after one undo, the only state ahead must be 9 (the old 2 branch is gone)
if (h.undo() !== 1) throw new Error('undo after push -> 1');
if (h.redo() !== 9) throw new Error('redo after push must give 9, not the discarded 2');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'observable-store-fam',
      description: 'Store subscribers fire only when their selected slice changes',
      solutionFile: 'observable-store-fam.ts',
      prompt: `Create observable-store-fam.ts exporting a class Store<S> (named ESM export). Constructor(initial: S). Methods:
- getState(): S
- setState(patch: Partial<S>): void — shallow-merge patch into state, then notify subscribers.
- subscribe(selector: (s: S) => unknown, cb: (v: unknown) => void): () => void — register a selector + callback; returns an unsubscribe function.
A subscriber's cb fires ONLY when the value returned by its selector CHANGES across a setState (compare previous vs next selected value with === / Object.is). A setState that touches an unrelated field — leaving the selected slice equal — must NOT fire that subscriber. Keep it synchronous. Use ESM export.`,
      testSource: `import { Store } from './observable-store-fam.ts';
interface S { count: number; name: string; other: number; }
const store = new Store<S>({ count: 0, name: 'x', other: 0 });
let countFires = 0; let lastCount: unknown;
let nameFires = 0; let lastName: unknown;
store.subscribe(s => s.count, v => { countFires++; lastCount = v; });
store.subscribe(s => s.name, v => { nameFires++; lastName = v; });
// change unrelated field 'other' — neither selector slice changes
store.setState({ other: 5 });
if (countFires !== 0) throw new Error('count selector must not fire on unrelated change, fires=' + countFires);
if (nameFires !== 0) throw new Error('name selector must not fire on unrelated change, fires=' + nameFires);
// change count — only count selector fires
store.setState({ count: 1 });
if (countFires !== 1) throw new Error('count selector should fire once, fires=' + countFires);
if (lastCount !== 1) throw new Error('count selector should see 1, got ' + lastCount);
if (nameFires !== 0) throw new Error('name selector must not fire when only count changes, fires=' + nameFires);
// setState with same count value — must NOT fire
store.setState({ count: 1 });
if (countFires !== 1) throw new Error('no-op count change must not fire, fires=' + countFires);
// change name — only name selector fires
store.setState({ name: 'y' });
if (nameFires !== 1) throw new Error('name selector should fire once, fires=' + nameFires);
if (lastName !== 'y') throw new Error('name selector should see y, got ' + lastName);
if (countFires !== 1) throw new Error('count selector must not fire when only name changes, fires=' + countFires);
// unsubscribe count, then change count — count cb must not fire again
const u = store.subscribe(s => s.count, () => { countFires++; });
u();
store.setState({ count: 2 });
if (countFires !== 2) throw new Error('only original count subscriber should fire after unsubscribe of the new one, fires=' + countFires);
console.log('ok');`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'signal-computed-fam': `type Sub = { markDirty(): void };
let CURRENT: Sub | null = null;
export function signal<T>(v: T): { get(): T; set(v: T): void } {
  let value = v;
  const subs = new Set<Sub>();
  return {
    get(): T { if (CURRENT) subs.add(CURRENT); return value; },
    set(nv: T): void {
      if (Object.is(nv, value)) return;
      value = nv;
      const snapshot = [...subs]; subs.clear();
      for (const s of snapshot) s.markDirty();
    },
  };
}
export function computed<T>(fn: () => T): { get(): T } {
  let cached: T;
  let dirty = true;
  const self: Sub = { markDirty() { dirty = true; } };
  return {
    get(): T {
      if (dirty) {
        const prev = CURRENT; CURRENT = self;
        try { cached = fn(); } finally { CURRENT = prev; }
        dirty = false;
      }
      return cached;
    },
  };
}`,
  'effect-system-fam': `type Sub = { run(): void };
let CURRENT: Sub | null = null;
export function signal<T>(v: T): { get(): T; set(v: T): void } {
  let value = v;
  const subs = new Set<Sub>();
  return {
    get(): T { if (CURRENT) subs.add(CURRENT); return value; },
    set(nv: T): void {
      if (Object.is(nv, value)) return;
      value = nv;
      const snapshot = [...subs]; subs.clear();
      for (const s of snapshot) s.run();
    },
  };
}
export function effect(fn: () => void): void {
  const self: Sub = {
    run() {
      const prev = CURRENT; CURRENT = self;
      try { fn(); } finally { CURRENT = prev; }
    },
  };
  self.run();
}`,
  'undo-redo-fam': `export class History<T> {
  private states: T[];
  private index = 0;
  constructor(initial: T) { this.states = [initial]; }
  push(state: T): void {
    this.states = this.states.slice(0, this.index + 1);
    this.states.push(state);
    this.index = this.states.length - 1;
  }
  undo(): T {
    if (this.index > 0) this.index--;
    return this.states[this.index];
  }
  redo(): T {
    if (this.index < this.states.length - 1) this.index++;
    return this.states[this.index];
  }
  current(): T { return this.states[this.index]; }
}`,
  'observable-store-fam': `interface Entry { selector: (s: any) => unknown; cb: (v: unknown) => void; last: unknown; }
export class Store<S> {
  private state: S;
  private subs = new Set<Entry>();
  constructor(initial: S) { this.state = initial; }
  getState(): S { return this.state; }
  setState(patch: Partial<S>): void {
    this.state = { ...this.state, ...patch };
    for (const e of [...this.subs]) {
      const next = e.selector(this.state);
      if (!Object.is(next, e.last)) { e.last = next; e.cb(next); }
    }
  }
  subscribe(selector: (s: S) => unknown, cb: (v: unknown) => void): () => void {
    const entry: Entry = { selector, cb, last: selector(this.state) };
    this.subs.add(entry);
    return () => { this.subs.delete(entry); };
  }
}`,
};

const WRONG: Record<string, string> = {
  // Recomputes on EVERY get() — no memoization, no dependency tracking.
  'signal-computed-fam': `export function signal<T>(v: T): { get(): T; set(v: T): void } {
  let value = v;
  return { get(): T { return value; }, set(nv: T): void { value = nv; } };
}
export function computed<T>(fn: () => T): { get(): T } {
  return { get(): T { return fn(); } };
}`,
  // Re-runs the effect on EVERY signal change, including unrelated ones.
  'effect-system-fam': `const all: Array<() => void> = [];
export function signal<T>(v: T): { get(): T; set(v: T): void } {
  let value = v;
  return {
    get(): T { return value; },
    set(nv: T): void { value = nv; for (const f of all) f(); },
  };
}
export function effect(fn: () => void): void { all.push(fn); fn(); }`,
  // push inserts after the cursor but does NOT truncate the redo branch — the
  // undone states survive, so redo can resurrect a discarded state.
  'undo-redo-fam': `export class History<T> {
  private states: T[];
  private index = 0;
  constructor(initial: T) { this.states = [initial]; }
  push(state: T): void {
    this.states.splice(this.index + 1, 0, state);
    this.index++;
  }
  undo(): T {
    if (this.index > 0) this.index--;
    return this.states[this.index];
  }
  redo(): T {
    if (this.index < this.states.length - 1) this.index++;
    return this.states[this.index];
  }
  current(): T { return this.states[this.index]; }
}`,
  // Notifies EVERY subscriber on every setState, ignoring the selector slice.
  'observable-store-fam': `interface Entry { selector: (s: any) => unknown; cb: (v: unknown) => void; }
export class Store<S> {
  private state: S;
  private subs = new Set<Entry>();
  constructor(initial: S) { this.state = initial; }
  getState(): S { return this.state; }
  setState(patch: Partial<S>): void {
    this.state = { ...this.state, ...patch };
    for (const e of [...this.subs]) e.cb(e.selector(this.state));
  }
  subscribe(selector: (s: S) => unknown, cb: (v: unknown) => void): () => void {
    const entry: Entry = { selector, cb };
    this.subs.add(entry);
    return () => { this.subs.delete(entry); };
  }
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
