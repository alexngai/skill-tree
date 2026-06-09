/**
 * Shared utilities for description quality measurement.
 * Extracted from description-quality.test.ts for reuse in regression tests.
 */

import type { Skill } from '../../../src/types.js';
import type { DisclosureTask } from './tasks.js';

export interface CriticalInstruction {
  taskId: string;
  skillId: string;
  instruction: string;
  keywords: string[];
}

export const CRITICAL_INSTRUCTIONS: CriticalInstruction[] = [
  // LRU Cache
  { taskId: 'lru-cache', skillId: 'lru-cache-pattern', instruction: 'Use Map for O(1) ordering', keywords: ['Map', 'insertion order', 'O(1)'] },
  { taskId: 'lru-cache', skillId: 'lru-cache-pattern', instruction: 'Delete and re-set to move to end', keywords: ['delete', 'set', 'move'] },
  { taskId: 'lru-cache', skillId: 'lru-cache-pattern', instruction: 'Map.keys().next().value for oldest', keywords: ['keys', 'next', 'oldest', 'first'] },
  // Promise Pool
  { taskId: 'promise-pool', skillId: 'concurrency-pool-pattern', instruction: 'Worker-slot pattern with shared index', keywords: ['worker', 'slot', 'index'] },
  { taskId: 'promise-pool', skillId: 'concurrency-pool-pattern', instruction: 'Launch N workers via Promise.all', keywords: ['Promise.all', 'concurrency', 'worker'] },
  // Event Emitter
  { taskId: 'event-emitter', skillId: 'typed-event-emitter', instruction: 'Use Set for O(1) listener management', keywords: ['Set', 'listener'] },
  { taskId: 'event-emitter', skillId: 'typed-event-emitter', instruction: 'Copy set during emit iteration', keywords: ['copy', 'Array.from', 'iterate', 'emit'] },
  { taskId: 'event-emitter', skillId: 'typed-event-emitter', instruction: 'WeakMap for once wrapper tracking', keywords: ['WeakMap', 'once', 'wrapper'] },
  // Trie
  { taskId: 'trie-autocomplete', skillId: 'trie-data-structure', instruction: 'Use Map<string, TrieNode> for children', keywords: ['Map', 'children', 'TrieNode'] },
  { taskId: 'trie-autocomplete', skillId: 'trie-data-structure', instruction: 'Sort Map keys for lexicographic order', keywords: ['sort', 'lexicographic', 'localeCompare'] },
  { taskId: 'trie-autocomplete', skillId: 'trie-data-structure', instruction: 'DFS with limit pruning for autocomplete', keywords: ['DFS', 'limit', 'prune'] },
  // Dependency Resolver
  { taskId: 'dependency-resolver', skillId: 'topological-sort-cycle', instruction: 'Three-color DFS: WHITE, GRAY, BLACK', keywords: ['WHITE', 'GRAY', 'BLACK', 'color'] },
  { taskId: 'dependency-resolver', skillId: 'topological-sort-cycle', instruction: 'GRAY node means cycle detected', keywords: ['GRAY', 'cycle'] },
  { taskId: 'dependency-resolver', skillId: 'topological-sort-cycle', instruction: 'Include referenced-but-not-keyed packages', keywords: ['referenced', 'not', 'key', 'missing'] },
  // JSON Patch
  { taskId: 'json-patch', skillId: 'json-patch-rfc6902', instruction: 'Decode ~1 before ~0 in JSON Pointer', keywords: ['~1', '~0', 'decode', 'order'] },
  { taskId: 'json-patch', skillId: 'json-patch-rfc6902', instruction: 'structuredClone before mutating', keywords: ['structuredClone', 'clone', 'mutate'] },
  { taskId: 'json-patch', skillId: 'json-patch-rfc6902', instruction: 'Move: remove first, then add (array index shift)', keywords: ['move', 'remove', 'add', 'array', 'index'] },
  // Skip List
  { taskId: 'skip-list', skillId: 'skip-list-finger', instruction: 'Maintain update[] array for O(log n) insert/delete', keywords: ['update', 'array', 'level'] },
  { taskId: 'skip-list', skillId: 'skip-list-finger', instruction: 'Random level with p=0.5', keywords: ['random', 'level', '0.5', 'probability'] },
  { taskId: 'skip-list', skillId: 'skip-list-finger', instruction: 'Finger stores position for O(log k) search from cursor', keywords: ['finger', 'cursor', 'position', 'forward'] },
  // Cron Parser
  { taskId: 'cron-parser', skillId: 'cron-expression-parser', instruction: 'Day-of-month OR day-of-week when both restricted', keywords: ['OR', 'day-of-month', 'day-of-week', 'union'] },
  { taskId: 'cron-parser', skillId: 'cron-expression-parser', instruction: 'Field overflow cascading (hour overflow → next day)', keywords: ['overflow', 'cascade', 'advance', 'next'] },
  { taskId: 'cron-parser', skillId: 'cron-expression-parser', instruction: 'Step values: a-b/n for range with step', keywords: ['step', 'a-b', 'range'] },
  // Interval Tree
  { taskId: 'interval-tree', skillId: 'interval-tree-augmented', instruction: 'Augment BST nodes with subtree max endpoint', keywords: ['max', 'subtree', 'augment', 'endpoint'] },
  { taskId: 'interval-tree', skillId: 'interval-tree-augmented', instruction: 'Prune left subtree when left.max < query low', keywords: ['prune', 'left', 'max', 'skip'] },
  { taskId: 'interval-tree', skillId: 'interval-tree-augmented', instruction: 'Overlap condition: a <= d AND c <= b', keywords: ['overlap', 'a <= d', 'c <= b'] },
  // Semver Resolver
  { taskId: 'semver-resolver', skillId: 'semver-range-resolution', instruction: 'Caret ^0.x locks to minor, not major', keywords: ['^0', 'minor', 'lock', 'zero'] },
  { taskId: 'semver-resolver', skillId: 'semver-range-resolution', instruction: 'Prerelease only matches same major.minor.patch tuple', keywords: ['prerelease', 'tuple', 'same', 'leak'] },
  { taskId: 'semver-resolver', skillId: 'semver-range-resolution', instruction: 'Hyphen range is inclusive on both ends', keywords: ['hyphen', 'inclusive', '<='] },
  // Glob Matcher
  { taskId: 'glob-matcher', skillId: 'glob-pattern-matching', instruction: '** matches across / boundaries, * does not', keywords: ['**', 'slash', 'boundary', 'recursive'] },
  { taskId: 'glob-matcher', skillId: 'glob-pattern-matching', instruction: 'Brace expansion: split commas at same nesting level', keywords: ['brace', 'nesting', 'comma', 'level'] },
  { taskId: 'glob-matcher', skillId: 'glob-pattern-matching', instruction: 'Convert glob to regex for matching', keywords: ['regex', 'convert', 'RegExp'] },
  // Reactive Signals
  { taskId: 'reactive-signals', skillId: 'reactive-signals-system', instruction: 'Tracking stack for auto-dependency registration', keywords: ['tracking', 'stack', 'currentTracking'] },
  { taskId: 'reactive-signals', skillId: 'reactive-signals-system', instruction: 'Diamond dependency: lazy pull prevents glitches', keywords: ['diamond', 'lazy', 'dirty', 'glitch'] },
  { taskId: 'reactive-signals', skillId: 'reactive-signals-system', instruction: 'Clean old dependencies on re-execution', keywords: ['clean', 'old', 'dependencies', 'stale'] },
  // Wire Protocol
  { taskId: 'wire-protocol', skillId: 'tlv-wire-protocol', instruction: 'DataView for big-endian multi-byte reads', keywords: ['DataView', 'big-endian', 'endian'] },
  { taskId: 'wire-protocol', skillId: 'tlv-wire-protocol', instruction: 'CRC32 with IEEE polynomial 0xEDB88320', keywords: ['CRC32', 'polynomial', '0xEDB88320'] },
  { taskId: 'wire-protocol', skillId: 'tlv-wire-protocol', instruction: 'Streaming decoder accumulates partial frames', keywords: ['streaming', 'partial', 'accumulate', 'buffer'] },
  // Rate-Limited Client (multi-skill)
  { taskId: 'rate-limited-client', skillId: 'token-bucket-rate-limiter', instruction: 'Elapsed-time token refill (not setInterval)', keywords: ['elapsed', 'refill', 'Date.now'] },
  { taskId: 'rate-limited-client', skillId: 'retry-exponential-backoff', instruction: 'Retry-After header on 429', keywords: ['Retry-After', '429'] },
  { taskId: 'rate-limited-client', skillId: 'retry-exponential-backoff', instruction: 'Exponential delay: baseDelay * 2^attempt', keywords: ['exponential', '2^attempt', 'baseDelay'] },
  // Cached Dependency Resolver (multi-skill)
  { taskId: 'cached-dependency-resolver', skillId: 'lru-cache-pattern', instruction: 'Map insertion order for LRU', keywords: ['Map', 'insertion order', 'LRU'] },
  { taskId: 'cached-dependency-resolver', skillId: 'topological-sort-cycle', instruction: 'Three-color DFS for cycle detection', keywords: ['color', 'GRAY', 'cycle'] },
  // Reactive Form Validator (multi-skill)
  { taskId: 'reactive-form-validator', skillId: 'reactive-signals-system', instruction: 'Auto-tracking via global currentTracking', keywords: ['tracking', 'signal', 'computed'] },
  { taskId: 'reactive-form-validator', skillId: 'typed-event-emitter', instruction: 'Copy listener set before emit iteration', keywords: ['copy', 'Set', 'emit', 'iterate'] },
];

