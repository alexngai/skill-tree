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
  /**
   * Phase 2 placebo: a plausible-but-wrong-family skill, injected by strategy
   * SP with the same framing as the oracle (S1). Lets us separate "the specific
   * insight transferred" from "any skill text helped". Set only for family tasks.
   */
  placeboSkill?: Skill;
}

export interface VerifySpec {
  filesExist?: string[];
  fileContains?: { path: string; pattern: string }[];
  commandSucceeds?: string[];
  /**
   * Files written into the agent's working dir *before* `commandSucceeds` runs.
   * Used by the Phase 2 family suite to drop a behavioral test harness next to
   * the agent's solution, so verification executes the code against real cases
   * instead of regex-matching its source (executable+verified > structural).
   */
  writeFiles?: { path: string; content: string }[];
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
      'O(1) LRU cache using JavaScript Map insertion-order: delete-then-set moves entries to end, Map.keys().next().value gives the LRU entry for eviction',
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
      'Promise pool via worker-slot pattern: launch N worker loops pulling from a shared index counter, storing results by original index for ordered output',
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
      'Type-safe event emitter: use Map<event, Set<Function>> for O(1) add/delete, iterate a copy of the set during emit to avoid mutation issues, wrap once() listeners to auto-remove',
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

// =============================================================================
// HARDER TASKS (baseline expected <50% with Haiku)
// These require obscure domain knowledge or non-obvious multi-step algorithms
// that the model is unlikely to produce correctly without skill guidance.
// Designed to break the ceiling effect observed in Phase 3 evaluation.
// =============================================================================

const HARDER_TASKS: DisclosureTask[] = [
  {
    id: 'skip-list',
    difficulty: 'hard',
    description: 'Implement a probabilistic skip list with finger search',
    prompt: `Create a file called skip-list.ts with an exported class SkipList<T> implementing a probabilistic skip list with O(log n) average search, insert, and delete. The class should:
- Accept a comparator: (a: T, b: T) => number in the constructor
- insert(value: T): void — add a value (duplicates allowed)
- delete(value: T): boolean — remove one occurrence, return true if found
- search(value: T): boolean — return true if value exists
- finger(value: T): SkipListFinger<T> — return a finger (cursor) at or after the given value
- The finger must support: current(): T | undefined, advance(): boolean (move to next)
- toArray(): T[] — return all values in sorted order
- size: number (getter)

Use a randomized level assignment with probability p=0.5 and maxLevel=16. The finger search should be O(log n) from the finger's last position, not O(log n) from head. Do not use any external libraries. Export the SkipListFinger type/class as well.`,
    oracleSkill: makeSkill(
      'skip-list-finger',
      'Skip List with Finger Search',
      'Probabilistic skip list implementation with O(log n) finger search for sequential access patterns',
      `Skip list with finger search implementation:

Node structure:
  interface SkipListNode<T> {
    value: T;
    forward: (SkipListNode<T> | null)[];  // forward[i] = next node at level i
  }

Use a sentinel head node with forward array of length maxLevel, all initially null.

Random level generation:
  function randomLevel(): number {
    let level = 1;
    while (Math.random() < 0.5 && level < maxLevel) level++;
    return level;
  }

Insert algorithm:
1. Create an update[] array of length maxLevel — tracks the rightmost node at each level before the insertion point
2. Walk from the highest active level down to level 0:
   - At each level, advance while forward[level].value < value
   - Store current node in update[level]
3. Generate a random level for the new node
4. If random level > current max level, fill update[i] = head for those levels and increase current level
5. Create the new node with forward array of the random level's length
6. For each level 0..randomLevel-1: newNode.forward[i] = update[i].forward[i]; update[i].forward[i] = newNode

Finger search — the key insight:
A finger is a saved position in the list. To search from a finger:
1. Start at the finger's node instead of head
2. If target > finger.value: walk forward (same as normal search from that point)
3. If target < finger.value: you need backward pointers OR restart from head
   The simple approach: maintain the update[] path from the last operation
   and walk backward through it. This gives O(log k) where k = distance from finger.

Without backward pointers (simpler): store the finger's update[] array.
For advance(), just follow forward[0] from current position.
For finger search to a new position: if new value >= current, do a forward search
from the current node. If new value < current, restart from head (degenerate case).

Delete algorithm:
1. Build update[] like insert
2. If the target node is found at level 0:
   - For each level: if update[level].forward[level] === target, splice it out
   - Decrease current max level if the highest levels are now empty

Common mistake: not maintaining the update[] array correctly — this is the core
data structure that makes O(log n) insert/delete work.
Common mistake: using a fixed-size array for forward pointers instead of sizing
it to the random level — wastes memory and confuses the level tracking.`,
      ['typescript', 'data-structures', 'algorithms', 'probabilistic'],
    ),
    oracleSkillIds: ['skip-list-finger'],
    distractorTags: ['python', 'devops', 'security', 'database', 'api'],
    verify: {
      filesExist: ['skip-list.ts'],
      fileContains: [
        { path: 'skip-list.ts', pattern: 'SkipList' },
        { path: 'skip-list.ts', pattern: 'finger' },
        { path: 'skip-list.ts', pattern: 'insert' },
        { path: 'skip-list.ts', pattern: 'delete' },
        { path: 'skip-list.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        // Verify it actually compiles and the basic interface works
        `npx tsx -e "
          const { SkipList } = require('./skip-list.ts');
          const sl = new SkipList((a, b) => a - b);
          sl.insert(3); sl.insert(1); sl.insert(2);
          if (sl.size !== 3) throw new Error('size wrong');
          if (!sl.search(2)) throw new Error('search failed');
          const arr = sl.toArray();
          if (arr[0] !== 1 || arr[1] !== 2 || arr[2] !== 3) throw new Error('order wrong: ' + arr);
          const f = sl.finger(2);
          if (f.current() !== 2) throw new Error('finger wrong');
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'cron-parser',
    difficulty: 'hard',
    description: 'Implement a cron expression parser with next-run calculation',
    prompt: `Create a file called cron-parser.ts with an exported class CronExpression that parses standard 5-field cron expressions and calculates next run times. The class should:
- constructor(expression: string) — parse a cron expression like "*/15 2-4 1,15 * 1-5"
- next(from?: Date): Date — return the next matching time after 'from' (default: now)
- nextN(n: number, from?: Date): Date[] — return the next N matching times
- matches(date: Date): boolean — return true if the date matches the expression
- toString(): string — return the original expression

Support the full standard cron syntax:
- Fields: minute (0-59), hour (0-23), day-of-month (1-31), month (1-12), day-of-week (0-6, 0=Sunday)
- Wildcards: * (any value)
- Ranges: 1-5
- Lists: 1,3,5
- Steps: */15, 1-30/2
- Day-of-week AND day-of-month: if BOTH are specified (neither is *), match if EITHER matches (this is standard cron behavior, not AND)

Throw an Error with descriptive message for invalid expressions. Do not use any external libraries.`,
    oracleSkill: makeSkill(
      'cron-expression-parser',
      'Cron Expression Parser Implementation',
      'Parsing and evaluating 5-field cron expressions including step values, ranges, and the day-of-week/day-of-month OR semantics',
      `Cron expression parser implementation:

Parsing each field:
1. Split expression by whitespace into exactly 5 fields
2. For each field, parse into a Set<number> of allowed values:
   - "*" → all values in the field's range (e.g., 0-59 for minutes)
   - "*/n" → values at every n-th step from the range start (0, n, 2n, ...)
   - "a-b" → all values from a to b inclusive
   - "a-b/n" → values from a to b at every n-th step
   - "a,b,c" → split by comma, recursively parse each part
3. Validate: all values must be within the field's valid range

The next() algorithm — the tricky part:
1. Start from \`from\` + 1 minute (round down seconds/ms to 0)
2. Work from the LARGEST field down to the SMALLEST:
   a. Check month: if current month not in allowed set, advance to next allowed month, reset day/hour/minute to their first allowed values
   b. Check day-of-month AND day-of-week (special OR logic — see below)
   c. Check hour: if current hour not in allowed, advance to next allowed hour, reset minute
   d. Check minute: if current minute not in allowed, advance to next allowed minute
3. If advancing any field overflows (e.g., no more allowed hours today), go back up to the next field (next allowed day) and retry
4. Limit iterations to prevent infinite loops on impossible expressions

CRITICAL: Day-of-month / day-of-week OR semantics:
Standard cron behavior: if BOTH day-of-month and day-of-week are restricted (neither is *),
the date matches if EITHER condition is true. This is NOT an AND — it's a UNION.
Example: "0 0 1,15 * 5" fires on the 1st, the 15th, AND every Friday.
If only one is restricted (the other is *), use normal AND logic.

This is the #1 source of bugs in cron implementations. Most naive implementations
use AND for both fields, which is wrong per POSIX cron specification.

Matching algorithm:
  const domRestricted = dayOfMonthField !== '*';
  const dowRestricted = dayOfWeekField !== '*';
  if (domRestricted && dowRestricted) {
    // OR: match if either day-of-month OR day-of-week matches
    dayMatches = domSet.has(date.getDate()) || dowSet.has(date.getDay());
  } else {
    // AND: both must match (but unrestricted fields match everything)
    dayMatches = domSet.has(date.getDate()) && dowSet.has(date.getDay());
  }

Common mistake: AND-ing day-of-month and day-of-week — should be OR when both restricted.
Common mistake: not handling month/day overflow correctly (e.g., Feb 30 should skip to March).
Common mistake: infinite loop when expression can never match (e.g., "0 0 31 2 *" — Feb 31).
Common mistake: off-by-one on day-of-week (Sunday = 0 in JS Date.getDay(), some cron impls use 7).`,
      ['typescript', 'scheduling', 'parsing', 'datetime'],
    ),
    oracleSkillIds: ['cron-expression-parser'],
    distractorTags: ['python', 'database', 'security', 'git', 'documentation'],
    verify: {
      filesExist: ['cron-parser.ts'],
      fileContains: [
        { path: 'cron-parser.ts', pattern: 'CronExpression' },
        { path: 'cron-parser.ts', pattern: 'next' },
        { path: 'cron-parser.ts', pattern: 'matches' },
        { path: 'cron-parser.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const { CronExpression } = require('./cron-parser.ts');
          const c = new CronExpression('0 0 * * *');
          const from = new Date(2026, 5, 9, 12, 0, 0); // June 9, 2026 noon local
          const n = c.next(from);
          if (n.getHours() !== 0 || n.getMinutes() !== 0) throw new Error('midnight wrong: ' + n);
          if (n <= from) throw new Error('next should be after from');
          if (!c.matches(new Date(2026, 5, 10, 0, 0, 0))) throw new Error('should match midnight');
          // Test OR semantics: '0 0 1 * 5' should match 1st AND Fridays
          const c2 = new CronExpression('0 0 1 * 5');
          const fri = new Date(2026, 5, 12, 0, 0, 0); // June 12, 2026 = Friday
          const first = new Date(2026, 5, 1, 0, 0, 0); // June 1, 2026 = Monday (1st)
          if (!c2.matches(fri)) throw new Error('should match Friday');
          if (!c2.matches(first)) throw new Error('should match 1st');
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'interval-tree',
    difficulty: 'hard',
    description: 'Implement an interval tree with overlap queries',
    prompt: `Create a file called interval-tree.ts with an exported class IntervalTree that supports efficient interval overlap queries. The class should:
- insert(low: number, high: number, data?: unknown): void — add an interval [low, high]
- remove(low: number, high: number): boolean — remove an interval, return true if found
- query(low: number, high: number): Interval[] — return all intervals that overlap with [low, high]
- queryPoint(point: number): Interval[] — return all intervals containing the point
- size: number (getter)

Export the Interval interface: { low: number; high: number; data?: unknown }

The tree must handle: degenerate intervals (low === high), overlapping intervals, and should be more efficient than brute-force scanning for large datasets. Use an augmented BST approach where each node stores the maximum endpoint in its subtree.`,
    oracleSkill: makeSkill(
      'interval-tree-augmented',
      'Augmented Interval Tree',
      'Interval tree using augmented BST with subtree max for O(log n + k) overlap queries',
      `Augmented interval tree implementation:

Node structure:
  interface ITNode {
    low: number;
    high: number;
    data?: unknown;
    max: number;        // max high endpoint in this subtree (the augmentation)
    left: ITNode | null;
    right: ITNode | null;
  }

The key augmentation: each node stores \`max\` = the maximum \`high\` value among
ALL intervals in its subtree (itself + left subtree + right subtree). This enables
efficient pruning during overlap queries.

Insert:
1. BST insert by \`low\` value (standard BST insert)
2. On the way back up the recursion, update \`max\`:
   node.max = Math.max(node.high, node.left?.max ?? -Infinity, node.right?.max ?? -Infinity)

Overlap query [qLow, qHigh] — the core algorithm:
Two intervals [a, b] and [c, d] overlap iff a <= d AND c <= b.

1. If current node's interval overlaps the query, add it to results
2. If left child exists AND left.max >= qLow:
   - The left subtree MIGHT contain overlapping intervals → recurse left
3. If right child exists AND current node's low <= qHigh:
   - The right subtree MIGHT contain overlapping intervals → recurse right

The pruning power comes from step 2: if left.max < qLow, then ALL intervals
in the left subtree end before our query starts, so we can skip the entire
left subtree. This gives O(log n + k) where k = number of results.

Point query: queryPoint(p) is just query(p, p).

Remove:
Standard BST deletion with max recalculation:
1. Find the node with matching [low, high]
2. If leaf: remove. If one child: replace with child. If two children:
   find in-order successor (leftmost in right subtree), swap values, delete successor.
3. Recalculate max on the way back up

IMPORTANT: When removing, you must recalculate \`max\` for all ancestors,
not just the parent. The recursive approach handles this naturally.

Common mistake: forgetting to update \`max\` after insert/delete — the augmentation
becomes stale and queries return wrong results.
Common mistake: only checking left subtree OR right subtree in the query —
you must check BOTH if conditions are met (multiple intervals can overlap).
Common mistake: comparing intervals wrong — a <= d AND c <= b, not a < d AND c < b
(intervals that touch at a point should count as overlapping).`,
      ['typescript', 'data-structures', 'algorithms', 'search'],
    ),
    oracleSkillIds: ['interval-tree-augmented'],
    distractorTags: ['python', 'devops', 'git', 'testing', 'documentation'],
    verify: {
      filesExist: ['interval-tree.ts'],
      fileContains: [
        { path: 'interval-tree.ts', pattern: 'IntervalTree' },
        { path: 'interval-tree.ts', pattern: 'query' },
        { path: 'interval-tree.ts', pattern: 'insert' },
        { path: 'interval-tree.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const { IntervalTree } = require('./interval-tree.ts');
          const t = new IntervalTree();
          t.insert(15, 20); t.insert(10, 30); t.insert(5, 10); t.insert(25, 35);
          const r = t.query(12, 18);
          if (r.length !== 2) throw new Error('expected 2 overlaps, got ' + r.length);
          const p = t.queryPoint(10);
          if (p.length !== 2) throw new Error('expected 2 at point 10, got ' + p.length);
          if (t.size !== 4) throw new Error('size wrong');
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'semver-resolver',
    difficulty: 'hard',
    description: 'Implement a semver constraint resolver with range intersection',
    prompt: `Create a file called semver-resolver.ts with exported functions:
- parseSemver(version: string): SemVer — parse "1.2.3" or "1.2.3-beta.1" into components
- satisfies(version: string, range: string): boolean — check if version satisfies a range constraint
- maxSatisfying(versions: string[], range: string): string | null — find highest version satisfying range
- intersect(range1: string, range2: string): string | null — find intersection of two ranges, or null if empty

Export the SemVer interface: { major: number; minor: number; patch: number; prerelease?: string }

Support these range operators:
- Exact: "1.2.3"
- Comparators: ">=1.2.0", "<2.0.0", "!=1.3.0"
- Hyphen ranges: "1.2.0 - 2.0.0" (inclusive both ends)
- Tilde: "~1.2.3" (>=1.2.3 <1.3.0 — patch-level changes)
- Caret: "^1.2.3" (>=1.2.3 <2.0.0 — minor+patch changes)
- AND (space): ">=1.0.0 <2.0.0" (both must match)
- OR (||): "^1.2.0 || ^2.0.0" (either must match)

Prerelease versions should only match if explicitly included in the range. Do not use external libraries.`,
    oracleSkill: makeSkill(
      'semver-range-resolution',
      'Semantic Versioning Range Resolution',
      'Implementing semver range parsing, satisfaction checking, and range intersection per the node-semver specification',
      `Semver range resolution implementation:

Version parsing:
1. Split by "." to get [major, minor, patch]
2. Patch may contain "-prerelease": split on first "-"
3. Compare versions: major first, then minor, then patch
4. Prerelease comparison: split by ".", compare each segment numerically if both
   are numbers, lexically otherwise. A version WITH prerelease is LESS than the
   same version WITHOUT prerelease (1.0.0-alpha < 1.0.0).

Range parsing — normalize all range types to comparator sets:
- "~1.2.3" → ">=1.2.3 <1.3.0" (allows patch changes)
  Special case: "~1.2.0" → ">=1.2.0 <1.3.0"
- "^1.2.3" → ">=1.2.3 <2.0.0" (allows minor+patch changes)
  Special cases: "^0.2.3" → ">=0.2.3 <0.3.0" (major zero: minor is breaking)
                 "^0.0.3" → ">=0.0.3 <0.0.4" (minor zero too: patch is breaking)
- "1.2.0 - 2.0.0" → ">=1.2.0 <=2.0.0"
- Space-separated = AND (all must match)
- "||" separated = OR (any set must match)

Satisfaction checking:
1. Parse range into OR-groups of AND-comparators
2. For each OR group: check if ALL comparators in the AND group are satisfied
3. Return true if ANY OR group matches

CRITICAL — Prerelease matching:
A prerelease version like "1.2.3-beta.1" should ONLY match ranges that
explicitly reference the same [major, minor, patch] tuple.
Example: ">=1.0.0" does NOT match "1.2.3-beta.1" (even though 1.2.3-beta < 1.2.3).
But ">=1.2.3-alpha" DOES match "1.2.3-beta.1" (same major.minor.patch, beta > alpha).

This is the #1 source of semver implementation bugs. Without this rule,
prereleases "leak" into ranges that didn't ask for them.

Range intersection:
1. Parse both ranges into normalized comparator sets
2. For each pair of AND-groups (one from each range):
   - Merge the comparators (concatenate)
   - Simplify: find the tightest lower and upper bounds
   - If lower > upper, intersection is empty for this pair
3. OR the results of all pairs
4. Return null if all pairs are empty

maxSatisfying: filter versions by satisfies(), then sort descending, return first.

Common mistake: "^0.x" behavior — when major is 0, caret locks to minor, not major.
Common mistake: prerelease leaking — ">=1.0.0" matching "2.0.0-rc.1".
Common mistake: hyphen range is inclusive on both ends (<=, not <).`,
      ['typescript', 'versioning', 'parsing', 'dependency-management'],
    ),
    oracleSkillIds: ['semver-range-resolution'],
    distractorTags: ['python', 'security', 'devops', 'database', 'performance'],
    verify: {
      filesExist: ['semver-resolver.ts'],
      fileContains: [
        { path: 'semver-resolver.ts', pattern: 'satisfies' },
        { path: 'semver-resolver.ts', pattern: 'maxSatisfying' },
        { path: 'semver-resolver.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const m = require('./semver-resolver.ts');
          if (!m.satisfies('1.5.0', '>=1.0.0 <2.0.0')) throw new Error('basic range');
          if (!m.satisfies('1.2.5', '~1.2.3')) throw new Error('tilde');
          if (m.satisfies('1.3.0', '~1.2.3')) throw new Error('tilde upper');
          if (!m.satisfies('1.9.0', '^1.2.3')) throw new Error('caret');
          if (m.satisfies('2.0.0', '^1.2.3')) throw new Error('caret upper');
          // Caret with major 0
          if (m.satisfies('0.3.0', '^0.2.3')) throw new Error('caret 0.x');
          if (!m.satisfies('0.2.9', '^0.2.3')) throw new Error('caret 0.x allow');
          const best = m.maxSatisfying(['1.0.0','1.5.0','2.0.0','1.9.9'], '>=1.0.0 <2.0.0');
          if (best !== '1.9.9') throw new Error('max wrong: ' + best);
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'glob-matcher',
    difficulty: 'hard',
    description: 'Implement a glob pattern matcher with **, *, ?, and brace expansion',
    prompt: `Create a file called glob-matcher.ts with an exported function globMatch(pattern: string, path: string): boolean and an exported function globExpand(pattern: string): string[] for brace expansion. Support:
- * matches any sequence of characters except /
- ** matches any sequence of characters INCLUDING / (recursive directory match)
- ? matches exactly one character (not /)
- [abc] matches one character in the set
- [!abc] or [^abc] matches one character NOT in the set
- {a,b,c} brace expansion — expand to multiple patterns, return true if any match
- Brace expansion nesting: {a,{b,c}} should expand to [a, b, c]

globExpand("{a,b}_{x,y}") should return ["a_x", "a_y", "b_x", "b_y"].
Patterns should match against forward-slash-separated paths. Do not use any external libraries (no minimatch, micromatch, etc).`,
    oracleSkill: makeSkill(
      'glob-pattern-matching',
      'Glob Pattern Matching Implementation',
      'Glob matching via glob-to-regex conversion (** → multi-segment, * → single-segment, ? → one char) with recursive brace expansion handling nested braces by depth counting',
      `Glob pattern matching implementation:

Brace expansion (do this FIRST, before matching):
Use a recursive parser:
1. Scan for the first unescaped '{' that has a matching '}'
2. Find the matching '}' — handle nesting by counting braces
3. Split the content between { and } by commas AT THE SAME NESTING LEVEL
   (commas inside nested braces don't count as separators)
4. For each alternative: replace {alternatives} with the alternative,
   then recursively expand the result (handles nested braces and multiple brace groups)
5. Base case: no braces → return [pattern]

Example: "a{b,c{d,e}}f" → first split: ["b", "c{d,e}"]
  → "abf", "ac{d,e}f" → "abf", "acdf", "acef"

Glob-to-regex conversion — the core matching approach:
Convert glob pattern to a regex, then use RegExp.test():
1. Escape regex special chars in the pattern: . + ^ $ | ( ) [ ] { }
2. Replace glob tokens:
   - "**/" or "/**/" → "((?:[^/]*/)*)?" — matches zero or more directory segments
   - "**" at end → ".*" — matches everything remaining
   - "*" → "[^/]*" — matches within one segment
   - "?" → "[^/]" — matches one non-slash char
   - "[...]" → keep as-is (already valid regex character class)
   - "[!...]" or "[^...]" → "[^...]" (negate character class)
3. Anchor: "^" + converted + "$"

CRITICAL: ** handling edge cases:
- "**" at the START means zero or more leading segments
- "**" in the MIDDLE means zero or more middle segments
- "a/**/b" should match "a/b" (zero segments), "a/x/b", "a/x/y/b"
- "**/*.ts" should match "foo.ts", "a/foo.ts", "a/b/foo.ts"

The tricky part is distinguishing * from **. Process the pattern left-to-right:
- If you see "**", consume it (and any trailing /). Mark it as multi-segment.
- If you see a lone "*", it's single-segment only.
- Never let a single "*" consume a "/" character.

Character class parsing:
- [abc] → regex [abc]
- [a-z] → regex [a-z] (ranges work the same)
- [!abc] or [^abc] → regex [^abc] (negation)
- ']' as first char in class is literal: []abc] or [!]abc]

Common mistake: not handling "**" vs "*" — if you just replace * with .*, the
pattern "*.ts" would match "a/b/c.ts" (should not).
Common mistake: brace expansion with nested braces — naive split by comma
breaks on "{a,{b,c}}" because the inner comma is inside nested braces.
Common mistake: character classes with ! vs ^ — both should negate.`,
      ['typescript', 'parsing', 'pattern-matching', 'filesystem'],
    ),
    oracleSkillIds: ['glob-pattern-matching'],
    distractorTags: ['python', 'database', 'security', 'devops', 'api'],
    verify: {
      filesExist: ['glob-matcher.ts'],
      fileContains: [
        { path: 'glob-matcher.ts', pattern: 'globMatch' },
        { path: 'glob-matcher.ts', pattern: 'globExpand' },
        { path: 'glob-matcher.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const { globMatch, globExpand } = require('./glob-matcher.ts');
          // Basic wildcards
          if (!globMatch('*.ts', 'foo.ts')) throw new Error('* basic');
          if (globMatch('*.ts', 'a/foo.ts')) throw new Error('* should not cross /');
          // ** recursive
          if (!globMatch('**/*.ts', 'a/b/foo.ts')) throw new Error('** recursive');
          if (!globMatch('**/*.ts', 'foo.ts')) throw new Error('** zero segments');
          // ? single char
          if (!globMatch('?.ts', 'a.ts')) throw new Error('? basic');
          if (globMatch('?.ts', 'ab.ts')) throw new Error('? too many');
          // Character classes
          if (!globMatch('[abc].ts', 'a.ts')) throw new Error('charset');
          // Brace expansion
          const expanded = globExpand('{a,b}_{x,y}');
          if (expanded.length !== 4) throw new Error('brace expand: ' + expanded);
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'reactive-signals',
    difficulty: 'hard',
    description: 'Implement a reactive signal system with automatic dependency tracking',
    prompt: `Create a file called signals.ts with an exported reactive signal system. Implement:
- signal<T>(initialValue: T): Signal<T> — create a reactive signal
  - Signal<T> has .value getter/setter and .peek() (read without tracking)
- computed<T>(fn: () => T): ReadonlySignal<T> — create a derived computation that auto-tracks dependencies
  - ReadonlySignal<T> has .value getter (no setter) and .peek()
  - Must be lazy: only recompute when .value is read AND a dependency changed
- effect(fn: () => void): () => void — run fn immediately, re-run when any signal it reads changes, return a dispose function
- batch(fn: () => void): void — batch multiple signal writes, only trigger effects once at the end

The system must:
- Auto-track dependencies (no manual subscription lists)
- Handle diamond dependencies (A→B, A→C, B→D, C→D — D should only compute once)
- Dispose effects properly (no memory leaks)
- Handle dynamic dependency changes (if an effect reads signal A in one run but not in the next, it should stop tracking A)

Do not use any external libraries (no @preact/signals, solid-js, etc).`,
    oracleSkill: makeSkill(
      'reactive-signals-system',
      'Reactive Signal System with Auto-tracking',
      'Implementing fine-grained reactivity with automatic dependency tracking, lazy evaluation, and glitch-free batching',
      `Reactive signal system implementation:

Core architecture — the tracking stack:
Maintain a global stack of "currently tracking" computations:
  let currentTracking: Computation | null = null;
  const trackingStack: Computation[] = [];

When a signal's .value getter is called, if currentTracking is set,
register a dependency: signal → currentTracking.

Signal implementation:
  class SignalImpl<T> {
    private _value: T;
    private subscribers = new Set<Computation>();

    get value(): T {
      if (currentTracking) {
        this.subscribers.add(currentTracking);
        currentTracking.dependencies.add(this);
      }
      return this._value;
    }

    set value(v: T) {
      if (v === this._value) return;  // skip if unchanged
      this._value = v;
      if (batchDepth > 0) {
        pendingNotifications.add(...this.subscribers);
      } else {
        notify(this.subscribers);
      }
    }

    peek(): T { return this._value; }  // read without tracking
  }

Computed — lazy evaluation with dirty flag:
  class ComputedImpl<T> {
    private _value: T | undefined;
    private dirty = true;
    private fn: () => T;
    dependencies = new Set<Signal>();
    subscribers = new Set<Computation>();

    get value(): T {
      if (currentTracking) {
        this.subscribers.add(currentTracking);
        currentTracking.dependencies.add(this);
      }
      if (this.dirty) {
        this.recompute();
      }
      return this._value!;
    }

    recompute() {
      // Clean up old dependencies
      for (const dep of this.dependencies) dep.subscribers.delete(this);
      this.dependencies.clear();
      // Track new dependencies
      trackingStack.push(currentTracking!);
      currentTracking = this;
      this._value = this.fn();
      currentTracking = trackingStack.pop() ?? null;
      this.dirty = false;
    }
  }

CRITICAL: Diamond dependency / glitch-free updates:
When signal A changes and both B and C depend on A, and D depends on both B and C:
- Naive approach: A notifies B (B marks dirty), B notifies D (D recomputes with stale C)
- Correct approach: use topological ordering or dirty-flag propagation
  1. Mark all transitive dependents as dirty (don't execute yet)
  2. When D.value is read, it pulls B.value and C.value (which recompute lazily)
  3. D only computes ONCE with both B and C already updated

Effect implementation:
  function effect(fn: () => void): () => void {
    const computation = new Computation();
    computation.execute = () => {
      cleanup(computation);  // remove old deps
      trackingStack.push(currentTracking!);
      currentTracking = computation;
      fn();
      currentTracking = trackingStack.pop() ?? null;
    };
    computation.execute();  // run immediately
    return () => dispose(computation);  // return cleanup
  }

Batching:
  let batchDepth = 0;
  const pendingNotifications = new Set<Computation>();
  function batch(fn: () => void) {
    batchDepth++;
    fn();
    batchDepth--;
    if (batchDepth === 0) {
      const pending = [...pendingNotifications];
      pendingNotifications.clear();
      for (const comp of pending) comp.markDirty();
    }
  }

Dynamic dependencies:
On each effect/computed re-execution, clear old dependencies before tracking
new ones. This handles cases where an effect conditionally reads different signals:
  effect(() => {
    if (a.value > 0) console.log(b.value);  // only tracks b when a > 0
    else console.log(c.value);                // tracks c otherwise
  });

Common mistake: not cleaning up old dependencies → stale subscriptions → memory leak.
Common mistake: eager recomputation on notify → glitches in diamond graphs.
Common mistake: not handling the tracking stack → nested computed/effects break.`,
      ['typescript', 'reactive', 'state-management', 'patterns'],
    ),
    oracleSkillIds: ['reactive-signals-system'],
    distractorTags: ['python', 'devops', 'database', 'security', 'git'],
    verify: {
      filesExist: ['signals.ts'],
      fileContains: [
        { path: 'signals.ts', pattern: 'signal' },
        { path: 'signals.ts', pattern: 'computed' },
        { path: 'signals.ts', pattern: 'effect' },
        { path: 'signals.ts', pattern: 'batch' },
        { path: 'signals.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const { signal, computed, effect, batch } = require('./signals.ts');
          const a = signal(1);
          const b = computed(() => a.value * 2);
          if (b.value !== 2) throw new Error('computed basic');
          let effectCount = 0;
          const dispose = effect(() => { a.value; effectCount++; });
          if (effectCount !== 1) throw new Error('effect should run immediately');
          a.value = 2;
          if (b.value !== 4) throw new Error('computed update');
          if (effectCount !== 2) throw new Error('effect should re-run');
          // Batch: multiple writes, one effect run
          effectCount = 0;
          batch(() => { a.value = 10; a.value = 20; });
          if (effectCount !== 1) throw new Error('batch should trigger once, got ' + effectCount);
          dispose();
          a.value = 99;
          if (effectCount !== 1) throw new Error('disposed effect should not run');
          console.log('PASS');
        "`,
      ],
    },
  },
  {
    id: 'wire-protocol',
    difficulty: 'hard',
    description: 'Implement a binary wire protocol encoder/decoder with TLV framing',
    prompt: `Create a file called wire-protocol.ts with an exported codec for a TLV (Type-Length-Value) binary wire protocol. Implement:
- encode(message: WireMessage): Uint8Array — serialize a message to bytes
- decode(buffer: Uint8Array): { message: WireMessage; bytesRead: number } — deserialize from bytes
- createFrameDecoder(): FrameDecoder — streaming decoder that handles partial/concatenated frames

WireMessage type: { type: number (uint16), fields: Map<number, WireValue> }
WireValue type: { kind: 'uint32' | 'int32' | 'string' | 'bytes' | 'nested'; value: number | string | Uint8Array | WireMessage }

Frame format:
- 2 bytes: magic number 0xBEEF (big-endian)
- 2 bytes: message type (big-endian uint16)
- 4 bytes: payload length in bytes (big-endian uint32)
- For each field in payload:
  - 2 bytes: field tag (big-endian uint16)
  - 1 byte: value kind (0=uint32, 1=int32, 2=string, 3=bytes, 4=nested)
  - Variable: value (uint32/int32 = 4 bytes big-endian; string/bytes = 4-byte length prefix + data; nested = recursive encoding)
- 4 bytes: CRC32 checksum of everything before the checksum

FrameDecoder should have: push(chunk: Uint8Array): WireMessage[] — accepts partial data, returns any complete messages. Export all types.`,
    oracleSkill: makeSkill(
      'tlv-wire-protocol',
      'TLV Binary Wire Protocol',
      'Implementing a Type-Length-Value binary protocol with CRC32 checksums, streaming frame decoder, and nested message support',
      `TLV wire protocol implementation:

Frame layout:
  [0xBE, 0xEF]         — 2 bytes magic (validates frame start)
  [type_hi, type_lo]   — 2 bytes message type (big-endian uint16)
  [len3, len2, len1, len0] — 4 bytes payload length (big-endian uint32)
  [...payload...]      — variable-length field data
  [crc3, crc2, crc1, crc0] — 4 bytes CRC32 checksum

Use DataView for all multi-byte reads/writes (handles endianness correctly):
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  view.getUint16(offset, false); // false = big-endian

Encoding each field:
  function encodeField(tag: number, value: WireValue): Uint8Array {
    const parts: Uint8Array[] = [];
    // 2 bytes tag
    const tagBuf = new Uint8Array(2);
    new DataView(tagBuf.buffer).setUint16(0, tag, false);
    parts.push(tagBuf);
    // 1 byte kind
    parts.push(new Uint8Array([kindToByte(value.kind)]));
    // Value bytes
    switch (value.kind) {
      case 'uint32': case 'int32': {
        const vb = new Uint8Array(4);
        const dv = new DataView(vb.buffer);
        value.kind === 'uint32' ? dv.setUint32(0, value.value, false)
                                : dv.setInt32(0, value.value, false);
        parts.push(vb);
        break;
      }
      case 'string': {
        const encoded = new TextEncoder().encode(value.value);
        const lb = new Uint8Array(4);
        new DataView(lb.buffer).setUint32(0, encoded.length, false);
        parts.push(lb, encoded);
        break;
      }
      case 'bytes': {
        const lb = new Uint8Array(4);
        new DataView(lb.buffer).setUint32(0, value.value.length, false);
        parts.push(lb, value.value);
        break;
      }
      case 'nested': parts.push(encode(value.value)); break; // recursive!
    }
    return concat(parts);
  }

CRC32 implementation (IEEE polynomial 0xEDB88320):
  function crc32(data: Uint8Array): number {
    let crc = 0xFFFFFFFF;
    for (const byte of data) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
      }
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

Streaming FrameDecoder — the hardest part:
  class FrameDecoder {
    private buffer = new Uint8Array(0);

    push(chunk: Uint8Array): WireMessage[] {
      // Append chunk to internal buffer
      this.buffer = concat([this.buffer, chunk]);
      const messages: WireMessage[] = [];
      while (true) {
        // Need at least 8 bytes for header (magic + type + length)
        if (this.buffer.length < 8) break;
        // Verify magic
        if (this.buffer[0] !== 0xBE || this.buffer[1] !== 0xEF) {
          // Scan forward for next magic (error recovery)
          this.buffer = scanForMagic(this.buffer);
          continue;
        }
        // Read payload length
        const payloadLen = new DataView(
          this.buffer.buffer, this.buffer.byteOffset
        ).getUint32(4, false);
        const totalLen = 8 + payloadLen + 4; // header + payload + CRC
        if (this.buffer.length < totalLen) break; // incomplete frame
        // Verify CRC
        const frameData = this.buffer.slice(0, 8 + payloadLen);
        const expectedCrc = new DataView(
          this.buffer.buffer, this.buffer.byteOffset
        ).getUint32(8 + payloadLen, false);
        if (crc32(frameData) !== expectedCrc) {
          this.buffer = this.buffer.slice(2); // skip bad frame
          continue;
        }
        // Decode message
        const { message } = decode(this.buffer.slice(0, totalLen));
        messages.push(message);
        this.buffer = this.buffer.slice(totalLen);
      }
      return messages;
    }
  }

Common mistake: not using DataView → endianness bugs on different platforms.
Common mistake: not handling partial frames in the streaming decoder.
Common mistake: CRC32 computed over wrong range (should include header but not CRC itself).
Common mistake: nested message encoding — must recursively encode, not just inline bytes.`,
      ['typescript', 'binary', 'networking', 'protocols'],
    ),
    oracleSkillIds: ['tlv-wire-protocol'],
    distractorTags: ['python', 'security', 'documentation', 'git', 'testing'],
    verify: {
      filesExist: ['wire-protocol.ts'],
      fileContains: [
        { path: 'wire-protocol.ts', pattern: 'encode' },
        { path: 'wire-protocol.ts', pattern: 'decode' },
        { path: 'wire-protocol.ts', pattern: 'FrameDecoder|createFrameDecoder' },
        { path: 'wire-protocol.ts', pattern: 'export' },
      ],
      commandSucceeds: [
        `npx tsx -e "
          const m = require('./wire-protocol.ts');
          const msg = { type: 1, fields: new Map([[1, { kind: 'string', value: 'hello' }], [2, { kind: 'uint32', value: 42 }]]) };
          const encoded = m.encode(msg);
          if (!(encoded instanceof Uint8Array)) throw new Error('should return Uint8Array');
          if (encoded[0] !== 0xBE || encoded[1] !== 0xEF) throw new Error('bad magic');
          const { message } = m.decode(encoded);
          if (message.type !== 1) throw new Error('type wrong');
          if (message.fields.get(1).value !== 'hello') throw new Error('string field wrong');
          if (message.fields.get(2).value !== 42) throw new Error('uint32 field wrong');
          // Streaming decoder
          const decoder = m.createFrameDecoder();
          const half1 = encoded.slice(0, 10);
          const half2 = encoded.slice(10);
          if (decoder.push(half1).length !== 0) throw new Error('partial should yield nothing');
          const msgs = decoder.push(half2);
          if (msgs.length !== 1) throw new Error('complete frame should yield 1 message');
          console.log('PASS');
        "`,
      ],
    },
  },
];

// =============================================================================
// MULTI-SKILL TASKS (require composing 2-3 skills)
// Tests expand recall (must discover all oracle skills), eviction pressure,
// and composition ability. Expected baseline <40% without skills.
// =============================================================================

const MULTI_SKILL_TASKS: DisclosureTask[] = [
  {
    id: 'rate-limited-client',
    difficulty: 'hard',
    description: 'Build a rate-limited HTTP client with token bucket and retry logic',
    prompt: `Create a file called rate-limited-client.ts with an exported class RateLimitedClient that combines token-bucket rate limiting with exponential backoff retry. Implement:
- constructor(options: { maxTokens: number; refillRate: number; maxRetries?: number; baseDelay?: number })
  maxTokens: bucket capacity, refillRate: tokens added per second
- async request<T>(url: string, init?: RequestInit): Promise<T> — rate-limited fetch with auto-retry
  - Consume 1 token before each request. If no tokens available, wait until a token is refilled.
  - On 429 or 5xx responses, retry with exponential backoff: delay = baseDelay * 2^attempt (default baseDelay=1000ms)
  - On 429 with Retry-After header (seconds), use that as the delay instead
  - Throw after maxRetries (default 3) exhausted
  - Parse response as JSON and return
- tokensAvailable: number (getter) — current token count
- async waitForToken(): Promise<void> — wait until a token is available

The token bucket must refill continuously (not per-request). Use Date.now() for timing, NOT setInterval. Export the class.`,
    oracleSkill: makeSkill(
      'token-bucket-rate-limiter',
      'Token Bucket Rate Limiter',
      'Implementing token bucket rate limiting with continuous refill using elapsed-time calculation',
      `Token bucket rate limiter implementation:

The key insight is to calculate refilled tokens from elapsed time, not use setInterval:

class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(private maxTokens: number, private refillRate: number) {
    this.tokens = maxTokens;
    this.lastRefill = Date.now();
  }

  private refill() {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  tryConsume(): boolean {
    this.refill();
    if (this.tokens >= 1) { this.tokens -= 1; return true; }
    return false;
  }

  async waitForToken(): Promise<void> {
    while (!this.tryConsume()) {
      const deficit = 1 - this.tokens;
      const waitMs = (deficit / this.refillRate) * 1000;
      await new Promise(r => setTimeout(r, Math.max(waitMs, 10)));
    }
  }
}

Common mistake: using setInterval for refill — creates timing issues and doesn't
clean up properly. Elapsed-time calculation is stateless and precise.
Common mistake: not capping tokens at maxTokens after refill — bucket overflows.`,
      ['typescript', 'rate-limiting', 'networking', 'patterns'],
    ),
    oracleSkillIds: ['token-bucket-rate-limiter', 'retry-exponential-backoff'],
    distractorTags: ['python', 'database', 'security', 'git', 'documentation'],
    verify: {
      filesExist: ['rate-limited-client.ts'],
      fileContains: [
        { path: 'rate-limited-client.ts', pattern: 'RateLimitedClient' },
        { path: 'rate-limited-client.ts', pattern: 'token' },
        { path: 'rate-limited-client.ts', pattern: 'retry|backoff' },
        { path: 'rate-limited-client.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'cached-dependency-resolver',
    difficulty: 'hard',
    description: 'Implement a cached dependency resolver with memoized topological sort',
    prompt: `Create a file called cached-dep-resolver.ts with an exported class CachedDependencyResolver that combines LRU caching with dependency resolution. Implement:
- constructor(options?: { cacheCapacity?: number }) — default capacity 100
- resolve(graph: Record<string, string[]>): string[] — resolve dependencies in topological order, caching the result
  - If the same graph (by content, not reference) was resolved before, return cached result
  - Detect circular dependencies and throw Error with cycle path
- invalidate(packageName: string): void — invalidate any cached results that include this package
- clearCache(): void
- cacheStats: { hits: number; misses: number; size: number }

The graph content hash should be deterministic (same graph = same hash regardless of key order). Use LRU eviction when cache exceeds capacity. Export the class.`,
    oracleSkill: makeSkill(
      'lru-cache-pattern',
      'LRU Cache Implementation Pattern',
      'O(1) LRU cache using JavaScript Map insertion-order: delete-then-set moves entries to end, Map.keys().next().value gives the LRU entry for eviction',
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
    oracleSkillIds: ['lru-cache-pattern', 'topological-sort-cycle'],
    distractorTags: ['python', 'devops', 'security', 'api', 'performance'],
    verify: {
      filesExist: ['cached-dep-resolver.ts'],
      fileContains: [
        { path: 'cached-dep-resolver.ts', pattern: 'CachedDependencyResolver' },
        { path: 'cached-dep-resolver.ts', pattern: 'resolve' },
        { path: 'cached-dep-resolver.ts', pattern: 'cache|Cache' },
        { path: 'cached-dep-resolver.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'reactive-form-validator',
    difficulty: 'hard',
    description: 'Build a reactive form validator combining signals with event emitter',
    prompt: `Create a file called reactive-form.ts with an exported class ReactiveForm that combines reactive signals with an event system for form validation. Implement:
- constructor(schema: Record<string, FieldSchema>)
  FieldSchema: { required?: boolean; minLength?: number; maxLength?: number; pattern?: RegExp; validate?: (value: string) => string | null }
- field(name: string): FormField — get a reactive form field
  FormField has: .value (getter/setter), .error (getter, auto-computed from schema), .touched (getter/setter), .valid (getter)
- on(event: 'change' | 'validate' | 'submit', handler: (data: any) => void): () => void — returns unsubscribe
- validate(): boolean — validate all fields, emit 'validate' event, return overall validity
- submit(): Record<string, string> | null — if valid, emit 'submit' with values and return them; if invalid return null
- reset(): void — reset all fields to empty, untouched state
- valid: boolean (getter) — overall form validity (all fields valid)

Field errors should update reactively when .value changes (not just on explicit validate()). Emit 'change' whenever any field value changes. Export FormField, FieldSchema types.`,
    oracleSkill: makeSkill(
      'reactive-signals-system',
      'Reactive Signal System with Auto-tracking',
      'Implementing fine-grained reactivity with automatic dependency tracking, lazy evaluation, and glitch-free batching',
      `Reactive signal system implementation (abbreviated for form use):

Core: maintain a global tracking context. When signal.value is read inside a
computed/effect, auto-register the dependency.

signal<T>(initial: T): get value(), set value()
computed<T>(fn: () => T): get value() — lazy, cached, auto-tracked
effect(fn: () => void): () => void — run immediately, re-run on dependency change

For form validation: each field.value is a signal, field.error is a computed
that runs the validation schema against the current value. When field.value
changes, field.error recomputes automatically.

Key: clean up old dependencies on each computed re-evaluation to handle
conditional validation logic.`,
      ['typescript', 'reactive', 'state-management', 'patterns'],
    ),
    oracleSkillIds: ['reactive-signals-system', 'typed-event-emitter'],
    distractorTags: ['python', 'database', 'devops', 'git', 'documentation'],
    verify: {
      filesExist: ['reactive-form.ts'],
      fileContains: [
        { path: 'reactive-form.ts', pattern: 'ReactiveForm' },
        { path: 'reactive-form.ts', pattern: 'field|FormField' },
        { path: 'reactive-form.ts', pattern: 'validate' },
        { path: 'reactive-form.ts', pattern: 'export' },
      ],
    },
  },
];

// Second oracle skill for rate-limited-client multi-skill task
const retryBackoffSkill = makeSkill(
  'retry-exponential-backoff',
  'Exponential Backoff Retry Pattern',
  'Implementing retry with exponential backoff, jitter, and Retry-After header support',
  `Exponential backoff retry pattern:

delay = baseDelay * 2^attempt (exponential growth)
Add jitter: delay += Math.random() * delay * 0.1 (prevents thundering herd)

For HTTP 429 responses:
1. Check Retry-After header first
2. If Retry-After is a number, use it as seconds
3. If Retry-After is a date string, compute delay from now
4. Fall back to exponential backoff if no Retry-After

Retry on: network errors (catch), 429, 5xx status codes
Do NOT retry on: 4xx (client errors), 3xx (redirects)

Pattern:
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.ok) return response;
      if (response.status === 429 || response.status >= 500) {
        if (attempt === maxRetries) throw new Error('Max retries');
        const retryAfter = response.headers.get('Retry-After');
        const delay = retryAfter
          ? parseInt(retryAfter, 10) * 1000
          : baseDelay * Math.pow(2, attempt);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      throw new Error(\`HTTP \${response.status}\`);
    } catch (err) {
      if (attempt === maxRetries) throw err;
      await new Promise(r => setTimeout(r, baseDelay * Math.pow(2, attempt)));
    }
  }

Common mistake: not checking Retry-After header on 429.
Common mistake: retrying on 4xx errors (wastes resources).`,
  ['typescript', 'networking', 'patterns', 'reliability'],
);

export { retryBackoffSkill };

export const DISCLOSURE_TASKS: DisclosureTask[] = [
  ...EASY_TASKS,
  ...MEDIUM_TASKS,
  ...HARD_TASKS,
  ...HARDER_TASKS,
  ...MULTI_SKILL_TASKS,
];

export const TASK_TIERS = {
  easy: EASY_TASKS,
  medium: MEDIUM_TASKS,
  hard: [...HARD_TASKS, ...HARDER_TASKS, ...MULTI_SKILL_TASKS],
};
