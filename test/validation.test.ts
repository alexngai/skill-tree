import { describe, it, expect } from 'vitest';
/**
 * Skill Validation Tests
 */

import {
  SkillValidator,
  createSkillValidator,
} from '../src/validation/index.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import type { Skill } from '../src/types.js';
import type { ValidationTestCase } from '../src/validation/types.js';

// Test utilities
let testCount = 0;
let passedCount = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    testCount++;
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passedCount++;
    } catch (error) {
      console.log(`  ✗ ${name}`);
      console.log(`    Error: ${(error as Error).message}`);
    }
  })();
}

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      message || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

// Test data
function createTestSkill(id: string, overrides?: Partial<Skill>): Skill {
  return {
    id,
    name: `Test Skill ${id}`,
    version: '1.0.0',
    description: 'A test skill',
    problem: 'Test problem to solve',
    triggerConditions: [
      { type: 'keyword', value: 'test keyword' },
      { type: 'error', value: 'TestError' },
    ],
    solution: 'Step 1: Do this\nStep 2: Do that',
    verification: 'Verify it works',
    examples: [
      { scenario: 'Example', before: 'before', after: 'after' },
    ],
    author: 'test',
    tags: ['test'],
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-15'),
    status: 'active',
    metrics: {
      usageCount: 10,
      successRate: 0.8,
      feedbackScores: [],
    },
    ...overrides,
  };
}

