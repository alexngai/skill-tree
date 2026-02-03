/**
 * Comprehensive tests for multi-agent sync functionality
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { execSync } from 'child_process';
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
  GitSyncAdapter,
  createDefaultSyncConfig,
  createGitSyncAdapter,
  type SyncConfig,
  type SkillConflict,
  type SyncState,
  type SkillSyncState,
} from '../src/sync/index.js';
import type { Skill } from '../src/types.js';

// Test data directories
const TEST_DIR = path.join(process.cwd(), '.test-sync');
const TEST_GIT_DIR = path.join(process.cwd(), '.test-sync-git');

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
      lastUsed: new Date('2024-01-16T10:00:00Z'),
    },
    source: {
      type: 'extracted',
      sessionId: 'session-123',
      importedAt: new Date('2024-01-15T09:00:00Z'),
    },
    ...overrides,
  };
}

// Helper to create a sample conflict
function createSampleConflict(skillId: string, detectedAt?: Date): SkillConflict {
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
    suggestedResolution: createSampleSkill({
      id: skillId,
      version: '1.2.0',
      solution: 'Local solution\n\n---\n\nRemote solution',
    }),
    confidence: 0.5,
    detectedAt: detectedAt || new Date(),
  };
}

async function cleanup() {
  try {
    await fs.rm(TEST_DIR, { recursive: true });
  } catch {
    // Directory might not exist
  }
  try {
    await fs.rm(TEST_GIT_DIR, { recursive: true });
  } catch {
    // Directory might not exist
  }
}

// Helper to initialize a test git repo
async function initTestGitRepo(): Promise<string> {
  await fs.mkdir(TEST_GIT_DIR, { recursive: true });
  execSync('git init', { cwd: TEST_GIT_DIR, stdio: 'ignore' });
  execSync('git config user.email "test@test.com"', { cwd: TEST_GIT_DIR, stdio: 'ignore' });
  execSync('git config user.name "Test User"', { cwd: TEST_GIT_DIR, stdio: 'ignore' });

  // Create skills directory
  await fs.mkdir(path.join(TEST_GIT_DIR, 'skills'), { recursive: true });

  // Create initial commit
  await fs.writeFile(path.join(TEST_GIT_DIR, 'README.md'), '# Test Skills Repo\n');
  execSync('git add .', { cwd: TEST_GIT_DIR, stdio: 'ignore' });
  execSync('git commit -m "Initial commit"', { cwd: TEST_GIT_DIR, stdio: 'ignore' });

  return TEST_GIT_DIR;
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
    assertEqual(config.remote.skillsPath, 'skills/');
    assertEqual(config.agent.id, 'my-agent');
    assertEqual(config.sync.mode, 'manual');
    assertEqual(config.sync.pushStrategy, 'manual');
    assertEqual(config.sync.pullStrategy, 'auto-merge');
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

  test('uses HTTPS URL format', () => {
    const config = createDefaultSyncConfig(
      'https://github.com/test/repo.git',
      'my-agent'
    );

    assertEqual(config.remote.url, 'https://github.com/test/repo.git');
  });

  // ==========================================================================
  // ConflictStore - Basic Operations
  // ==========================================================================

  suite('ConflictStore - Basic Operations:');

  await test('initializes and creates directories', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // Check that conflicts directory was created
    const conflictsDir = path.join(TEST_DIR, '.skillbank', 'conflicts');
    const exists = await fs.access(conflictsDir).then(() => true).catch(() => false);
    assertTrue(exists);
  });

  await test('can initialize multiple times safely', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();
    await store.initialize(); // Should not throw
    await store.initialize();
    assertTrue(true); // If we get here, it worked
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
    assertNotNull(retrieved!.suggestedResolution);
  });

  await test('returns null for non-existent conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = await store.getConflict('non-existent');
    assertNull(conflict);
  });

  await test('overwrites existing conflict', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict1 = createSampleConflict('test-skill');
    conflict1.confidence = 0.5;
    await store.saveConflict(conflict1);

    const conflict2 = createSampleConflict('test-skill');
    conflict2.confidence = 0.9;
    await store.saveConflict(conflict2);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertEqual(retrieved!.confidence, 0.9);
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

  await test('lists conflicts sorted by date (newest first)', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    await store.saveConflict(createSampleConflict('skill-old', new Date('2024-01-01')));
    await store.saveConflict(createSampleConflict('skill-new', new Date('2024-01-15')));
    await store.saveConflict(createSampleConflict('skill-mid', new Date('2024-01-10')));

    const conflicts = await store.listConflicts();
    assertEqual(conflicts[0].skillId, 'skill-new');
    assertEqual(conflicts[1].skillId, 'skill-mid');
    assertEqual(conflicts[2].skillId, 'skill-old');
  });

  await test('returns empty array when no conflicts', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflicts = await store.listConflicts();
    assertArrayLength(conflicts, 0);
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
  // ConflictStore - Date Serialization
  // ==========================================================================

  suite('ConflictStore - Date Serialization:');

  await test('preserves Date objects through serialization', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const detectedAt = new Date('2024-06-15T14:30:00Z');
    const conflict = createSampleConflict('test-skill', detectedAt);
    await store.saveConflict(conflict);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertTrue(retrieved!.detectedAt instanceof Date);
    assertEqual(retrieved!.detectedAt.toISOString(), detectedAt.toISOString());
  });

  await test('preserves skill dates through serialization', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = createSampleConflict('test-skill');
    await store.saveConflict(conflict);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertTrue(retrieved!.localVersion.createdAt instanceof Date);
    assertTrue(retrieved!.localVersion.updatedAt instanceof Date);
    assertTrue(retrieved!.remoteVersion.createdAt instanceof Date);
    assertTrue(retrieved!.remoteVersion.updatedAt instanceof Date);
  });

  await test('preserves metrics.lastUsed date', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = createSampleConflict('test-skill');
    await store.saveConflict(conflict);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertTrue(retrieved!.localVersion.metrics.lastUsed instanceof Date);
  });

  await test('preserves source.importedAt date', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const conflict = createSampleConflict('test-skill');
    await store.saveConflict(conflict);

    const retrieved = await store.getConflict('test-skill');
    assertNotNull(retrieved);
    assertNotNull(retrieved!.localVersion.source);
    assertTrue(retrieved!.localVersion.source!.importedAt instanceof Date);
  });

  // ==========================================================================
  // ConflictStore - Special Characters in Skill IDs
  // ==========================================================================

  suite('ConflictStore - Skill ID Handling:');

  await test('handles skill IDs with special characters', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // IDs with dashes and underscores (valid kebab-case)
    await store.saveConflict(createSampleConflict('my-skill-name'));
    await store.saveConflict(createSampleConflict('skill_with_underscores'));

    const conflict1 = await store.getConflict('my-skill-name');
    const conflict2 = await store.getConflict('skill_with_underscores');

    assertNotNull(conflict1);
    assertNotNull(conflict2);
  });

  await test('sanitizes dangerous characters in skill IDs', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // Skill ID with path traversal attempt (should be sanitized)
    await store.saveConflict(createSampleConflict('../../../etc/passwd'));

    // Should still be retrievable with the same ID
    const conflict = await store.getConflict('../../../etc/passwd');
    assertNotNull(conflict);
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
    assertEqual(loaded!.agent.name, 'Test Agent');
    assertEqual(loaded!.agent.environment, 'testing');
    assertEqual(Object.keys(loaded!.skills).length, 2);
    assertEqual(loaded!.skills['skill-1'].syncedVersion, '1.0.0');
    assertEqual(loaded!.skills['skill-2'].syncedVersion, '2.0.0');
  });

  await test('preserves date types in sync state', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    const syncTime = new Date('2024-06-15T14:30:00Z');
    const state: SyncState = {
      lastSyncCommit: 'abc123',
      lastSyncTime: syncTime,
      agent: { id: 'test-agent' },
      skills: {
        'skill-1': {
          localHash: 'hash1',
          syncedAt: new Date('2024-01-15T10:00:00Z'),
          syncedVersion: '1.0.0',
        },
      },
    };

    await store.saveState(state);

    const loaded = await store.loadState();
    assertNotNull(loaded);
    assertTrue(loaded!.lastSyncTime instanceof Date);
    assertEqual(loaded!.lastSyncTime.toISOString(), syncTime.toISOString());
    assertTrue(loaded!.skills['skill-1'].syncedAt instanceof Date);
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
    assertNotNull(loaded!.skills['skill-1']);
    assertNotNull(loaded!.skills['skill-2']);
  });

  await test('updateSkillState throws when no state exists', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    let threw = false;
    try {
      await store.updateSkillState('skill-1', {
        localHash: 'hash1',
        syncedAt: new Date(),
        syncedVersion: '1.0.0',
      });
    } catch (e) {
      threw = true;
      assertTrue((e as Error).message.includes('not initialized'));
    }
    assertTrue(threw);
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
    assertEqual(skillState!.localHash, 'hash1');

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

  await test('removeSkillState handles missing state gracefully', async () => {
    await cleanup();
    const store = new ConflictStore(TEST_DIR);
    await store.initialize();

    // Should not throw when no state exists
    await store.removeSkillState('skill-1');
    assertTrue(true);
  });

  // ==========================================================================
  // GitSyncAdapter - Initialization Tests
  // ==========================================================================

  suite('GitSyncAdapter - Initialization:');

  await test('initializes with valid git repo', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();
    // If we get here, initialization succeeded
    assertTrue(true);
  });

  await test('throws for non-git directory', async () => {
    await cleanup();
    // Use /tmp to ensure we're outside any git repo
    const isolatedPath = `/tmp/.test-sync-nongit-${Date.now()}`;
    await fs.mkdir(isolatedPath, { recursive: true });

    try {
      const config = createDefaultSyncConfig(
        'git@github.com:test/repo.git',
        'test-agent'
      );

      const adapter = createGitSyncAdapter({
        repoPath: isolatedPath,
        config,
      });

      let threw = false;
      try {
        await adapter.initialize();
      } catch (e) {
        threw = true;
        assertTrue((e as Error).message.includes('Not a git repository'));
      }
      assertTrue(threw);
    } finally {
      // Cleanup
      await fs.rm(isolatedPath, { recursive: true }).catch(() => {});
    }
  });

  await test('throws when not initialized', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    // Don't call initialize

    let threw = false;
    try {
      await adapter.status();
    } catch (e) {
      threw = true;
      assertTrue((e as Error).message.includes('not initialized'));
    }
    assertTrue(threw);
  });

  await test('can initialize multiple times safely', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();
    await adapter.initialize(); // Should not throw
    await adapter.initialize();
    assertTrue(true);
  });

  // ==========================================================================
  // GitSyncAdapter - Status Tests
  // ==========================================================================

  suite('GitSyncAdapter - Status:');

  await test('returns status for initialized repo', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();

    const status = await adapter.status();

    assertEqual(status.configured, true);
    // Connected will be false since there's no actual remote
    assertEqual(status.branch, 'main');
    assertEqual(status.remoteUrl, 'git@github.com:test/repo.git');
    assertEqual(status.pendingConflicts, 0);
    assertArrayLength(status.modifiedSkills, 0);
    assertArrayLength(status.stagedSkills, 0);
  });

  // ==========================================================================
  // GitSyncAdapter - Conflict Operations
  // ==========================================================================

  suite('GitSyncAdapter - Conflicts:');

  await test('listConflicts returns empty array initially', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();

    const conflicts = await adapter.listConflicts();
    assertArrayLength(conflicts, 0);
  });

  // ==========================================================================
  // GitSyncAdapter - Push/Pull with No Remote (Edge Cases)
  // ==========================================================================

  suite('GitSyncAdapter - Push/Pull Edge Cases:');

  await test('push returns empty result when no changes', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();

    const result = await adapter.push();

    assertArrayLength(result.pushed, 0);
    assertArrayLength(result.conflicts, 0);
    assertArrayLength(result.autoMerged, 0);
    // May have errors due to no remote, but that's expected
  });

  // ==========================================================================
  // Integration Tests - ConflictStore and GitSyncAdapter
  // ==========================================================================

  suite('Integration - ConflictStore with GitSyncAdapter:');

  await test('adapter uses shared conflict store', async () => {
    await cleanup();
    const repoPath = await initTestGitRepo();

    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'test-agent'
    );

    const adapter = createGitSyncAdapter({
      repoPath,
      config,
    });

    await adapter.initialize();

    // Create a conflict store pointing to same repo
    const store = new ConflictStore(repoPath);
    await store.initialize();

    // Save a conflict through the store
    await store.saveConflict(createSampleConflict('test-skill'));

    // Should be visible through adapter
    const conflicts = await adapter.listConflicts();
    assertArrayLength(conflicts, 1);
    assertEqual(conflicts[0].skillId, 'test-skill');
  });

  // ==========================================================================
  // Factory Function Tests
  // ==========================================================================

  suite('Factory Functions:');

  test('createGitSyncAdapter creates valid adapter', () => {
    const adapter = createGitSyncAdapter({
      repoPath: '/tmp/test',
      config: createDefaultSyncConfig('git@github.com:test/repo.git', 'agent'),
    });

    assertNotNull(adapter);
    assertTrue(adapter instanceof GitSyncAdapter);
  });

  test('createDefaultSyncConfig creates valid config', () => {
    const config = createDefaultSyncConfig(
      'git@github.com:test/repo.git',
      'my-agent',
      { branch: 'develop' }
    );

    assertNotNull(config);
    assertNotNull(config.remote);
    assertNotNull(config.agent);
    assertNotNull(config.sync);
    assertNotNull(config.conflicts);
  });

  // ==========================================================================
  // Cleanup and Summary
  // ==========================================================================

  await cleanup();
  printSummary();
}

runTests().catch(console.error);
