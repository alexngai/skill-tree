/**
 * Tests for multi-agent sync functionality
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertNull,
  assertArrayLength,
  printSummary,
} from './utils.js';
import {
  ConflictStore,
  createDefaultSyncConfig,
  type SyncConfig,
  type SkillConflict,
  type SyncState,
} from '../src/sync/index.js';
import type { Skill } from '../src/types.js';

// Test data directory
const TEST_DIR = path.join(process.cwd(), '.test-sync');

// Helper to create a sample skill
function createSampleSkill(overrides?: Partial<Skill>): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    version: '1.0.0',
    description: 'A test skill for unit testing',
    problem: 'This is a test problem description',
    triggerConditions: [
      { type: 'error', value: 'Test error message', description: 'When this error occurs' },
    ],
    solution: '1. First step\n2. Second step',
    verification: 'Run the tests to verify',
    examples: [
      { scenario: 'Basic usage', before: 'const x = 1', after: 'const x = 2' },
    ],
    notes: 'Some notes',
    author: 'test-author',
    tags: ['testing', 'example'],
    createdAt: new Date('2024-01-15T10:00:00Z'),
    updatedAt: new Date('2024-01-15T10:00:00Z'),
    status: 'active',
    metrics: {
      usageCount: 5,
      successRate: 0.8,
      feedbackScores: [4, 5, 4],
    },
    ...overrides,
  };
}

// Helper to create a sample conflict
function createSampleConflict(skillId: string): SkillConflict {
  return {
    skillId,
    localVersion: createSampleSkill({
      id: skillId,
      version: '1.1.0',
      solution: 'Local solution',
    }),
    remoteVersion: createSampleSkill({
      id: skillId,
      version: '1.2.0',
      solution: 'Remote solution',
    }),
    conflictingFields: ['solution', 'version'],
    fieldConflicts: [
      {
        field: 'solution',
        targetValue: 'Local solution',
        sourceValue: 'Remote solution',
        suggestion: 'target',
        reason: 'Both have different solutions',
      },
    ],
    confidence: 0.5,
    detectedAt: new Date(),
  };
}

async function cleanup() {
  try {
    await fs.rm(TEST_DIR, { recursive: true });
  } catch {
    // Directory might not exist
  }
}

async function runTests() {
  // ==========================================================================
  // createDefaultSyncConfig Tests
  // ==========================================================================

  suite('createDefaultSyncConfig:');

  test('creates valid config with minimal args', () => {
    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'my-agent'
    );

    assertEqual(config.remote.type, 'git');
    assertEqual(config.remote.url, 'git@github.com:test/repo.git');
    assertEqual(config.remote.branch, 'main');
    assertEqual(config.agent.id, 'my-agent');
    assertEqual(config.sync.mode, 'manual');
    assertEqual(config.conflicts.defaultStrategy, 'prefer-newer');
  });

  test('creates config with all options', () => {
    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'my-agent',
      {
        branch: 'develop',
        agentName: 'My Agent',
        environment: 'production',
      }
    );

    assertEqual(config.remote.branch, 'develop');
    assertEqual(config.agent.name, 'My Agent');
    assertEqual(config.agent.environment, 'production');
  });

  test('sets field strategies for union', () => {
    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'my-agent'
    );

    assertEqual(config.conflicts.fieldStrategies?.tags, 'union');
    assertEqual(config.conflicts.fieldStrategies?.examples, 'union');
    assertEqual(config.conflicts.fieldStrategies?.triggerConditions, 'union');
  });

  // ==========================================================================
  // ConflictStore Tests
  // ==========================================================================

  suite('ConflictStore:');

  await test('initializes and creates directories', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // Check that conflicts directory was created
    const conflictsDir = path.join(TEST_DIR, '.skillbank', 'conflicts');
    const exists = await fs.access(conflictsDir).then(() => true).catch(() => false);
    assertTrue(exists);
  });

  await test('saves and retrieves conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = createSampleConflict('test-skill');
    await store.saveConflict(conflict);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertEqual(retrieved!.skillId, 'test-skill');
    assertEqual(retrieved!.conflictingFields.length, 2);
    assertEqual(retrieved!.localVersion.version, '1.1.0');
    assertEqual(retrieved!.remoteVersion.version, '1.2.0');
  });

  await test('returns null for non-existent conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = await store.getConflict('non-existent');
    assertNull(conflict);
  });

  await test('lists all conflicts', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    await store.saveConflict(createSampleConflict('skill-1'));
    await store.saveConflict(createSampleConflict('skill-2'));
    await store.saveConflict(createSampleConflict('skill-3'));

    const conflicts = await store.listConflicts();
    assertArrayLength(conflicts, 3);
  });

  await test('removes conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    await store.saveConflict(createSampleConflict('test-skill'));

    const removed = await store.removeConflict('test-skill');
    assertTrue(removed);

    const conflict = await store.getConflict('test-skill');
    assertNull(conflict);
  });

  await test('returns false when removing non-existent conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const removed = await store.removeConflict('non-existent');
    assertFalse(removed);
  });

  await test('hasConflict returns correct value', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    assertFalse(await store.hasConflict('test-skill'));

    await store.saveConflict(createSampleConflict('test-skill'));

    assertTrue(await store.hasConflict('test-skill'));
  });

  await test('getConflictCount returns correct count', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    assertEqual(await store.getConflictCount(), 0);

    await store.saveConflict(createSampleConflict('skill-1'));
    assertEqual(await store.getConflictCount(), 1);

    await store.saveConflict(createSampleConflict('skill-2'));
    assertEqual(await store.getConflictCount(), 2);

    await store.removeConflict('skill-1');
    assertEqual(await store.getConflictCount(), 1);
  });

  // ==========================================================================
  // SyncState Tests
  // ==========================================================================

  suite('ConflictStore - SyncState:');

  await test('saves and loads sync state', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const state: SyncState = {
      lastSyncCommit: 'abc123def456',
      lastSyncTime: new Date('2024-01-15T10:00:00Z'),
      agent: {
        id: 'test-agent',
        name: 'Test Agent',
        environment: 'testing',
      },
      skills: {
        'skill-1': {
          localHash: 'hash1',
          syncedAt: new Date('2024-01-15T10:00:00Z'),
          syncedVersion: '1.0.0',
        },
        'skill-2': {
          localHash: 'hash2',
          syncedAt: new Date('2024-01-15T11:00:00Z'),
          syncedVersion: '2.0.0',
        },
      },
    };

    await store.saveState(state);

    const loaded = await store.loadState();
    assertNotNull(loaded);
    assertEqual(loaded!.lastSyncCommit, 'abc123def456');
    assertEqual(loaded!.agent.id, 'test-agent');
    assertEqual(Object.keys(loaded!.skills).length, 2);
    assertEqual(loaded!.skills['skill-1'].syncedVersion, '1.0.0');
  });

  await test('returns null when no state exists', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const state = await store.loadState();
    assertNull(state);
  });

  await test('updates individual skill state', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // First create initial state
    const state: SyncState = {
      lastSyncCommit: 'abc123',
      lastSyncTime: new Date(),
      agent: { id: 'test-agent' },
      skills: {
        'skill-1': {
          localHash: 'hash1',
          syncedAt: new Date(),
          syncedVersion: '1.0.0',
        },
      },
    };
    await store.saveState(state);

    // Update individual skill
    await store.updateSkillState('skill-2', {
      localHash: 'hash2',
      syncedAt: new Date(),
      syncedVersion: '1.0.0',
    });

    const loaded = await store.loadState();
    assertNotNull(loaded);
    assertEqual(Object.keys(loaded!.skills).length, 2);
  });

  await test('gets individual skill state', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const state: SyncState = {
      lastSyncCommit: 'abc123',
      lastSyncTime: new Date(),
      agent: { id: 'test-agent' },
      skills: {
        'skill-1': {
          localHash: 'hash1',
          syncedAt: new Date(),
          syncedVersion: '1.0.0',
        },
      },
    };
    await store.saveState(state);

    const skillState = await store.getSkillState('skill-1');
    assertNotNull(skillState);
    assertEqual(skillState!.syncedVersion, '1.0.0');

    const missing = await store.getSkillState('non-existent');
    assertNull(missing);
  });

  await test('removes skill from state', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const state: SyncState = {
      lastSyncCommit: 'abc123',
      lastSyncTime: new Date(),
      agent: { id: 'test-agent' },
      skills: {
        'skill-1': {
          localHash: 'hash1',
          syncedAt: new Date(),
          syncedVersion: '1.0.0',
        },
        'skill-2': {
          localHash: 'hash2',
          syncedAt: new Date(),
          syncedVersion: '2.0.0',
        },
      },
    };
    await store.saveState(state);

    await store.removeSkillState('skill-1');

    const loaded = await store.loadState();
    assertNotNull(loaded);
    assertEqual(Object.keys(loaded!.skills).length, 1);
    assertTrue(loaded!.skills['skill-1'] === undefined || loaded!.skills['skill-1'] === null);
    assertNotNull(loaded!.skills['skill-2']);
  });

  // ==========================================================================
  // Cleanup and Summary
  // ==========================================================================

  await cleanup();
  printSummary();
}

runTests().catch(console.error);
