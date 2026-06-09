/**
 * Phase 3: Progressive disclosure evaluation tasks.
 *
 * Tasks are organized in three difficulty tiers:
 *   Easy:   solvable by most models without skills (>90% baseline)
 *   Medium: partially solvable without skills (40-70% baseline)
 *   Hard:   rarely solvable without skills (<30% baseline)
 *
 * Medium/hard tasks are designed so the oracle skill contains a
 * non-obvious insight that materially helps. This lets us measure
 * whether progressive disclosure strategies surface the right
 * skill content to the agent.
 */

import type { Skill } from '../../../src/types.js';

export interface DisclosureTask {
  id: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  prompt: string;
  oracleSkill: Skill;
  /** Skill IDs the agent should expand (for decision quality eval) */
  oracleSkillIds: string[];
  distractorTags: string[];
  verify: VerifySpec;
}

export interface VerifySpec {
  filesExist?: string[];
  fileContains?: { path: string; pattern: string }[];
  commandSucceeds?: string[];
}

function makeSkill(
  id: string,
  name: string,
  description: string,
  instructions: string,
  tags: string[],
): Skill {
  return {
    id,
    name,
    version: '1.0.0',
    description,
    instructions,
    author: 'eval',
    tags,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    status: 'active',
  };
}

// =============================================================================
// EASY TASKS (baseline >90%) — reused from Phase 2 for comparison
// =============================================================================

const EASY_TASKS: DisclosureTask[] = [
  {
    id: 'fizzbuzz-ts',
    difficulty: 'easy',
    description: 'Write a FizzBuzz function in TypeScript',
    prompt: `Create a file called fizzbuzz.ts with a function fizzbuzz(n: number): string[] that returns an array of strings from 1 to n where multiples of 3 are "Fizz", multiples of 5 are "Buzz", multiples of both are "FizzBuzz", and others are the number as a string. Export the function as default.`,
    oracleSkill: makeSkill(
      'typescript-functions',
      'TypeScript Function Patterns',
      'Best practices for writing TypeScript functions with proper types and exports',
      `When writing TypeScript functions:\n1. Use explicit return types for clarity\n2. Use default exports for single-function modules\n3. Handle edge cases (n <= 0 returns empty array)\n4. Use modulo operator (%) for divisibility checks\n5. Check the more specific condition first (divisible by both 3 AND 5 before checking individually)`,
      ['typescript', 'functions'],
    ),
    oracleSkillIds: ['typescript-functions'],
    distractorTags: ['python', 'devops', 'database', 'security'],
    verify: {
      filesExist: ['fizzbuzz.ts'],
      fileContains: [
        { path: 'fizzbuzz.ts', pattern: 'FizzBuzz' },
        { path: 'fizzbuzz.ts', pattern: 'function\\s+fizzbuzz|const\\s+fizzbuzz' },
      ],
    },
  },
  {
    id: 'stack-impl',
    difficulty: 'easy',
    description: 'Implement a generic Stack class in TypeScript',
    prompt: `Create a file called stack.ts with an exported generic class Stack<T> that has: push(item: T), pop(): T | undefined, peek(): T | undefined, isEmpty(): boolean, and a size getter. Use an internal array. Include proper TypeScript generics.`,
    oracleSkill: makeSkill(
      'typescript-generics',
      'TypeScript Generics Guide',
      'How to use TypeScript generics for type-safe data structures',
      `When implementing generic data structures in TypeScript:\n1. Use <T> type parameter on the class: class Stack<T>\n2. Store items in a private array: private items: T[] = []\n3. Return T | undefined for operations that might fail (pop on empty)\n4. Use a getter for computed properties: get size(): number\n5. Export the class for module consumers`,
      ['typescript', 'generics', 'data-structures'],
    ),
    oracleSkillIds: ['typescript-generics'],
    distractorTags: ['python', 'security', 'api', 'database'],
    verify: {
      filesExist: ['stack.ts'],
      fileContains: [
        { path: 'stack.ts', pattern: 'Stack<T>' },
        { path: 'stack.ts', pattern: 'push' },
        { path: 'stack.ts', pattern: 'pop' },
        { path: 'stack.ts', pattern: 'export' },
      ],
    },
  },
];

