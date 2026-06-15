/**
 * Family: augmented-trees.  ← follows the eviction-caches canonical template.
 *
 * Shared insight (the family oracle skill): node-augmented structures answer
 * range/aggregate queries faster than a linear scan by storing SUMMARY data
 * INSIDE each node (subtree counts, max-endpoints, prefix aggregates, set
 * representatives) and maintaining that summary on EVERY update, so a query
 * reads the precomputed summary instead of scanning the whole input.
 *
 * A family module exports:
 *   FAMILY     — the TaskFamily (one oracle skill, ≥4 behaviorally-verified instances)
 *   REFERENCE  — instanceId → correct solution (must PASS the verify spec)
 *   WRONG      — instanceId → wrong solution (must FAIL the verify spec)
 * families.test.ts runs REFERENCE/WRONG through each verify spec to prove it
 * discriminates. Behavioral tests must be deterministic (pure data structures,
 * no time/random) and use ESM imports of the agent's solution file.
 */

import { makeFamilySkill, familyInstance, type TaskFamily, type FamilyModule } from '../family-kit.js';

const SKILL = makeFamilySkill(
  'node-augmented-structures',
  'Node-Augmented Query Structures',
  'Range/aggregate queries get fast by storing summary data inside nodes (subtree counts, max-endpoints, prefix aggregates, set representatives) and maintaining it on every update, so a query reads the summary instead of scanning',
  `All of these structures share one shape: store SUMMARY data inside each node and maintain it on EVERY update, so a query reads the precomputed summary instead of scanning the whole input:
- Trie (autocomplete): a tree keyed by characters; each node summarizes "which words pass through here". Walk to the prefix node in O(prefix) and DFS-collect the subtree's words — never scan the full dictionary. Mark word-ends so you collect only complete inserted words, and only those that actually share the prefix.
- Fenwick / Binary Indexed Tree: an array where index i (1-based internally) summarizes a power-of-two-sized block ending at i. update adds delta climbing i += i & -i; prefixSum walks down i -= i & -i accumulating block sums. The block decomposition (lowbit) is the augmentation — both update and query are O(log n), neither scans.
- Interval tree (stabbing): a BST keyed by interval low endpoint, each node augmented with maxHi = the maximum high endpoint in its subtree. A point query prunes a whole subtree when its maxHi < x, so you visit only relevant intervals instead of testing every one. The maxHi summary must be updated on every insert.
- Union-Find / DSU: a forest where each tree summarizes one connected set; the root is the set representative. union links roots (by rank) and find walks to the root (with path compression). connected(a,b) compares representatives in near-O(1); count tracks the number of distinct roots, decremented on each successful merge.
The bug that fails these is not maintaining the in-node summary on update (a trie that returns non-matching words, a Fenwick with wrong lowbit arithmetic, an interval tree that misses an overlap, a union that never links sets) — the summary and the structure must move together.`,
  ['trees', 'data-structures', 'algorithms', 'augmentation', 'range-queries'],
);

const fam = { skill: SKILL, distractorTags: ['python', 'devops', 'security', 'css', 'http'] };

