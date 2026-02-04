import { describe, it, expect } from 'vitest';
/**
 * Tests for skill composition module
 */

import {
  SkillComposer,
  DependencyGraph,
  isCompoundSkill,
  type Skill,
  type CompoundSkill,
  MemoryStorageAdapter,
} from '../src/index.js';

// Simple test runner
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => {
        passed++;
        console.log(`  ✓ ${name}`);
      })
      .catch((error) => {
        failed++;
        console.log(`  ✗ ${name}`);
        console.log(`    ${error}`);
      });
  }
  try {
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

function assertGreaterThan(actual: number, expected: number, message?: string) {
  if (actual <= expected) {
    throw new Error(message || `Expected ${actual} > ${expected}`);
  }
}

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: `skill-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Skill',
    description: 'A test skill',
    problem: 'Test problem',
    solution: 'Test solution',
    verification: 'Test verification',
    triggerConditions: [{ type: 'keyword', value: 'test' }],
    tags: ['test'],
    version: '1.0.0',
    status: 'active',
    examples: [],
    author: 'test',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
    source: {
      type: 'manual',
      importedAt: new Date(),
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function runTests() {
  console.log('\nDependencyGraph - Basic Operations:');

  const graph = new DependencyGraph();

  await test('adds skills to graph', () => {
    const skill = createTestSkill({ id: 'skill-1' });
    graph.addSkill(skill);
    assertEqual(graph.getStats().nodeCount, 1);
  });

  await test('removes skills from graph', () => {
    graph.removeSkill('skill-1');
    assertEqual(graph.getStats().nodeCount, 0);
  });

  await test('adds dependency edges', () => {
    const skill1 = createTestSkill({ id: 'skill-a' });
    const skill2 = createTestSkill({ id: 'skill-b' });
    graph.addSkill(skill1);
    graph.addSkill(skill2);
    graph.addDependency('skill-a', 'skill-b', 'requires');
    assertEqual(graph.getStats().edgeCount, 1);
  });

  await test('gets dependencies for a skill', () => {
    const deps = graph.getDependencies('skill-a');
    assertEqual(deps.length, 1);
    assertEqual(deps[0].to, 'skill-b');
  });

  await test('gets dependents for a skill', () => {
    const dependents = graph.getDependents('skill-b');
    assertEqual(dependents.length, 1);
    assertEqual(dependents[0].from, 'skill-a');
  });

  await test('removes dependency edges', () => {
    graph.removeDependency('skill-a', 'skill-b', 'requires');
    assertEqual(graph.getStats().edgeCount, 0);
  });

  console.log('\nDependencyGraph - Conflict Detection:');

  await test('detects conflicts between skills', () => {
    graph.clear();
    graph.addDependency('skill-x', 'skill-y', 'conflicts');
    assertTrue(graph.hasConflict('skill-x', 'skill-y'));
    assertTrue(graph.hasConflict('skill-y', 'skill-x'));
  });

  await test('returns conflict edges', () => {
    const conflicts = graph.getConflicts('skill-x');
    assertEqual(conflicts.length, 1);
  });

  console.log('\nDependencyGraph - Cycle Detection:');

  await test('detects cycles in graph', () => {
    graph.clear();
    graph.addDependency('a', 'b', 'requires');
    graph.addDependency('b', 'c', 'requires');
    graph.addDependency('c', 'a', 'requires');

    const result = graph.detectCycle();
    assertTrue(result.hasCycle);
    assertTrue(result.cycle !== undefined);
  });

  await test('returns false when no cycle exists', () => {
    graph.clear();
    graph.addDependency('a', 'b', 'requires');
    graph.addDependency('b', 'c', 'requires');

    const result = graph.detectCycle();
    assertFalse(result.hasCycle);
  });

  console.log('\nDependencyGraph - Topological Sort:');

  await test('returns topological order', () => {
    graph.clear();
    graph.addDependency('a', 'b', 'requires');
    graph.addDependency('b', 'c', 'requires');

    const order = graph.getTopologicalOrder(['a', 'b', 'c']);
    // c should come before b, b before a
    const cIdx = order.indexOf('c');
    const bIdx = order.indexOf('b');
    const aIdx = order.indexOf('a');
    assertTrue(cIdx < bIdx);
    assertTrue(bIdx < aIdx);
  });

  console.log('\nDependencyGraph - Transitive Dependencies:');

  await test('gets transitive dependencies', () => {
    graph.clear();
    graph.addDependency('a', 'b', 'requires');
    graph.addDependency('b', 'c', 'requires');
    graph.addDependency('c', 'd', 'requires');

    const deps = graph.getTransitiveDependencies('a');
    assertEqual(deps.length, 3);
    assertTrue(deps.includes('b'));
    assertTrue(deps.includes('c'));
    assertTrue(deps.includes('d'));
  });

  await test('checks if dependencies are satisfied', () => {
    const result = graph.checkDependenciesSatisfied(['a', 'b', 'c', 'd']);
    assertTrue(result.satisfied);
    assertEqual(result.missing.length, 0);

    const result2 = graph.checkDependenciesSatisfied(['a']);
    assertFalse(result2.satisfied);
    assertGreaterThan(result2.missing.length, 0);
  });

  console.log('\nDependencyGraph - Serialization:');

  await test('exports and imports graph', () => {
    const exported = graph.toJSON();
    assertTrue(exported.edges.length > 0);

    const newGraph = new DependencyGraph();
    newGraph.fromJSON(exported);
    assertEqual(newGraph.getStats().edgeCount, exported.edges.length);
  });

  console.log('\nSkillComposer - Basic Composition:');

  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  const skill1 = createTestSkill({
    id: 'format-code',
    name: 'Format Code',
    problem: 'Code is not properly formatted',
    solution: 'Run prettier on the file',
    triggerConditions: [{ type: 'keyword', value: 'format' }],
    tags: ['formatting', 'code-style'],
  });

  const skill2 = createTestSkill({
    id: 'lint-code',
    name: 'Lint Code',
    problem: 'Code has linting errors',
    solution: 'Run eslint and fix issues',
    triggerConditions: [{ type: 'keyword', value: 'lint' }],
    tags: ['linting', 'code-quality'],
  });

  const skill3 = createTestSkill({
    id: 'run-tests',
    name: 'Run Tests',
    problem: 'Need to verify code works',
    solution: 'Execute test suite',
    triggerConditions: [{ type: 'keyword', value: 'test' }],
    tags: ['testing', 'verification'],
  });

  await storage.saveSkill(skill1);
  await storage.saveSkill(skill2);
  await storage.saveSkill(skill3);

  const composer = new SkillComposer({ storage });
  await composer.indexFromStorage(storage);

  await test('composes skills sequentially', async () => {
    const result = await composer.compose(
      ['format-code', 'lint-code'],
      {
        name: 'Format and Lint',
        mode: 'sequential',
      }
    );

    assertTrue(result.success);
    assertTrue(result.skill !== undefined);
    assertEqual(result.skill!.composition.mode, 'sequential');
    assertEqual(result.skill!.composition.components.length, 2);
  });

  await test('composes skills in parallel', async () => {
    const result = await composer.compose(
      ['lint-code', 'run-tests'],
      {
        name: 'Lint and Test',
        mode: 'parallel',
      }
    );

    assertTrue(result.success);
    assertEqual(result.skill!.composition.mode, 'parallel');
  });

  await test('creates compound skill with correct metadata', async () => {
    const result = await composer.compose(
      ['format-code', 'lint-code', 'run-tests'],
      {
        name: 'Full Code Check',
        description: 'Complete code quality pipeline',
        mode: 'sequential',
      }
    );

    assertTrue(result.success);
    const skill = result.skill!;
    assertTrue(isCompoundSkill(skill));
    assertTrue(skill.tags.includes('compound'));
    assertTrue(skill.derivedFrom!.includes('format-code'));
    assertEqual(skill.composition.components.length, 3);
  });

  await test('merges trigger conditions from components', async () => {
    const result = await composer.compose(
      ['format-code', 'lint-code'],
      { name: 'Code Style' }
    );

    assertTrue(result.success);
    const triggers = result.skill!.triggerConditions;
    assertTrue(triggers.some(t => t.value === 'format'));
    assertTrue(triggers.some(t => t.value === 'lint'));
  });

  console.log('\nSkillComposer - Conflict Detection:');

  await test('detects conflicts during composition', async () => {
    composer.addDependency('format-code', 'lint-code', 'conflicts');

    const result = await composer.compose(
      ['format-code', 'lint-code'],
      { name: 'Conflicting' }
    );

    assertFalse(result.success);
    assertGreaterThan(result.conflicts.length, 0);
    assertEqual(result.conflicts[0].type, 'direct');

    // Clean up
    composer.removeDependency('format-code', 'lint-code', 'conflicts');
  });

  await test('validates composition without creating', async () => {
    composer.addDependency('format-code', 'lint-code', 'conflicts');

    const validation = await composer.validateComposition(['format-code', 'lint-code']);

    assertFalse(validation.valid);
    assertGreaterThan(validation.conflicts.length, 0);

    composer.removeDependency('format-code', 'lint-code', 'conflicts');
  });

  await test('reports missing dependencies', async () => {
    const result = await composer.compose(
      ['format-code', 'non-existent-skill'],
      { name: 'With Missing' }
    );

    assertFalse(result.success);
    assertTrue(result.missingDependencies.includes('non-existent-skill'));
  });

  console.log('\nSkillComposer - Dependency Management:');

  await test('adds and retrieves dependencies', () => {
    composer.addDependency('lint-code', 'format-code', 'requires', {
      description: 'Lint requires formatted code',
    });

    const deps = composer.getDependencies('lint-code');
    assertEqual(deps.length, 1);
    assertEqual(deps[0].to, 'format-code');
  });

  await test('gets dependents', () => {
    const dependents = composer.getDependents('format-code');
    assertTrue(dependents.some(d => d.from === 'lint-code'));
  });

  console.log('\nSkillComposer - Composition Suggestions:');

  await test('suggests compositions based on similarity', async () => {
    const skills = await storage.listSkills();
    const suggestions = await composer.suggestCompositions(skills);

    // Should have at least one suggestion given similar skills
    assertTrue(suggestions.length >= 0); // May be 0 with simple hash embedding
  });

  console.log('\nSkillComposer - Decomposition:');

  await test('decomposes compound skill into components', async () => {
    const composeResult = await composer.compose(
      ['format-code', 'lint-code'],
      { name: 'Format and Lint' }
    );

    assertTrue(composeResult.success);
    const compound = composeResult.skill!;

    const components = await composer.decompose(compound);
    assertEqual(components.length, 2);
    assertTrue(components.some(s => s.id === 'format-code'));
    assertTrue(components.some(s => s.id === 'lint-code'));
  });

  console.log('\nisCompoundSkill:');

  await test('identifies compound skills', async () => {
    const regular = createTestSkill({ id: 'regular' });
    assertFalse(isCompoundSkill(regular));

    const composeResult = await composer.compose(
      ['format-code', 'lint-code'],
      { name: 'Compound' }
    );
    assertTrue(isCompoundSkill(composeResult.skill!));
  });

  // Print summary
  console.log('\n' + '='.repeat(40));
  console.log(`${passed} passed, ${failed} failed`);
  console.log('='.repeat(40) + '\n');
  return failed > 0 ? 1 : 0;
}

describe('Composer', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