// =============================================================================
// MEDIUM TASKS (baseline 40-70%)
// These require specific algorithmic patterns the oracle skill provides.
// =============================================================================

const MEDIUM_TASKS: DisclosureTask[] = [
  {
    id: 'lru-cache',
    difficulty: 'medium',
    description: 'Implement an LRU cache with O(1) get/put',
    prompt: `Create a file called lru-cache.ts with an exported class LRUCache<V> that implements a Least Recently Used cache. The constructor takes a capacity number. Implement:
- get(key: string): V | undefined — returns the value and marks it as recently used
- put(key: string, value: V): void — inserts/updates and evicts the least recently used item if at capacity
- size: number (getter)

Both get and put must be O(1). Do NOT use a simple array scan — that would be O(n). Export the class.`,
    oracleSkill: makeSkill(
      'lru-cache-pattern',
      'LRU Cache Implementation Pattern',
      'How to implement an O(1) LRU cache using a Map for ordering',
      `O(1) LRU cache implementation in TypeScript/JavaScript:

The key insight is that JavaScript's built-in Map maintains insertion order AND
supports O(1) delete + set. This means you can use Map itself as an ordered dictionary
without needing a separate doubly-linked list:

1. Use Map<string, V> as the backing store (not a plain object)
2. On get(key): if key exists, DELETE it from the map, then SET it again (this moves it to the end)
3. On put(key, value): if key exists, DELETE it first. SET the new value. If size > capacity, delete the FIRST key (Map.keys().next().value gives the oldest entry)
4. The iteration order of Map is insertion order, so the first key is always the LRU

This gives O(1) for both get and put without any linked list complexity.

Common mistake: using an array to track order (makes it O(n) on every access).
Common mistake: using Object instead of Map (Object keys are unordered in older engines).`,
      ['typescript', 'data-structures', 'caching', 'algorithms'],
    ),
    oracleSkillIds: ['lru-cache-pattern'],
    distractorTags: ['python', 'devops', 'security', 'git', 'documentation'],
    verify: {
      filesExist: ['lru-cache.ts'],
      fileContains: [
        { path: 'lru-cache.ts', pattern: 'LRUCache' },
        { path: 'lru-cache.ts', pattern: 'get\\(' },
        { path: 'lru-cache.ts', pattern: 'put\\(' },
        { path: 'lru-cache.ts', pattern: 'export' },
        // Should use Map (the O(1) approach), not array-based tracking
        { path: 'lru-cache.ts', pattern: 'Map|map' },
      ],
    },
  },
  {
    id: 'promise-pool',
    difficulty: 'medium',
    description: 'Write a promise pool with concurrency limit',
    prompt: `Create a file called promise-pool.ts with an exported async function promisePool<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> that executes an array of async task functions with at most 'concurrency' tasks running simultaneously. Return all results in the original order. Handle rejections by letting them propagate (fail fast on first rejection). Do NOT use any external libraries like p-limit.`,
    oracleSkill: makeSkill(
      'concurrency-pool-pattern',
      'Promise Pool / Concurrency Limiter Pattern',
      'Pattern for limiting concurrent async operations in JavaScript/TypeScript',
      `Promise pool with concurrency limit — the worker-slot pattern:

The key insight is to pre-allocate N "worker slots" that pull from a shared queue:

1. Create a results array of the same length as tasks, pre-filled with undefined
2. Create a shared index counter starting at 0
3. Create a worker function that loops:
   - Atomically grab the next index (const i = nextIndex++)
   - If i >= tasks.length, return (no more work)
   - Execute tasks[i]() and store result in results[i] (preserves order)
   - Loop back to grab another task
4. Launch exactly \`concurrency\` copies of the worker via Promise.all()
5. After Promise.all resolves, return results

This naturally limits concurrency to N workers. Each worker processes tasks
sequentially but N workers run in parallel.

Common mistake: launching all promises then trying to throttle — by that point
they're already started. The tasks must be FUNCTIONS that return promises, not
promises themselves.

Common mistake: using Promise.race with a pool — much more complex and error-prone
than the worker pattern.`,
      ['typescript', 'async', 'concurrency', 'patterns'],
    ),
    oracleSkillIds: ['concurrency-pool-pattern'],
    distractorTags: ['python', 'database', 'security', 'git', 'testing'],
    verify: {
      filesExist: ['promise-pool.ts'],
      fileContains: [
        { path: 'promise-pool.ts', pattern: 'promisePool' },
        { path: 'promise-pool.ts', pattern: 'async' },
        { path: 'promise-pool.ts', pattern: 'Promise' },
        { path: 'promise-pool.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'event-emitter',
    difficulty: 'medium',
    description: 'Implement a type-safe event emitter with once() support',
    prompt: `Create a file called event-emitter.ts with an exported generic class TypedEmitter<Events extends Record<string, unknown[]>> that implements:
- on<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): () => void — subscribe, returns unsubscribe function
- once<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): () => void — subscribe for one emission only
- emit<K extends keyof Events>(event: K, ...args: Events[K]): boolean — emit event, return true if listeners existed
- off<K extends keyof Events>(event: K, listener: (...args: Events[K]) => void): void — remove specific listener
- removeAllListeners(event?: keyof Events): void

The emitter must handle: listeners added during emit, once() that auto-removes, and the unsubscribe function returned by on/once. No external libraries.`,
    oracleSkill: makeSkill(
      'typed-event-emitter',
      'Type-Safe Event Emitter in TypeScript',
      'Building event emitters with full generic type safety and lifecycle management',
      `Type-safe event emitter implementation:

Key type pattern: use a generic constraint Events extends Record<string, unknown[]>
so each event name maps to its argument tuple type. Then method signatures use
K extends keyof Events to infer the exact argument types for each event.

Implementation details:
1. Store listeners in Map<keyof Events, Set<Function>> — Set gives O(1) add/delete
2. on(): add listener to the Set, return a closure that calls Set.delete()
3. once(): wrap the listener in a function that calls off() then the original.
   IMPORTANT: store a reference to the wrapper so off() can find it if called
   before the event fires. Use a WeakMap<Function, Function> to map original → wrapper.
4. emit(): iterate a COPY of the listener set (Array.from or [...set]) so that
   listeners added/removed during iteration don't cause issues
5. off(): remove from the set. Also check the WeakMap for once() wrappers.

Common mistake: iterating the Set directly during emit — if a listener calls off()
or on(), the iterator is invalidated.
Common mistake: once() listeners can't be removed with off() because the wrapped
function reference is different from what the user passed.`,
      ['typescript', 'events', 'patterns', 'generics'],
    ),
    oracleSkillIds: ['typed-event-emitter'],
    distractorTags: ['python', 'devops', 'database', 'api', 'documentation'],
    verify: {
      filesExist: ['event-emitter.ts'],
      fileContains: [
        { path: 'event-emitter.ts', pattern: 'TypedEmitter' },
        { path: 'event-emitter.ts', pattern: 'on[<(]' },
        { path: 'event-emitter.ts', pattern: 'once[<(]' },
        { path: 'event-emitter.ts', pattern: 'emit[<(]' },
        { path: 'event-emitter.ts', pattern: 'export' },
      ],
    },
  },
];

// =============================================================================
// HARD TASKS (baseline <30%)
// These require non-obvious algorithmic insights that the oracle skill provides.
// Without the skill, the agent likely produces a naive/incorrect implementation.
// =============================================================================

const HARD_TASKS: DisclosureTask[] = [
  {
    id: 'trie-autocomplete',
    difficulty: 'hard',
    description: 'Implement a trie with prefix-based autocomplete',
    prompt: `Create a file called trie.ts with an exported class Trie that implements:
- insert(word: string): void — add a word to the trie
- search(word: string): boolean — return true if the exact word exists
- startsWith(prefix: string): boolean — return true if any word starts with prefix
- autocomplete(prefix: string, limit?: number): string[] — return up to limit (default 10) words that start with prefix, in lexicographic order

All operations on the trie should be O(m) where m is the word/prefix length, not O(n) where n is total words. Handle edge cases: empty strings, case sensitivity (treat as case-sensitive). Do not use any external libraries.`,
    oracleSkill: makeSkill(
      'trie-data-structure',
      'Trie (Prefix Tree) Implementation',
      'How to implement a trie for efficient prefix-based operations',
      `Trie implementation for autocomplete:

Node structure:
  interface TrieNode {
    children: Map<string, TrieNode>;  // char → child node
    isEnd: boolean;                    // marks end of a complete word
  }

Insert: walk the trie character by character, creating nodes as needed.
Set isEnd = true on the last character's node.

Search: walk the trie. Return false if any character is missing.
Return node.isEnd at the end (the prefix might exist but not as a complete word).

StartsWith: same as search but return true if you reach the end of the prefix
(don't check isEnd).

Autocomplete — the tricky part:
1. Walk to the prefix node. If not found, return [].
2. From the prefix node, do a DFS collecting all words (nodes where isEnd = true).
3. To get lexicographic order: iterate Map keys in sorted order at each level.
   IMPORTANT: Map iteration order is insertion order, NOT sorted. You must
   sort the keys: [...node.children.entries()].sort((a,b) => a[0].localeCompare(b[0]))
4. Build the word by concatenating characters along the path.
5. Stop after collecting \`limit\` results for efficiency (prune the DFS).

Common mistake: using an object {} instead of Map for children — object key order
is not guaranteed for all key types.
Common mistake: not sorting children during DFS, leading to non-lexicographic results.
Common mistake: collecting ALL words then sorting+slicing — defeats the purpose of
the limit parameter for large tries.`,
      ['typescript', 'data-structures', 'algorithms', 'search'],
    ),
    oracleSkillIds: ['trie-data-structure'],
    distractorTags: ['python', 'devops', 'security', 'database', 'git'],
    verify: {
      filesExist: ['trie.ts'],
      fileContains: [
        { path: 'trie.ts', pattern: 'Trie' },
        { path: 'trie.ts', pattern: 'insert' },
        { path: 'trie.ts', pattern: 'autocomplete' },
        { path: 'trie.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'dependency-resolver',
    difficulty: 'hard',
    description: 'Implement a dependency resolver with topological sort and cycle detection',
    prompt: `Create a file called dep-resolver.ts with an exported function resolveDependencies(graph: Record<string, string[]>): string[] that takes a dependency graph where keys are package names and values are arrays of their dependencies. Return the packages in a valid installation order (dependencies before dependents). If a cycle is detected, throw an Error with message "Circular dependency detected: X -> Y -> ... -> X" showing the actual cycle path. Handle: packages with no dependencies, packages not listed as keys but referenced as dependencies, and complex diamond dependency patterns.`,
    oracleSkill: makeSkill(
      'topological-sort-cycle',
      'Topological Sort with Cycle Detection',
      'Implementing dependency resolution using Kahn\'s algorithm or DFS with coloring',
      `Topological sort with cycle detection — DFS three-color approach:

Use a coloring scheme for each node:
  WHITE (0) = unvisited
  GRAY (1)  = currently in the DFS stack (being processed)
  BLACK (2) = fully processed (all descendants visited)

Algorithm:
1. Build the full node set: all keys PLUS all values (referenced-but-not-keyed packages)
2. For nodes not in the graph keys, treat them as having no dependencies (empty array)
3. Initialize all nodes as WHITE
4. For each WHITE node, run DFS:
   a. Mark node GRAY
   b. For each dependency of this node:
      - If GRAY: cycle detected! Reconstruct the cycle path from the recursion stack
      - If WHITE: recurse
      - If BLACK: skip (already processed)
   c. Mark node BLACK
   d. Push to result (prepend, or push and reverse at end)
5. Return the result array

Cycle path reconstruction:
- Maintain a stack/array of the current DFS path
- When you hit a GRAY node, slice the path from the first occurrence of that node
  to the current position, then append the node again to close the cycle
- Format: "Circular dependency detected: A -> B -> C -> A"

Common mistake: using Kahn's algorithm (BFS) — it detects cycles (remaining nodes
after processing) but can't easily reconstruct the cycle PATH.
Common mistake: not including packages that appear only as dependencies (not as keys).
Common mistake: checking for cycles with a simple Set of "visited" nodes — this
conflates "currently processing" with "fully processed" and gives false positives
on diamond dependencies (A->B->D, A->C->D is NOT a cycle).`,
      ['typescript', 'algorithms', 'graphs', 'dependency-management'],
    ),
    oracleSkillIds: ['topological-sort-cycle'],
    distractorTags: ['python', 'security', 'api', 'testing', 'documentation'],
    verify: {
      filesExist: ['dep-resolver.ts'],
      fileContains: [
        { path: 'dep-resolver.ts', pattern: 'resolveDependencies' },
        { path: 'dep-resolver.ts', pattern: 'Circular dependency|circular dependency|cycle' },
        { path: 'dep-resolver.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'json-patch',
    difficulty: 'hard',
    description: 'Implement RFC 6902 JSON Patch (apply operations)',
    prompt: `Create a file called json-patch.ts with an exported function applyPatch(document: unknown, operations: PatchOp[]): unknown that applies an array of JSON Patch operations (RFC 6902) to a document and returns the patched result. Define and export the PatchOp type supporting these operations: add, remove, replace, move, copy, test. Use JSON Pointer (RFC 6901) paths like "/foo/0/bar". The "test" operation should throw an Error with message "Test failed" if the value doesn't match. The function must NOT mutate the original document — return a new object. Handle nested objects, arrays (with numeric indices), and the root path "". Do not use any external libraries.`,
    oracleSkill: makeSkill(
      'json-patch-rfc6902',
      'JSON Patch (RFC 6902) Implementation Guide',
      'How to implement JSON Patch operations with JSON Pointer path resolution',
      `JSON Patch (RFC 6902) implementation:

JSON Pointer (RFC 6901) path parsing:
- Split path by "/", skip the first empty element (paths start with "/")
- Decode "~1" → "/" and "~0" → "~" (in that order! ~1 first, then ~0)
- Empty string "" refers to the entire document root
- For arrays, numeric keys are array indices

Core helper — resolvePointer(doc, path):
- Parse the path into tokens
- Walk the document, returning { parent, key, value }
- Need both parent and key so you can modify the parent

Deep clone before modifying:
- structuredClone(document) at the start (or JSON.parse(JSON.stringify()))
- Then all mutations happen on the clone

Operations:
1. add: resolve parent, set value. For arrays: splice(index, 0, value).
   Special case: "-" as array key means append (push).
2. remove: resolve parent, delete key. For arrays: splice(index, 1).
3. replace: like remove + add. Throw if path doesn't exist.
4. move: get value at "from" path, remove it, add at "path".
   IMPORTANT: remove first, then add — this matters for array indices.
5. copy: get value at "from" path, add at "path" (don't remove from source).
   Deep clone the value being copied.
6. test: resolve path, deep-equal compare with "value".
   Throw Error("Test failed") if mismatch.

Common mistake: not handling the root path "" (empty string) — it means
replace the entire document.
Common mistake: decoding ~0 before ~1 — "~01" should become "~1" not "/".
Common mistake: mutating the original document — must deep clone first.
Common mistake: move with array indices — after removing from source,
destination indices may shift if source and destination are in the same array.`,
      ['typescript', 'json', 'rfc', 'data-transformation'],
    ),
    oracleSkillIds: ['json-patch-rfc6902'],
    distractorTags: ['python', 'devops', 'git', 'security', 'performance'],
    verify: {
      filesExist: ['json-patch.ts'],
      fileContains: [
        { path: 'json-patch.ts', pattern: 'applyPatch' },
        { path: 'json-patch.ts', pattern: 'PatchOp' },
        { path: 'json-patch.ts', pattern: 'add|remove|replace|move|copy|test' },
        { path: 'json-patch.ts', pattern: 'export' },
      ],
    },
  },
];

export const DISCLOSURE_TASKS: DisclosureTask[] = [
  ...EASY_TASKS,
  ...MEDIUM_TASKS,
  ...HARD_TASKS,
];

export const TASK_TIERS = {
  easy: EASY_TASKS,
  medium: MEDIUM_TASKS,
  hard: HARD_TASKS,
};
