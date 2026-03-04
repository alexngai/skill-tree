import { describe, it, expect } from 'vitest';
/**
 * Tests for SkillBank orchestrator
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { suite, test, assertEqual, assertTrue, assertNotNull, assertArrayLength, printSummary } from './utils.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import type { Skill, SkillTreeEvent } from '../src/types.js';

// Test data directory
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-skillbank-test-${Date.now()}`);

// Helper to create a skill
function createSkill(overrides?: Partial<Skill>): Skill {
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
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    ...overrides,
  };
}

async function cleanup() {
  try {
    await fs.rm(TEST_DIR, { recursive: true });
  } catch {
    // Ignore
  }
}

async function runTests() {
  // ==========================================================================
  // Initialization Tests
  // ==========================================================================

  suite('SkillBank - Initialization:');

  await test('creates with default memory storage', async () => {
    const bank = createSkillBank();
    await bank.initialize();
    // Should not throw
    assertTrue(true);
  });

  await test('creates with filesystem storage', async () => {
    await cleanup();
    const bank = createSkillBank({
      storage: { basePath: TEST_DIR },
    });
    await bank.initialize();

    const exists = await fs.access(TEST_DIR).then(() => true).catch(() => false);
    assertTrue(exists);
    await cleanup();
  });

  await test('throws if not initialized', async () => {
    const bank = createSkillBank();
    let threw = false;
    try {
      await bank.getSkill('test');
    } catch {
      threw = true;
    }
    assertTrue(threw);
  });

  // ==========================================================================
  // Skill CRUD Tests
  // ==========================================================================

  suite('SkillBank - CRUD:');

  await test('saves and retrieves skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const skill = createSkill({ id: 'crud-test', name: 'CRUD Test' });
    await bank.saveSkill(skill);

    const retrieved = await bank.getSkill('crud-test');
    assertNotNull(retrieved);
    assertEqual(retrieved!.name, 'CRUD Test');
  });

  await test('lists all skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    await bank.saveSkill(createSkill({ id: 'skill-2' }));
    await bank.saveSkill(createSkill({ id: 'skill-3' }));

    const skills = await bank.listSkills();
    assertArrayLength(skills, 3);
  });

  await test('lists with filter', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'active-1', status: 'active' }));
    await bank.saveSkill(createSkill({ id: 'draft-1', status: 'draft' }));

    const active = await bank.listSkills({ status: ['active'] });
    assertArrayLength(active, 1);
  });

  await test('searches skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({
      id: 'ts-skill',
      name: 'TypeScript Skill',
      description: 'Helps with TypeScript',
    }));
    await bank.saveSkill(createSkill({
      id: 'py-skill',
      name: 'Python Skill',
    }));

    const results = await bank.searchSkills('typescript');
    assertArrayLength(results, 1);
  });

  await test('deletes skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'to-delete' }));
    const deleted = await bank.deleteSkill('to-delete');

    assertTrue(deleted);
    const skill = await bank.getSkill('to-delete');
    assertEqual(skill, null);
  });

  await test('deprecates skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'to-deprecate', status: 'active' }));
    const deprecated = await bank.deprecateSkill('to-deprecate');

    assertEqual(deprecated.status, 'deprecated');

    const retrieved = await bank.getSkill('to-deprecate');
    assertEqual(retrieved!.status, 'deprecated');
  });

  // ==========================================================================
  // Version Management Tests
  // ==========================================================================

  suite('SkillBank - Versioning:');

  await test('creates new version', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0' }));

    const updated = await bank.createVersion('test-skill', {
      solution: 'Updated solution',
    }, { bumpType: 'minor' });

    assertEqual(updated.version, '1.1.0');
    assertEqual(updated.parentVersion, '1.0.0');
  });

  await test('gets version history', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0' }));
    await bank.createVersion('test-skill', {}, { bumpType: 'patch' });
    await bank.createVersion('test-skill', {}, { bumpType: 'minor' });

    const history = await bank.getVersionHistory('test-skill');
    assertArrayLength(history, 3);
  });

  await test('forks skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'original', name: 'Original' }));

    const forked = await bank.forkSkill('original', {
      newId: 'forked',
      newName: 'Forked Skill',
      reason: 'Testing fork',
    });

    assertEqual(forked.id, 'forked');
    assertEqual(forked.name, 'Forked Skill');
    assertTrue(forked.derivedFrom!.includes('original'));
  });

  await test('rolls back skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0', solution: 'V1' }));
    await bank.createVersion('test-skill', { solution: 'V2' }, { bumpType: 'major' });

    const rolledBack = await bank.rollbackSkill('test-skill', '1.0.0');

    assertEqual(rolledBack.solution, 'V1');
    assertEqual(rolledBack.version, '2.0.1');
  });

  await test('compares versions', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0', solution: 'Old' }));
    await bank.createVersion('test-skill', { solution: 'New' }, { bumpType: 'major' });

    const diff = await bank.compareVersions('test-skill', '1.0.0', '2.0.0');

    assertEqual(diff.versionA, '1.0.0');
    assertEqual(diff.versionB, '2.0.0');
    assertTrue(diff.changes.modified.length > 0);
  });

  // ==========================================================================
  // Event System Tests
  // ==========================================================================

  suite('SkillBank - Events:');

  await test('emits skill:created on save', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill({ id: 'new-skill' }));

    const createEvent = events.find(e => e.type === 'skill:created');
    assertNotNull(createEvent);
  });

  await test('emits skill:updated on version create', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill({ version: '1.0.0' }));
    await bank.createVersion('test-skill', {}, { bumpType: 'patch' });

    const updateEvent = events.find(e => e.type === 'skill:updated');
    assertNotNull(updateEvent);
  });

  await test('emits skill:deprecated', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill());
    await bank.deprecateSkill('test-skill');

    const deprecateEvent = events.find(e => e.type === 'skill:deprecated');
    assertNotNull(deprecateEvent);
  });

  await test('unsubscribes from events', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    let eventCount = 0;
    const unsubscribe = bank.on(() => eventCount++);

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    assertEqual(eventCount, 1);

    unsubscribe();

    await bank.saveSkill(createSkill({ id: 'skill-2' }));
    assertEqual(eventCount, 1); // No new events
  });

  // ==========================================================================
  // Statistics Tests
  // ==========================================================================

  suite('SkillBank - Statistics:');

  await test('gets stats', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 's1', status: 'active', tags: ['ts'] }));
    await bank.saveSkill(createSkill({ id: 's2', status: 'active', tags: ['ts', 'js'] }));
    await bank.saveSkill(createSkill({ id: 's3', status: 'draft', tags: ['js'] }));

    const stats = await bank.getStats();

    assertEqual(stats.totalSkills, 3);
    assertEqual(stats.byStatus.active, 2);
    assertEqual(stats.byStatus.draft, 1);
    assertEqual(stats.byTag.ts, 2);
    assertEqual(stats.byTag.js, 2);
  });

  // ==========================================================================
  // Import/Export Tests
  // ==========================================================================

  suite('SkillBank - Import/Export:');

  await test('exports all skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    await bank.saveSkill(createSkill({ id: 'skill-2' }));

    const exported = await bank.exportAll();
    assertArrayLength(exported, 2);
  });

  await test('imports skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const skills = [
      createSkill({ id: 'import-1' }),
      createSkill({ id: 'import-2' }),
      createSkill({ id: 'import-3' }),
    ];

    const result = await bank.importSkills(skills);

    assertEqual(result.imported, 3);
    assertEqual(result.failed, 0);

    const all = await bank.listSkills();
    assertArrayLength(all, 3);
  });

  // Cleanup
  await cleanup();

  return printSummary();
}

describe('Skill Bank', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
