/**
 * Tests for semantic versioning utilities
 */

import {
  parseVersion,
  formatVersion,
  isValidVersion,
  compareVersions,
  bumpVersion,
  satisfiesRange,
  getLatestVersion,
  sortVersions,
} from '../src/versioning/semver.js';

// Simple test runner
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${error}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(condition: boolean, message?: string) {
  if (!condition) {
    throw new Error(message || 'Expected true, got false');
  }
}

function assertFalse(condition: boolean, message?: string) {
  if (condition) {
    throw new Error(message || 'Expected false, got true');
  }
}

console.log('\nSemver Tests\n');

// parseVersion tests
console.log('parseVersion:');
test('parses basic version', () => {
  const parsed = parseVersion('1.2.3');
  assertEqual(parsed.major, 1);
  assertEqual(parsed.minor, 2);
  assertEqual(parsed.patch, 3);
});

test('parses version with prerelease', () => {
  const parsed = parseVersion('1.2.3-alpha.1');
  assertEqual(parsed.major, 1);
  assertEqual(parsed.minor, 2);
  assertEqual(parsed.patch, 3);
  assertEqual(parsed.prerelease, 'alpha.1');
});

test('parses version with build metadata', () => {
  const parsed = parseVersion('1.2.3+build.123');
  assertEqual(parsed.major, 1);
  assertEqual(parsed.build, 'build.123');
});

test('throws on invalid version', () => {
  let threw = false;
  try {
    parseVersion('invalid');
  } catch {
    threw = true;
  }
  assertTrue(threw);
});

// formatVersion tests
console.log('\nformatVersion:');
test('formats basic version', () => {
  assertEqual(formatVersion({ major: 1, minor: 2, patch: 3 }), '1.2.3');
});

test('formats version with prerelease', () => {
  assertEqual(formatVersion({ major: 1, minor: 2, patch: 3, prerelease: 'beta' }), '1.2.3-beta');
});

// isValidVersion tests
console.log('\nisValidVersion:');
test('returns true for valid versions', () => {
  assertTrue(isValidVersion('1.0.0'));
  assertTrue(isValidVersion('0.0.1'));
  assertTrue(isValidVersion('10.20.30'));
  assertTrue(isValidVersion('1.0.0-alpha'));
});

test('returns false for invalid versions', () => {
  assertFalse(isValidVersion('1.0'));
  assertFalse(isValidVersion('v1.0.0'));
  assertFalse(isValidVersion('1.0.0.0'));
  assertFalse(isValidVersion('invalid'));
});

// compareVersions tests
console.log('\ncompareVersions:');
test('compares major versions', () => {
  assertEqual(compareVersions('2.0.0', '1.0.0'), 1);
  assertEqual(compareVersions('1.0.0', '2.0.0'), -1);
});

test('compares minor versions', () => {
  assertEqual(compareVersions('1.2.0', '1.1.0'), 1);
  assertEqual(compareVersions('1.1.0', '1.2.0'), -1);
});

test('compares patch versions', () => {
  assertEqual(compareVersions('1.0.2', '1.0.1'), 1);
  assertEqual(compareVersions('1.0.1', '1.0.2'), -1);
});

test('returns 0 for equal versions', () => {
  assertEqual(compareVersions('1.2.3', '1.2.3'), 0);
});

test('prerelease is less than release', () => {
  assertEqual(compareVersions('1.0.0', '1.0.0-alpha'), 1);
  assertEqual(compareVersions('1.0.0-alpha', '1.0.0'), -1);
});

// bumpVersion tests
console.log('\nbumpVersion:');
test('bumps major version', () => {
  assertEqual(bumpVersion('1.2.3', 'major'), '2.0.0');
});

test('bumps minor version', () => {
  assertEqual(bumpVersion('1.2.3', 'minor'), '1.3.0');
});

test('bumps patch version', () => {
  assertEqual(bumpVersion('1.2.3', 'patch'), '1.2.4');
});

test('adds prerelease', () => {
  assertEqual(bumpVersion('1.2.3', 'prerelease'), '1.2.3-alpha.1');
});

// satisfiesRange tests
console.log('\nsatisfiesRange:');
test('satisfies exact version', () => {
  assertTrue(satisfiesRange('1.2.3', '1.2.3'));
  assertFalse(satisfiesRange('1.2.4', '1.2.3'));
});

test('satisfies caret range', () => {
  assertTrue(satisfiesRange('1.2.5', '^1.2.3'));
  assertTrue(satisfiesRange('1.9.0', '^1.2.3'));
  assertFalse(satisfiesRange('2.0.0', '^1.2.3'));
});

test('satisfies tilde range', () => {
  assertTrue(satisfiesRange('1.2.5', '~1.2.3'));
  assertFalse(satisfiesRange('1.3.0', '~1.2.3'));
});

test('satisfies greater/less than', () => {
  assertTrue(satisfiesRange('1.2.4', '>1.2.3'));
  assertFalse(satisfiesRange('1.2.3', '>1.2.3'));
  assertTrue(satisfiesRange('1.2.3', '>=1.2.3'));
  assertTrue(satisfiesRange('1.2.2', '<1.2.3'));
});

test('satisfies x-range', () => {
  assertTrue(satisfiesRange('1.2.3', '1.x'));
  assertTrue(satisfiesRange('1.9.9', '1.x'));
  assertFalse(satisfiesRange('2.0.0', '1.x'));
  assertTrue(satisfiesRange('1.2.9', '1.2.x'));
});

// getLatestVersion tests
console.log('\ngetLatestVersion:');
test('gets latest version', () => {
  assertEqual(getLatestVersion(['1.0.0', '2.0.0', '1.5.0']), '2.0.0');
  assertEqual(getLatestVersion(['0.1.0', '0.2.0', '0.1.5']), '0.2.0');
});

test('returns null for empty array', () => {
  assertEqual(getLatestVersion([]), null);
});

// sortVersions tests
console.log('\nsortVersions:');
test('sorts versions ascending', () => {
  const sorted = sortVersions(['2.0.0', '1.0.0', '1.5.0', '0.1.0']);
  assertEqual(sorted, ['0.1.0', '1.0.0', '1.5.0', '2.0.0']);
});

// Summary
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