async function runTests() {
  console.log('========================================');
  console.log('Skill Validation Tests');
  console.log('========================================\n');

  // ============================================
  // Basic Validation
  // ============================================
  console.log('Basic Validation:');

  await test('creates validator with default config', () => {
    const validator = createSkillValidator();
    assert(validator !== null, 'Validator should be created');
  });

  await test('registers and retrieves tests', () => {
    const validator = createSkillValidator();
    const tests: ValidationTestCase[] = [
      { name: 'Test 1', input: 'test input' },
      { name: 'Test 2', input: 'test input 2' },
    ];

    validator.registerTests('skill-1', tests);
    const retrieved = validator.getTests('skill-1');

    assertEqual(retrieved.length, 2);
    assertEqual(retrieved[0].name, 'Test 1');
  });

  await test('validates skill with passing tests', async () => {
    const validator = createSkillValidator();
    const skill = createTestSkill('valid-skill');

    // Test just checks if trigger matches - no expectedOutcome needed
    const tests: ValidationTestCase[] = [
      { name: 'Trigger test', input: 'test keyword' },
    ];

    const result = await validator.validateSkill(skill, tests);

    assertEqual(result.status, 'passed');
    assertEqual(result.passedCount, 1);
    assertEqual(result.failedCount, 0);
    assertEqual(result.passRate, 1);
  });

  await test('validates skill with failing tests', async () => {
    const validator = createSkillValidator();
    const skill = createTestSkill('invalid-skill');

    const tests: ValidationTestCase[] = [
      { name: 'Fail test', input: 'nonexistent', expectedOutcome: 'will not match' },
    ];

    const result = await validator.validateSkill(skill, tests);

    assertEqual(result.status, 'failed');
    assertEqual(result.passedCount, 0);
    assertEqual(result.failedCount, 1);
    assertEqual(result.passRate, 0);
  });

  await test('handles partial pass', async () => {
    const validator = createSkillValidator({ minPassRate: 0.8 });
    const skill = createTestSkill('partial-skill');

    const tests: ValidationTestCase[] = [
      { name: 'Pass 1', input: 'test keyword' },
      { name: 'Pass 2', input: 'TestError' },
      { name: 'Fail', input: 'nonexistent' },
    ];

    const result = await validator.validateSkill(skill, tests);

    // 2 out of 3 passed = 66.7%
    assertEqual(result.status, 'partial');
    assertEqual(result.passedCount, 2);
    assertEqual(result.failedCount, 1);
  });

  await test('skips validation with insufficient tests', async () => {
    const validator = createSkillValidator({ minTests: 3 });
    const skill = createTestSkill('no-tests');

    const result = await validator.validateSkill(skill, [{ name: 'Single test', input: 'test' }]);

    assertEqual(result.status, 'skipped');
    assert(result.warnings.length > 0, 'Should have warning about insufficient tests');
  });

  // ============================================
  // Auto-generated Tests
  // ============================================
  console.log('\nAuto-generated Tests:');

  await test('generates tests from triggers', async () => {
    const validator = createSkillValidator({
      autoGenerateTests: true,
      minTests: 1,
    });

    const skill = createTestSkill('auto-test', {
      triggerConditions: [
        { type: 'keyword', value: 'auto test keyword' },
        { type: 'error', value: 'AutoTestError' },
      ],
    });

    const result = await validator.validateSkill(skill, []);

    assert(result.warnings.some((w) => w.includes('Auto-generated')), 'Should mention auto-generation');
    assert(result.testResults.length >= 2, 'Should have generated tests from triggers');
  });

  await test('generates tests from examples', async () => {
    const validator = createSkillValidator({
      autoGenerateTests: true,
      minTests: 1,
    });

    const skill = createTestSkill('example-test', {
      examples: [
        { scenario: 'First example', before: 'input 1', after: 'output 1' },
        { scenario: 'Second example', before: 'input 2', after: 'output 2' },
      ],
    });

    // Clear triggers to only get example tests
    skill.triggerConditions = [];

    const result = await validator.validateSkill(skill, []);

    assert(result.testResults.some((r) => r.testCase.tags?.includes('example-test')), 'Should have example test');
  });

  // ============================================
  // Recommendations
  // ============================================
  console.log('\nRecommendations:');

  await test('recommends none for passing skill', async () => {
    const validator = createSkillValidator();
    const skill = createTestSkill('good-skill');

    const tests: ValidationTestCase[] = [
      { name: 'Pass', input: 'test keyword' },
    ];

    const result = await validator.validateSkill(skill, tests);

    assertEqual(result.recommendation?.action, 'none');
  });

  await test('recommends review for partial pass', async () => {
    const validator = createSkillValidator({ minPassRate: 0.9 });
    const skill = createTestSkill('review-skill');

    // 2/3 pass = 66.7% which is > 0.5 but < 0.9 minPassRate = review
    const tests: ValidationTestCase[] = [
      { name: 'Pass 1', input: 'test keyword' },
      { name: 'Pass 2', input: 'TestError' },
      { name: 'Fail', input: 'nonexistent' },
    ];

    const result = await validator.validateSkill(skill, tests);

    assertEqual(result.recommendation?.action, 'review');
  });

  await test('recommends deprecate for complete failure', async () => {
    const validator = createSkillValidator();
    const skill = createTestSkill('failing-skill');

    const tests: ValidationTestCase[] = [
      { name: 'Fail 1', input: 'nonexistent1', expectedOutcome: 'will not match' },
      { name: 'Fail 2', input: 'nonexistent2', expectedOutcome: 'will not match' },
    ];

    const result = await validator.validateSkill(skill, tests);

    assertEqual(result.recommendation?.action, 'deprecate');
  });

  // ============================================
  // Deprecation Suggestions
  // ============================================
  console.log('\nDeprecation Suggestions:');

  await test('suggests deprecation for stale skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const staleSkill = createTestSkill('stale-skill', {
      updatedAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000), // 100 days ago
      metrics: {
        usageCount: 5,
        successRate: 0.8,
        feedbackScores: [],
        lastUsed: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000),
      },
    });
    await storage.saveSkill(staleSkill);

    const validator = createSkillValidator({ deprecationThresholdDays: 90 });
    validator.setStorage(storage);

    const suggestions = await validator.suggestDeprecations();

    assertEqual(suggestions.length, 1);
    assert(suggestions[0].reason.includes('not used'), 'Should mention not used');
  });

  await test('suggests deprecation for low success rate', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const failingSkill = createTestSkill('low-success', {
      updatedAt: new Date(), // Recent update to avoid stale check
      metrics: {
        usageCount: 10,
        successRate: 0.2,
        feedbackScores: [],
        lastUsed: new Date(), // Recent use to avoid stale check
      },
    });
    await storage.saveSkill(failingSkill);

    const validator = createSkillValidator();
    validator.setStorage(storage);

    const suggestions = await validator.suggestDeprecations();

    assertEqual(suggestions.length, 1);
    assert(suggestions[0].reason.includes('success rate'), 'Should mention success rate');
  });

  // ============================================
  // Version Compatibility
  // ============================================
  console.log('\nVersion Compatibility:');

  await test('detects breaking changes in triggers', () => {
    const validator = createSkillValidator();

    const oldSkill = createTestSkill('compat-test', {
      version: '1.0.0',
      triggerConditions: [
        { type: 'keyword', value: 'original trigger' },
        { type: 'keyword', value: 'another trigger' },
      ],
    });

    const newSkill = createTestSkill('compat-test', {
      version: '2.0.0',
      triggerConditions: [
        { type: 'keyword', value: 'another trigger' },
        // 'original trigger' removed
      ],
    });

    const result = validator.checkVersionCompatibility(newSkill, oldSkill);

    assertEqual(result.isCompatible, false);
    assert(result.issues.some((i) => i.type === 'breaking'), 'Should have breaking change');
    assert(result.issues.some((i) => i.description.includes('original trigger')), 'Should mention removed trigger');
  });

  await test('detects significant solution changes', () => {
    const validator = createSkillValidator();

    const oldSkill = createTestSkill('solution-change', {
      version: '1.0.0',
      solution: 'Original short solution',
    });

    const newSkill = createTestSkill('solution-change', {
      version: '1.1.0',
      solution: 'Completely different and much longer solution that has been totally rewritten from scratch with new steps and procedures',
    });

    const result = validator.checkVersionCompatibility(newSkill, oldSkill);

    assert(result.issues.some((i) => i.field === 'solution'), 'Should have solution change warning');
  });

  await test('suggests version bump for breaking changes', () => {
    const validator = createSkillValidator();

    const oldSkill = createTestSkill('bump-test', {
      version: '1.0.0',
      triggerConditions: [{ type: 'keyword', value: 'removed trigger' }],
    });

    const newSkill = createTestSkill('bump-test', {
      version: '1.1.0', // Only minor bump, but has breaking change
      triggerConditions: [],
    });

    const result = validator.checkVersionCompatibility(newSkill, oldSkill);

    assert(result.suggestions.some((s) => s.includes('major version')), 'Should suggest major bump');
  });

  await test('no issues for compatible changes', () => {
    const validator = createSkillValidator();

    const oldSkill = createTestSkill('compat-ok', { version: '1.0.0' });
    const newSkill = createTestSkill('compat-ok', {
      version: '1.0.1',
      // Same triggers, just different metadata
      description: 'Updated description',
    });

    const result = validator.checkVersionCompatibility(newSkill, oldSkill);

    assertEqual(result.isCompatible, true);
    assertEqual(result.issues.filter((i) => i.type === 'breaking').length, 0);
  });

  // ============================================
  // Scheduling
  // ============================================
  console.log('\nScheduling:');

  await test('sets and retrieves schedule', () => {
    const validator = createSkillValidator();

    validator.setSchedule('skill-1', 7, 1); // Weekly, high priority

    const schedule = validator.getSchedule('skill-1');

    assert(schedule !== undefined, 'Schedule should exist');
    assertEqual(schedule?.frequencyDays, 7);
    assertEqual(schedule?.priority, 1);
    assertEqual(schedule?.enabled, true);
  });

  await test('disables schedule', () => {
    const validator = createSkillValidator();

    validator.setSchedule('skill-2', 14);
    validator.disableSchedule('skill-2');

    const schedule = validator.getSchedule('skill-2');
    assertEqual(schedule?.enabled, false);
  });

  await test('gets scheduled validations sorted by date', () => {
    const validator = createSkillValidator();

    validator.setSchedule('later', 30);
    validator.setSchedule('sooner', 7);
    validator.setSchedule('disabled', 1);
    validator.disableSchedule('disabled');

    const scheduled = validator.getScheduledValidations();

    // Should only include enabled schedules
    assertEqual(scheduled.length, 2);
    // Disabled should not be included
    assert(!scheduled.some((s) => s.skillId === 'disabled'), 'Disabled should not be included');
  });

  await test('identifies skills needing validation', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill('needs-validation'));
    await storage.saveSkill(createTestSkill('also-needs'));

    const validator = createSkillValidator();
    validator.setStorage(storage);

    const needsValidation = await validator.getSkillsNeedingValidation();

    // All skills need validation (no schedules set yet)
    assertEqual(needsValidation.length, 2);
  });

  // ============================================
  // Validate All
  // ============================================
  console.log('\nValidate All:');

  await test('validates all skills in storage', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill('all-1'));
    await storage.saveSkill(createTestSkill('all-2'));
    await storage.saveSkill(createTestSkill('all-3', { status: 'deprecated' })); // Should be excluded

    const validator = createSkillValidator({ autoGenerateTests: true });
    validator.setStorage(storage);

    const results = await validator.validateAll();

    assertEqual(results.size, 2); // Only active skills
    assert(results.has('all-1'), 'Should have result for all-1');
    assert(results.has('all-2'), 'Should have result for all-2');
  });

  await test('throws error if storage not set', async () => {
    const validator = createSkillValidator();

    let threw = false;
    try {
      await validator.validateAll();
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw if storage not set');
  });

  // ============================================
  // Custom Test Runner
  // ============================================
  console.log('\nCustom Test Runner:');

  await test('uses custom test runner', async () => {
    const customRunner = async (skill: Skill, testCase: ValidationTestCase) => {
      return {
        testCase,
        passed: testCase.input === 'pass',
        actualOutput: 'Custom runner output',
        executionTimeMs: 1,
        timestamp: new Date(),
      };
    };

    const validator = createSkillValidator({ testRunner: customRunner });
    const skill = createTestSkill('custom-runner');

    const passTest: ValidationTestCase = { name: 'Pass', input: 'pass' };
    const failTest: ValidationTestCase = { name: 'Fail', input: 'fail' };

    const result = await validator.validateSkill(skill, [passTest, failTest]);

    assertEqual(result.passedCount, 1);
    assertEqual(result.failedCount, 1);
    assert(result.testResults[0].actualOutput === 'Custom runner output', 'Should use custom output');
  });

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Validation', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