const FAMILY: TaskFamily = {
  id: 'augmented-trees',
  name: 'Augmented Trees',
  oracleSkill: SKILL,
  instances: [
    familyInstance(fam, {
      id: 'trie-autocomplete-fam',
      description: 'Trie with prefix autocomplete',
      solutionFile: 'trie-autocomplete-fam.ts',
      prompt: `Create trie-autocomplete-fam.ts exporting a class Trie (default export). Methods: insert(word: string): void; complete(prefix: string): string[] — returns every inserted word that starts with prefix, sorted ascending. An empty prefix matches all inserted words. A prefix with no matches returns []. Duplicate inserts of the same word should appear once. Use ESM export.`,
      testSource: `import Trie from './trie-autocomplete-fam.ts';
function eq(a: string[], b: string[], msg: string) {
  const x = [...a].sort(), y = [...b].sort();
  if (x.length !== y.length || x.some((v, i) => v !== y[i])) throw new Error(msg + ' got ' + JSON.stringify(a));
}
const t = new Trie();
for (const w of ['cat', 'car', 'card', 'dog', 'do', 'cat']) t.insert(w);
eq(t.complete('ca'), ['cat', 'car', 'card'], 'prefix ca');
eq(t.complete('car'), ['car', 'card'], 'prefix car');
eq(t.complete('do'), ['do', 'dog'], 'prefix do');
eq(t.complete('cat'), ['cat'], 'prefix cat (no dup)');
eq(t.complete(''), ['cat', 'car', 'card', 'dog', 'do'], 'empty prefix matches all');
eq(t.complete('z'), [], 'no match');
eq(t.complete('care'), [], 'prefix beyond any word');
// complete must return SORTED ascending
const r = t.complete('ca');
const sorted = [...r].sort();
if (r.some((v, i) => v !== sorted[i])) throw new Error('complete must return sorted: ' + JSON.stringify(r));
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'fenwick-fam',
      description: 'Fenwick tree (BIT) with point update + prefix sum',
      solutionFile: 'fenwick-fam.ts',
      prompt: `Create fenwick-fam.ts exporting a class Fenwick (default export). Constructor takes n: number (number of slots, all starting at 0). Methods are 0-indexed: update(i: number, delta: number): void adds delta to slot i; prefixSum(i: number): number returns the sum of slots [0..i] inclusive. Use ESM export.`,
      testSource: `import Fenwick from './fenwick-fam.ts';
const f = new Fenwick(8);
f.update(0, 5);
f.update(3, 2);
f.update(7, 10);
f.update(3, 1); // slot 3 now 3
if (f.prefixSum(0) !== 5) throw new Error('prefixSum(0) should be 5, got ' + f.prefixSum(0));
if (f.prefixSum(2) !== 5) throw new Error('prefixSum(2) should be 5, got ' + f.prefixSum(2));
if (f.prefixSum(3) !== 8) throw new Error('prefixSum(3) should be 8, got ' + f.prefixSum(3));
if (f.prefixSum(6) !== 8) throw new Error('prefixSum(6) should be 8, got ' + f.prefixSum(6));
if (f.prefixSum(7) !== 18) throw new Error('prefixSum(7) should be 18, got ' + f.prefixSum(7));
// fresh tree all zeros
const g = new Fenwick(4);
for (let i = 0; i < 4; i++) if (g.prefixSum(i) !== 0) throw new Error('empty prefixSum should be 0');
g.update(2, 7);
if (g.prefixSum(1) !== 0) throw new Error('prefixSum(1) should be 0, got ' + g.prefixSum(1));
if (g.prefixSum(2) !== 7 || g.prefixSum(3) !== 7) throw new Error('prefixSum(2..3) should be 7');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'interval-tree-fam',
      description: 'Interval tree stabbing query (max-hi augmentation)',
      solutionFile: 'interval-tree-fam.ts',
      prompt: `Create interval-tree-fam.ts exporting a class IntervalTree (default export). Methods: insert(lo: number, hi: number): void; stab(x: number): Array<[number, number]> — returns every inserted interval [lo, hi] that contains x, inclusive (lo <= x && x <= hi). Result order does not matter. Use ESM export.`,
      testSource: `import IntervalTree from './interval-tree-fam.ts';
function eqPairs(a: Array<[number, number]>, b: Array<[number, number]>, msg: string) {
  const k = (p: [number, number]) => p[0] + ':' + p[1];
  const x = a.map(k).sort(), y = b.map(k).sort();
  if (x.length !== y.length || x.some((v, i) => v !== y[i])) throw new Error(msg + ' got ' + JSON.stringify(a));
}
const t = new IntervalTree();
// [0,9] is inserted after [1,5] so it lands in the LEFT subtree (lo 0 < 1);
// a stab that only walks one root-to-leaf path (no max-hi pruning) misses it.
for (const [lo, hi] of [[1, 5], [3, 8], [6, 10], [0, 9], [15, 20], [4, 4]] as Array<[number, number]>) t.insert(lo, hi);
eqPairs(t.stab(4), [[1, 5], [3, 8], [0, 9], [4, 4]], 'stab(4)');
eqPairs(t.stab(7), [[3, 8], [6, 10], [0, 9]], 'stab(7)');
eqPairs(t.stab(1), [[1, 5], [0, 9]], 'stab(1) inclusive low');
eqPairs(t.stab(9), [[6, 10], [0, 9]], 'stab(9) inclusive high in left subtree');
eqPairs(t.stab(20), [[15, 20]], 'stab(20) inclusive high');
eqPairs(t.stab(12), [], 'stab(12) gap');
eqPairs(t.stab(100), [], 'stab(100) out of range');
console.log('ok');`,
    }),
    familyInstance(fam, {
      id: 'union-find-fam',
      description: 'Union-Find / DSU with connectivity + set count',
      solutionFile: 'union-find-fam.ts',
      prompt: `Create union-find-fam.ts exporting a class UnionFind (default export). Constructor takes n: number (elements 0..n-1, each in its own set). Methods: union(a: number, b: number): void merges the sets of a and b; connected(a: number, b: number): boolean returns whether a and b are in the same set; count(): number returns the number of disjoint sets. Use ESM export.`,
      testSource: `import UnionFind from './union-find-fam.ts';
const u = new UnionFind(6);
if (u.count() !== 6) throw new Error('initial count should be 6, got ' + u.count());
u.union(0, 1);
u.union(1, 2);
u.union(3, 4);
if (!u.connected(0, 2)) throw new Error('0 and 2 should be connected (transitive)');
if (!u.connected(3, 4)) throw new Error('3 and 4 should be connected');
if (u.connected(0, 3)) throw new Error('0 and 3 should NOT be connected');
if (u.connected(2, 5)) throw new Error('2 and 5 should NOT be connected');
if (u.count() !== 3) throw new Error('count should be 3 ({0,1,2},{3,4},{5}), got ' + u.count());
u.union(2, 1); // already same set — count must not change
if (u.count() !== 3) throw new Error('redundant union must not change count, got ' + u.count());
u.union(5, 0);
if (!u.connected(5, 1)) throw new Error('5 and 1 should be connected after union(5,0)');
if (u.count() !== 2) throw new Error('count should be 2, got ' + u.count());
console.log('ok');`,
    }),
  ],
};

