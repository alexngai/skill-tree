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
    instructions: 'Test problem\n\nTest solution\n\nTest verification',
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
      instructions: 'Updated instructions',
    }, { bumpType: 'patch' });

    assertEqual(updated.version, '1.0.1');
    assertEqual(updated.parentVersion, '1.0.0');
    assertEqual(updated.instructions, 'Updated instructions');
  });

  await test('creates new version with minor bump', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));

    const updated = await tracker.createVersion('test-skill', {
      instructions: 'New feature instructions',
    }, { bumpType: 'minor' });

    assertEqual(updated.version, '1.1.0');
  });

  await test('creates new version with major bump', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({ version: '1.5.3' }));

    const updated = await tracker.createVersion('test-skill', {
      instructions: 'Breaking change instructions',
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
      await tracker.createVersion('non-existent', { instructions: 'test' });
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
      instructions: 'New instructions',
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
      instructions: 'Original instructions',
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
    assertEqual(forked.instructions, 'Original instructions');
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

    await storage.saveSkill(createSampleSkill({ version: '1.0.0', instructions: 'V1 instructions' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0', instructions: 'V2 instructions' }));

    const forked = await tracker.forkSkill('test-skill', {
      newId: 'forked-skill',
      fromVersion: '1.0.0',
      reason: 'Fork from v1',
    });

    assertEqual(forked.instructions, 'V1 instructions');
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

    await storage.saveSkill(createSampleSkill({ version: '1.0.0', instructions: 'V1 instructions' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0', instructions: 'V2 instructions' }));

    const rolledBack = await tracker.rollback('test-skill', '1.0.0');

    assertTrue(rolledBack.instructions.startsWith('V1 instructions'));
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
      instructions: 'Original instructions',
      tags: ['tag1'],
    }));
    await storage.saveSkill(createSampleSkill({
      version: '2.0.0',
      instructions: 'Updated instructions',
      tags: ['tag1', 'tag2'],
    }));

    const diff = await tracker.compareVersions('test-skill', '1.0.0', '2.0.0');

    assertEqual(diff.versionA, '1.0.0');
    assertEqual(diff.versionB, '2.0.0');
    assertNotNull(diff.changes);

    // Should detect instructions changed
    const instructionsChange = diff.changes.modified.find(m => m.field === 'instructions');
    assertNotNull(instructionsChange);
    assertEqual(instructionsChange!.oldValue, 'Original instructions');
    assertEqual(instructionsChange!.newValue, 'Updated instructions');

    // Should detect tag added
    const tagAdded = diff.changes.added.find(a => a.type === 'tag' && a.value === 'tag2');
    assertNotNull(tagAdded);
  });

  await test('detects instructions changes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const tracker = new LineageTracker(storage);

    await storage.saveSkill(createSampleSkill({
      version: '1.0.0',
      instructions: 'Old instructions',
    }));
    await storage.saveSkill(createSampleSkill({
      version: '2.0.0',
      instructions: 'New instructions with more detail',
    }));

    const diff = await tracker.compareVersions('test-skill', '1.0.0', '2.0.0');

    const modified = diff.changes.modified.find(m => m.field === 'instructions');
    assertNotNull(modified);
    assertTrue(modified!.newValue.includes('more detail'));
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
