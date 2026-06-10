/**
 * Phase 2: Integration evaluation task definitions.
 *
 * Each task defines:
 * - A coding prompt for the agent
 * - Oracle skills that help with the task
 * - A verification function that checks correctness
 * - Tags for the serving layer to match on
 *
 * Tasks are small, self-contained coding problems solvable in a
 * single agent turn. Verification is deterministic (file checks,
 * command output matching).
 */

import type { Skill } from '../../../src/types.js';

export interface EvalTask {
  id: string;
  description: string;
  prompt: string;
  oracleSkill: Skill;
  distractorTags: string[];
  verify: VerifySpec;
}

export interface VerifySpec {
  filesExist?: string[];
  fileContains?: { path: string; pattern: string }[];
  commandSucceeds?: string[];
}

function makeSkill(id: string, name: string, description: string, instructions: string, tags: string[]): Skill {
  return {
    id, name, version: '1.0.0', description, instructions,
    author: 'eval', tags,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    status: 'active',
  };
}

export const EVAL_TASKS: EvalTask[] = [
  {
    id: 'fizzbuzz-ts',
    description: 'Write a FizzBuzz function in TypeScript',
    prompt: `Create a file called fizzbuzz.ts with a function fizzbuzz(n: number): string[] that returns an array of strings from 1 to n where multiples of 3 are "Fizz", multiples of 5 are "Buzz", multiples of both are "FizzBuzz", and others are the number as a string. Export the function as default.`,
    oracleSkill: makeSkill(
      'typescript-functions',
      'TypeScript Function Patterns',
      'Best practices for writing TypeScript functions with proper types and exports',
      `When writing TypeScript functions:\n1. Use explicit return types for clarity\n2. Use default exports for single-function modules\n3. Handle edge cases (n <= 0 returns empty array)\n4. Use modulo operator (%) for divisibility checks\n5. Check the more specific condition first (divisible by both 3 AND 5 before checking individually)`,
      ['typescript', 'functions'],
    ),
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
    id: 'parse-csv',
    description: 'Write a CSV parser in TypeScript',
    prompt: `Create a file called parse-csv.ts with an exported function parseCSV(input: string): string[][] that splits a CSV string into rows and columns. Handle quoted fields (fields wrapped in double quotes that may contain commas). Do NOT use any external libraries.`,
    oracleSkill: makeSkill(
      'string-parsing',
      'String Parsing Techniques',
      'Techniques for parsing structured text formats without external libraries',
      `When parsing CSV manually:\n1. Split by newlines first to get rows\n2. For each row, iterate character by character to handle quoted fields\n3. Track whether you're inside quotes\n4. A comma inside quotes is part of the field, not a delimiter\n5. Handle escaped quotes (double-double-quotes "") inside quoted fields\n6. Trim whitespace from unquoted fields`,
      ['typescript', 'parsing'],
    ),
    distractorTags: ['python', 'git', 'documentation', 'devops'],
    verify: {
      filesExist: ['parse-csv.ts'],
      fileContains: [
        { path: 'parse-csv.ts', pattern: 'parseCSV' },
        { path: 'parse-csv.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'stack-impl',
    description: 'Implement a generic Stack class in TypeScript',
    prompt: `Create a file called stack.ts with an exported generic class Stack<T> that has: push(item: T), pop(): T | undefined, peek(): T | undefined, isEmpty(): boolean, and a size getter. Use an internal array. Include proper TypeScript generics.`,
    oracleSkill: makeSkill(
      'typescript-generics',
      'TypeScript Generics Guide',
      'How to use TypeScript generics for type-safe data structures',
      `When implementing generic data structures in TypeScript:\n1. Use <T> type parameter on the class: class Stack<T>\n2. Store items in a private array: private items: T[] = []\n3. Return T | undefined for operations that might fail (pop on empty)\n4. Use a getter for computed properties: get size(): number\n5. Export the class for module consumers`,
      ['typescript', 'generics', 'data-structures'],
    ),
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
  {
    id: 'retry-fetch',
    description: 'Write a fetch wrapper with exponential backoff retry',
    prompt: `Create a file called retry-fetch.ts with an exported async function retryFetch(url: string, options?: { maxRetries?: number; baseDelayMs?: number }): Promise<Response> that wraps the global fetch() with exponential backoff retry logic. Default to 3 retries with 1000ms base delay. Only retry on network errors or 5xx status codes. Throw after all retries are exhausted.`,
    oracleSkill: makeSkill(
      'retry-patterns',
      'Retry and Backoff Patterns',
      'Implementing resilient retry logic with exponential backoff',
      `When implementing retry with exponential backoff:\n1. Loop from 0 to maxRetries\n2. Calculate delay as baseDelay * 2^attempt (exponential)\n3. Use a try/catch around the fetch call\n4. On network error (catch block), retry after delay\n5. On 5xx response (status >= 500), retry after delay\n6. On success (2xx/3xx/4xx), return immediately\n7. After all retries exhausted, throw the last error\n8. Use await new Promise(r => setTimeout(r, delay)) for the wait`,
      ['typescript', 'networking', 'resilience'],
    ),
    distractorTags: ['python', 'git', 'documentation', 'testing'],
    verify: {
      filesExist: ['retry-fetch.ts'],
      fileContains: [
        { path: 'retry-fetch.ts', pattern: 'retryFetch' },
        { path: 'retry-fetch.ts', pattern: 'fetch' },
        { path: 'retry-fetch.ts', pattern: 'export' },
      ],
    },
  },
  {
    id: 'deep-equal',
    description: 'Write a deep equality comparison function',
    prompt: `Create a file called deep-equal.ts with an exported function deepEqual(a: unknown, b: unknown): boolean that performs deep structural equality comparison. Handle primitives, arrays, plain objects, null, undefined, and nested structures. Do NOT use JSON.stringify.`,
    oracleSkill: makeSkill(
      'recursive-comparison',
      'Recursive Data Comparison',
      'Implementing deep equality checks for nested data structures',
      `When implementing deep equality:\n1. Handle identity first: if (a === b) return true\n2. Handle null/undefined: if either is null/undefined, return false (since they're not ===)\n3. Handle type mismatch: if typeof a !== typeof b, return false\n4. Handle arrays: check both are arrays, same length, and recursively compare elements\n5. Handle objects: get keys of both, check same length, and recursively compare values\n6. For primitives, === already handled them in step 1`,
      ['typescript', 'algorithms', 'comparison'],
    ),
    distractorTags: ['python', 'devops', 'security', 'api'],
    verify: {
      filesExist: ['deep-equal.ts'],
      fileContains: [
        { path: 'deep-equal.ts', pattern: 'deepEqual' },
        { path: 'deep-equal.ts', pattern: 'export' },
      ],
    },
  },
];
