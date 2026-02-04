import { describe, it, expect } from 'vitest';
/**
 * Tests for lineage tracking
 */

import { suite, test, assertEqual, assertTrue, assertNotNull, assertArrayLength, assertThrowsAsync, printSummary } from './utils.js';
import { LineageTracker } from '../src/versioning/lineage.js';
import { MemoryStorageAdapter } from '../src/storage/index.js';
import type { Skill } from '../src/types.js';

// Helper to create a sample skill
function createSampleSkill(overrides?: Partial<Skill>): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    version: '1.0.0',
    description: 'A test skill',
    problem: 'Test problem',
    triggerConditions: [{ type: 'error', value: 'test error' }],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: 'test',
    tags: ['test'],
    createdAt: new Date('2024-01-15T10:00:00Z'),
    updatedAt: new Date('2024-01-15T10:00:00Z'),
    status: 'active',
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    ...overrides,
  };
}

async function runTests() {
  // ==========================================================================
  // LineageTracker Tests
  // ==========================================================================

  suite('LineageTracker - Version Creation:');

  await test('creates new version with patch bump', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    const updated = await tracker.createVersion('test-skill', {
      solution: 'Updated solution',
    }, { bumpType: 'patch' });

    assertEqual(updated.version, '1.0.1');
    assertEqual(updated.parentVersion, '1.0.0');
    assertEqual(updated.solution, 'Updated solution');
  });

  await test('creates new version with minor bump', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    const updated = await tracker.createVersion('test-skill', {
      solution: 'New feature solution',
    }, { bumpType: 'minor' });

    assertEqual(updated.version, '1.1.0');
  });

  await test('creates new version with major bump', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.5.3' }));

    const updated = await tracker.createVersion('test-skill', {
      solution: 'Breaking change solution',
    }, { bumpType: 'major' });

    assertEqual(updated.version, '2.0.0');
  });

  await test('auto-infers bump type from changes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    // Breaking change -> major
    const major = await tracker.createVersion('test-skill', {}, {
      changes: { breakingChanges: ['Removed old API'] },
    });
    assertEqual(major.version, '2.0.0');

    // New feature -> minor
    const minor = await tracker.createVersion('test-skill', {}, {
      changes: { newFeatures: ['Added new method'] },
    });
    assertEqual(minor.version, '2.1.0');

    // Bug fix -> patch
    const patch = await tracker.createVersion('test-skill', {}, {
      changes: { bugFixes: ['Fixed edge case'] },
    });
    assertEqual(patch.version, '2.1.1');
  });

  await test('throws for non-existent skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await assertThrowsAsync(async () => {
      await tracker.createVersion('non-existent', { solution: 'test' });
    });
  });

  await test('preserves other skill fields', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    const original = createSampleSkill({
      version: '1.0.0',
      tags: ['typescript', 'debugging'],
      author: 'original-author',
    });
    await storage.saveSkill(original);

    const updated = await tracker.createVersion('test-skill', {
      solution: 'New solution',
    }, { bumpType: 'patch' });

    assertEqual(updated.tags, ['typescript', 'debugging']);
    assertEqual(updated.author, 'original-author');
    assertEqual(updated.id, 'test-skill');
  });

  // ==========================================================================
  // Fork Tests
  // ==========================================================================

  suite('LineageTracker - Forking:');

  await test('forks skill with new ID', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({
      version: '2.0.0',
      solution: 'Original solution',
    }));

    const forked = await tracker.forkSkill('test-skill', {
      newId: 'forked-skill',
      reason: 'Specialized for React',
    });

    assertEqual(forked.id, 'forked-skill');
    assertEqual(forked.version, '1.0.0'); // Resets to 1.0.0
    assertEqual(forked.status, 'draft');
    assertNotNull(forked.derivedFrom);
    assertTrue(forked.derivedFrom!.includes('test-skill'));
    assertEqual(forked.solution, 'Original solution');
  });

  await test('forks with custom name', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ name: 'Original Skill' }));

    const forked = await tracker.forkSkill('test-skill', {
      newId: 'forked-skill',
      newName: 'React Variant',
      reason: 'React-specific version',
    });

    assertEqual(forked.name, 'React Variant');
  });

  await test('forks from specific version', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0', solution: 'V1 solution' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0', solution: 'V2 solution' }));

    const forked = await tracker.forkSkill('test-skill', {
      newId: 'forked-skill',
      fromVersion: '1.0.0',
      reason: 'Fork from v1',
    });

    assertEqual(forked.solution, 'V1 solution');
  });

  await test('throws when forking non-existent skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await assertThrowsAsync(async () => {
      await tracker.forkSkill('non-existent', {
        newId: 'forked',
        reason: 'test',
      });
    });
  });

  await test('resets metrics on fork', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({
      metrics: { usageCount: 100, successRate: 0.95, feedbackScores: [5, 5, 5] },
    }));

    const forked = await tracker.forkSkill('test-skill', {
      newId: 'forked-skill',
      reason: 'test',
    });

    assertEqual(forked.metrics.usageCount, 0);
    assertEqual(forked.metrics.successRate, 0);
    assertArrayLength(forked.metrics.feedbackScores, 0);
  });

  // ==========================================================================
  // Rollback Tests
  // ==========================================================================

  suite('LineageTracker - Rollback:');

  await test('rolls back to previous version', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0', solution: 'V1 solution' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0', solution: 'V2 solution' }));

    const rolledBack = await tracker.rollback('test-skill', '1.0.0');

    assertEqual(rolledBack.solution, 'V1 solution');
    assertEqual(rolledBack.version, '2.0.1'); // New patch version
    assertEqual(rolledBack.parentVersion, '2.0.0');
  });

  await test('throws when rolling back to non-existent version', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    await assertThrowsAsync(async () => {
      await tracker.rollback('test-skill', '0.5.0');
    });
  });

  // ==========================================================================
  // Version Comparison Tests
  // ==========================================================================

  suite('LineageTracker - Version Comparison:');

  await test('compares two versions', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({
      version: '1.0.0',
      solution: 'Original solution',
      tags: ['tag1'],
    }));
    await storage.saveSkill(createSampleSkill({
      version: '2.0.0',
      solution: 'Updated solution',
      tags: ['tag1', 'tag2'],
    }));

    const diff = await tracker.compareVersions('test-skill', '1.0.0', '2.0.0');

    assertEqual(diff.versionA, '1.0.0');
    assertEqual(diff.versionB, '2.0.0');
    assertNotNull(diff.changes);

    // Should detect solution changed
    const solutionChange = diff.changes.modified.find(m => m.field === 'solution');
    assertNotNull(solutionChange);
    assertEqual(solutionChange!.oldValue, 'Original solution');
    assertEqual(solutionChange!.newValue, 'Updated solution');

    // Should detect tag added
    const tagAdded = diff.changes.added.find(a => a.type === 'tag' && a.value === 'tag2');
    assertNotNull(tagAdded);
  });

  await test('detects trigger condition changes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({
      version: '1.0.0',
      triggerConditions: [{ type: 'error', value: 'old error' }],
    }));
    await storage.saveSkill(createSampleSkill({
      version: '2.0.0',
      triggerConditions: [
        { type: 'error', value: 'old error' },
        { type: 'pattern', value: 'new pattern' },
      ],
    }));

    const diff = await tracker.compareVersions('test-skill', '1.0.0', '2.0.0');

    const added = diff.changes.added.find(a => a.type === 'triggerCondition');
    assertNotNull(added);
    assertTrue(added!.value.includes('pattern'));
  });

  await test('throws for non-existent versions in comparison', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    await assertThrowsAsync(async () => {
      await tracker.compareVersions('test-skill', '1.0.0', '9.9.9');
    });
  });

  // ==========================================================================
  // Lineage Tree Tests
  // ==========================================================================

  suite('LineageTracker - Lineage Tree:');

  await test('gets lineage tree', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '1.1.0' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0' }));

    const tree = await tracker.getLineageTree('test-skill');

    assertNotNull(tree);
    assertEqual(tree!.skillId, 'test-skill');
    assertArrayLength(tree!.versions, 3);
  });

  await test('returns null for non-existent skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    const tree = await tracker.getLineageTree('non-existent');
    assertEqual(tree, null);
  });

  await test('includes ancestors in lineage tree', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    // Create original skill
    await storage.saveSkill(createSampleSkill({
      id: 'original-skill',
      name: 'Original',
    }));

    // Fork it
    const forked = await tracker.forkSkill('original-skill', {
      newId: 'forked-skill',
      reason: 'test',
    });

    // Get lineage of forked skill
    const tree = await tracker.getLineageTree('forked-skill');

    assertNotNull(tree);
    assertArrayLength(tree!.ancestors, 1);
    assertEqual(tree!.ancestors[0].id, 'original-skill');
  });

  // ==========================================================================
  // Suggest Next Version Tests
  // ==========================================================================

  suite('LineageTracker - Version Suggestions:');

  await test('suggests major for breaking changes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.5.3' }));

    const suggested = await tracker.suggestNextVersion('test-skill', {
      breakingChanges: ['Removed deprecated API'],
    });

    assertEqual(suggested, '2.0.0');
  });

  await test('suggests minor for new features', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.5.3' }));

    const suggested = await tracker.suggestNextVersion('test-skill', {
      newFeatures: ['Added new trigger condition'],
    });

    assertEqual(suggested, '1.6.0');
  });

  await test('suggests patch for bug fixes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.5.3' }));

    const suggested = await tracker.suggestNextVersion('test-skill', {
      bugFixes: ['Fixed typo in solution'],
    });

    assertEqual(suggested, '1.5.4');
  });

  return printSummary();
}

describe('Lineage', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