const REFERENCE: Record<string, string> = {
  'trie-autocomplete-fam': `interface Node { children: Map<string, Node>; end: boolean; }
export default class Trie {
  private root: Node = { children: new Map(), end: false };
  insert(word: string): void {
    let n = this.root;
    for (const ch of word) {
      let next = n.children.get(ch);
      if (!next) { next = { children: new Map(), end: false }; n.children.set(ch, next); }
      n = next;
    }
    n.end = true;
  }
  complete(prefix: string): string[] {
    let n: Node | undefined = this.root;
    for (const ch of prefix) { n = n.children.get(ch); if (!n) return []; }
    const out: string[] = [];
    const dfs = (node: Node, acc: string) => {
      if (node.end) out.push(acc);
      for (const [ch, child] of node.children) dfs(child, acc + ch);
    };
    dfs(n, prefix);
    return out.sort();
  }
}`,
  'fenwick-fam': `export default class Fenwick {
  private tree: number[];
  constructor(private n: number) { this.tree = new Array(n + 1).fill(0); }
  update(i: number, delta: number): void {
    for (let x = i + 1; x <= this.n; x += x & -x) this.tree[x] += delta;
  }
  prefixSum(i: number): number {
    let s = 0;
    for (let x = i + 1; x > 0; x -= x & -x) s += this.tree[x];
    return s;
  }
}`,
  'interval-tree-fam': `interface Node { lo: number; hi: number; maxHi: number; left: Node | null; right: Node | null; }
export default class IntervalTree {
  private root: Node | null = null;
  insert(lo: number, hi: number): void {
    this.root = this.ins(this.root, lo, hi);
  }
  private ins(node: Node | null, lo: number, hi: number): Node {
    if (!node) return { lo, hi, maxHi: hi, left: null, right: null };
    if (lo < node.lo) node.left = this.ins(node.left, lo, hi);
    else node.right = this.ins(node.right, lo, hi);
    if (hi > node.maxHi) node.maxHi = hi;
    return node;
  }
  stab(x: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const go = (node: Node | null) => {
      if (!node || node.maxHi < x) return;
      go(node.left);
      if (node.lo <= x && x <= node.hi) out.push([node.lo, node.hi]);
      if (node.lo <= x) go(node.right);
    };
    go(this.root);
    return out;
  }
}`,
  'union-find-fam': `export default class UnionFind {
  private parent: number[];
  private rank: number[];
  private sets: number;
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
    this.rank = new Array(n).fill(0);
    this.sets = n;
  }
  private find(x: number): number {
    while (this.parent[x] !== x) { this.parent[x] = this.parent[this.parent[x]]; x = this.parent[x]; }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b);
    if (ra === rb) return;
    if (this.rank[ra] < this.rank[rb]) this.parent[ra] = rb;
    else if (this.rank[ra] > this.rank[rb]) this.parent[rb] = ra;
    else { this.parent[rb] = ra; this.rank[ra]++; }
    this.sets--;
  }
  connected(a: number, b: number): boolean { return this.find(a) === this.find(b); }
  count(): number { return this.sets; }
}`,
};