const ENRICHED_DESCRIPTIONS: Record<string, string> = {
  'lru-cache-pattern':
    'How to implement an O(1) LRU cache using a Map for ordering. ' +
    'Key insight: JavaScript Map maintains insertion order — delete then re-set to move an entry to the end, ' +
    'and Map.keys().next().value gives the oldest (LRU) entry.',
  'concurrency-pool-pattern':
    'Pattern for limiting concurrent async operations in JavaScript/TypeScript. ' +
    'Key insight: use the worker-slot pattern — launch exactly N workers via Promise.all, ' +
    'each pulling from a shared index counter to process tasks sequentially within its slot.',
  'typed-event-emitter':
    'Building event emitters with full generic type safety and lifecycle management. ' +
    'Key insight: store listeners in Map<event, Set<Function>>, copy the Set before iterating during emit, ' +
    'and use a WeakMap to map original→wrapper for once() so off() can find the wrapper.',
  'trie-data-structure':
    'How to implement a trie for efficient prefix-based operations. ' +
    'Key insight: use Map<string, TrieNode> for children (not object), sort Map keys with localeCompare ' +
    'during DFS autocomplete for lexicographic order, and prune DFS at the limit count.',
  'topological-sort-cycle':
    'Implementing dependency resolution using three-color DFS (WHITE/GRAY/BLACK). ' +
    'Key insight: GRAY node = currently in DFS stack = cycle detected. Reconstruct cycle path from the ' +
    'recursion stack. Include packages that appear only as dependencies (not as graph keys).',
  'json-patch-rfc6902':
    'How to implement JSON Patch operations with JSON Pointer path resolution. ' +
    'Key insight: decode ~1 before ~0 (order matters), structuredClone the document before mutating, ' +
    'and for move operations remove from source first then add to destination (array indices shift).',
  'skip-list-finger':
    'Probabilistic skip list implementation with O(log n) finger search for sequential access. ' +
    'Key insight: maintain an update[] array tracking the rightmost node at each level before the insertion point. ' +
    'Random level with p=0.5, maxLevel=16. Finger stores position for O(log k) search from cursor.',
  'cron-expression-parser':
    'Parsing and evaluating 5-field cron expressions including step values, ranges, and the day-of-week/day-of-month OR semantics. ' +
    'Key insight: when BOTH day-of-month AND day-of-week are restricted (neither is *), match if EITHER matches (OR/union, not AND). ' +
    'Handle field overflow by cascading to the next larger field.',
  'interval-tree-augmented':
    'Interval tree using augmented BST with subtree max for O(log n + k) overlap queries. ' +
    'Key insight: each node stores max = maximum high endpoint in its subtree. ' +
    'Prune left subtree when left.max < query low. Overlap test: a <= d AND c <= b.',
  'semver-range-resolution':
    'Implementing semver range parsing, satisfaction checking, and range intersection per the node-semver specification. ' +
    'Key insight: caret ^0.x locks to minor (not major) since major zero means breaking changes at minor level. ' +
    'Prerelease only matches ranges referencing the same major.minor.patch tuple — they must not leak.',
  'glob-pattern-matching':
    'Implementing glob matching with ** recursive patterns, character classes, and brace expansion using recursive descent. ' +
    'Key insight: ** matches across / boundaries while * does not. Convert glob to regex for matching. ' +
    'Brace expansion must split commas only at the same nesting level to handle {a,{b,c}} correctly.',
  'reactive-signals-system':
    'Implementing fine-grained reactivity with automatic dependency tracking, lazy evaluation, and glitch-free batching. ' +
    'Key insight: maintain a tracking stack (currentTracking) — when signal.value is read, register the dependency. ' +
    'Computed values use lazy pull with dirty flags to prevent diamond-dependency glitches. Clean old deps on re-execution.',
  'tlv-wire-protocol':
    'Implementing a Type-Length-Value binary protocol with CRC32 checksums, streaming frame decoder, and nested message support. ' +
    'Key insight: use DataView for big-endian multi-byte reads/writes. CRC32 uses IEEE polynomial 0xEDB88320. ' +
    'Streaming decoder accumulates partial frames in an internal buffer until a complete frame arrives.',
  'token-bucket-rate-limiter':
    'Implementing token bucket rate limiting with continuous refill using elapsed-time calculation. ' +
    'Key insight: calculate refilled tokens from elapsed time (Date.now() delta * refillRate), not setInterval. ' +
    'Cap tokens at maxTokens after refill. Wait for deficit by sleeping (deficit / refillRate) * 1000 ms.',
  'retry-exponential-backoff':
    'Implementing retry with exponential backoff, jitter, and Retry-After header support. ' +
    'Key insight: delay = baseDelay * 2^attempt. On 429, check Retry-After header (seconds) first. ' +
    'Only retry on network errors, 429, and 5xx — never retry 4xx client errors.',
};

export function computePsi(
  task: DisclosureTask,
  textToCheck: string,
): { psi: number; survived: number; total: number; missed: string[] } {
  const instructions = CRITICAL_INSTRUCTIONS.filter(ci => ci.taskId === task.id);
  if (instructions.length === 0) return { psi: 1, survived: 0, total: 0, missed: [] };

  let survived = 0;
  const missed: string[] = [];
  const lowerText = textToCheck.toLowerCase();

  for (const ci of instructions) {
    const found = ci.keywords.some(kw => lowerText.includes(kw.toLowerCase()));
    if (found) {
      survived++;
    } else {
      missed.push(ci.instruction);
    }
  }

  return {
    psi: survived / instructions.length,
    survived,
    total: instructions.length,
    missed,
  };
}

export function getEnrichedDescription(skill: Skill): string {
  return ENRICHED_DESCRIPTIONS[skill.id] ?? skill.description;
}
