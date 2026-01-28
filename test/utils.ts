/**
 * Test utilities and helpers
 */

// Simple test runner
let passed = 0;
let failed = 0;
let currentSuite = '';

export function suite(name: string) {
  currentSuite = name;
  console.log(`\n${name}`);
}

export function test(name: string, fn: () => void | Promise<void>) {
  const run = async () => {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed++;
      console.log(`  ✗ ${name}`);
      console.log(`    ${error instanceof Error ? error.message : error}`);
    }
  };
  return run();
}

export function assertEqual<T>(actual: T, expected: T, message?: string) {
  const actualStr = JSON.stringify(actual);
  const expectedStr = JSON.stringify(expected);
  if (actualStr !== expectedStr) {
    throw new Error(message || `Expected ${expectedStr}, got ${actualStr}`);
  }
}

export function assertDeepEqual<T>(actual: T, expected: T, message?: string) {
  assertEqual(actual, expected, message);
}

export function assertTrue(condition: boolean, message?: string) {
  if (!condition) {
    throw new Error(message || 'Expected true, got false');
  }
}

export function assertFalse(condition: boolean, message?: string) {
  if (condition) {
    throw new Error(message || 'Expected false, got true');
  }
}

export function assertNull(value: unknown, message?: string) {
  if (value !== null) {
    throw new Error(message || `Expected null, got ${JSON.stringify(value)}`);
  }
}

export function assertNotNull<T>(value: T | null | undefined, message?: string): asserts value is T {
  if (value === null || value === undefined) {
    throw new Error(message || 'Expected non-null value');
  }
}

export function assertThrows(fn: () => void, message?: string) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(message || 'Expected function to throw');
  }
}

export async function assertThrowsAsync(fn: () => Promise<void>, message?: string) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(message || 'Expected async function to throw');
  }
}

export function assertContains(str: string, substr: string, message?: string) {
  if (!str.includes(substr)) {
    throw new Error(message || `Expected "${str}" to contain "${substr}"`);
  }
}

export function assertArrayLength<T>(arr: T[], length: number, message?: string) {
  if (arr.length !== length) {
    throw new Error(message || `Expected array length ${length}, got ${arr.length}`);
  }
}

export function assertGreaterThan(actual: number, expected: number, message?: string) {
  if (actual <= expected) {
    throw new Error(message || `Expected ${actual} > ${expected}`);
  }
}

export function assertLessThan(actual: number, expected: number, message?: string) {
  if (actual >= expected) {
    throw new Error(message || `Expected ${actual} < ${expected}`);
  }
}

export function getResults() {
  return { passed, failed };
}

export function printSummary() {
  console.log(`\n${'='.repeat(40)}`);
  console.log(`${passed} passed, ${failed} failed`);
  console.log(`${'='.repeat(40)}\n`);
  return failed;
}

export function resetCounters() {
  passed = 0;
  failed = 0;
}