const WRONG: Record<string, string> = {
  // Returns ALL inserted words ignoring the prefix — summary not respected.
  'trie-autocomplete-fam': `export default class Trie {
  private words: string[] = [];
  insert(word: string): void { if (!this.words.includes(word)) this.words.push(word); }
  complete(_prefix: string): string[] { return [...this.words].sort(); }
}`,
  // Plain array with O(n) prefix scan but WRONG update: writes only to a single
  // slot using broken lowbit arithmetic, so prefix sums are wrong.
  'fenwick-fam': `export default class Fenwick {
  private tree: number[];
  constructor(n: number) { this.tree = new Array(n + 1).fill(0); }
  update(i: number, delta: number): void { this.tree[i] += delta; }
  prefixSum(i: number): number {
    let s = 0;
    for (let x = 1; x <= i; x += x & -x) s += this.tree[x];
    return s;
  }
}`,
  // No max-hi augmentation; prunes the wrong subtree and misses overlaps that
  // live in the left child when x > node.lo.
  'interval-tree-fam': `interface Node { lo: number; hi: number; left: Node | null; right: Node | null; }
export default class IntervalTree {
  private root: Node | null = null;
  insert(lo: number, hi: number): void { this.root = this.ins(this.root, lo, hi); }
  private ins(node: Node | null, lo: number, hi: number): Node {
    if (!node) return { lo, hi, left: null, right: null };
    if (lo < node.lo) node.left = this.ins(node.left, lo, hi);
    else node.right = this.ins(node.right, lo, hi);
    return node;
  }
  stab(x: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const go = (node: Node | null) => {
      if (!node) return;
      if (node.lo <= x && x <= node.hi) out.push([node.lo, node.hi]);
      if (x < node.lo) go(node.left); else go(node.right);
    };
    go(this.root);
    return out;
  }
}`,
  // union() never links the sets, so connected() and count() are wrong.
  'union-find-fam': `export default class UnionFind {
  private parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  union(_a: number, _b: number): void { /* forgot to link */ }
  connected(a: number, b: number): boolean { return this.parent[a] === this.parent[b]; }
  count(): number { return new Set(this.parent).size; }
}`,
};

const mod: FamilyModule = { FAMILY, REFERENCE, WRONG };
export default mod;
export { FAMILY, REFERENCE, WRONG };
