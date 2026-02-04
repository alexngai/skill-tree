import { describe, it, expect } from 'vitest';
/**
 * SyncService Tests
 * Tests for bidirectional synchronization of imported skills
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import {
  SyncService,
  createSyncService,
  type SkillSyncState,
  type SyncCheckResult,
  type SyncPullResult,
  type SyncStatusSummary,
} from '../src/services/sync.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import { SQLiteStorageAdapter } from '../src/storage/sqlite.js';
import type { Skill, ExternalSource } from '../src/types.js';
import { resetConfig } from '../src/config/index.js';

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

// Test directory
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-sync-test-${Date.now()}`);
const TEST_DB_PATH = path.join(TEST_DIR, 'test-skills.db');

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id || `test-skill-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    id,
    name: overrides.name || 'Test Skill',
    version: overrides.version || '1.0.0',
    description: 'A test skill',
    problem: 'Test problem description',
    triggerConditions: [],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: 'test-author',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0.8,
      feedbackScores: [],
    },
    source: {
      type: 'imported',
      importedAt: new Date(),
    },
    ...overrides,
  };
}

// Helper to create skill with external source
function createImportedSkill(
  id: string,
  name: string,
  url: string,
  etag?: string
): Skill {
  return createTestSkill({
    id,
    name,
    externalSource: {
      url,
      repo: url.replace('https://github.com/', '').replace('/blob/main/', ':'),
      scrapedAt: new Date(),
      etag,
    },
  });
}

// Setup and teardown
function setup() {
  resetConfig();
  if (!fs.existsSync(TEST_DIR)) {
    fs.mkdirSync(TEST_DIR, { recursive: true });
  }
}

function cleanup() {
  resetConfig();
  if (fs.existsSync(TEST_DIR)) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('========================================');
  console.log('SyncService Tests');
  console.log('========================================');

  // ==========================================================================
  // Service Creation
  // ==========================================================================

  console.log('\nService Creation:');

  await test('createSyncService creates service instance', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    assert(syncService !== null, 'Service should be created');

    cleanup();
  });

  await test('SyncService accepts configuration options', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank, {
      githubToken: 'test-token',
      conflictResolution: 'remote',
      autoSyncInterval: 12,
    });

    assert(syncService !== null, 'Service should be created');

    cleanup();
  });

  // ==========================================================================
  // Initialization
  // ==========================================================================

  console.log('\nInitialization:');

  await test('initialize loads sync states', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Should not throw
    assert(true, 'Should initialize without error');

    cleanup();
  });

  await test('initialize works with SQLite storage', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Should not throw
    assert(true, 'Should initialize with SQLite');

    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // Sync State Management
  // ==========================================================================

  console.log('\nSync State Management:');

  await test('getSyncState returns undefined for unknown skill', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const state = syncService.getSyncState('nonexistent-skill');
    assertEqual(state, undefined);

    cleanup();
  });

  await test('setSyncState stores and retrieves state', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const state: SkillSyncState = {
      skillId: 'test-skill-1',
      sourceUrl: 'https://github.com/org/repo/blob/main/skill.md',
      sourceEtag: 'abc123',
      lastSynced: new Date(),
      localVersion: '1.0.0',
      remoteVersion: '1.0.0',
      status: 'synced',
    };

    await syncService.setSyncState('test-skill-1', state);

    const retrieved = syncService.getSyncState('test-skill-1');
    assert(retrieved !== undefined, 'State should be retrieved');
    assertEqual(retrieved!.skillId, 'test-skill-1');
    assertEqual(retrieved!.status, 'synced');
    assertEqual(retrieved!.sourceEtag, 'abc123');

    cleanup();
  });

  await test('setSyncState updates existing state', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set initial state
    await syncService.setSyncState('test-skill', {
      skillId: 'test-skill',
      sourceUrl: 'https://github.com/test',
      lastSynced: new Date(),
      localVersion: '1.0.0',
      status: 'synced',
    });

    // Update state
    await syncService.setSyncState('test-skill', {
      skillId: 'test-skill',
      sourceUrl: 'https://github.com/test',
      lastSynced: new Date(),
      localVersion: '1.1.0',
      status: 'local-modified',
    });

    const state = syncService.getSyncState('test-skill');
    assert(state !== undefined, 'State should be retrieved');
    assertEqual(state!.localVersion, '1.1.0');
    assertEqual(state!.status, 'local-modified');

    cleanup();
  });

  // ==========================================================================
  // Check for Updates
  // ==========================================================================

  console.log('\nCheck for Updates:');

  await test('checkForUpdates returns empty array for skills without external source', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Add skill without external source
    const skill = createTestSkill({ id: 'local-skill' });
    delete (skill as any).externalSource;
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const results = await syncService.checkForUpdates();

    // Should not include the local skill
    assertEqual(results.length, 0);

    cleanup();
  });

  await test('checkForUpdates returns results for imported skills', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Add imported skill
    const skill = createImportedSkill(
      'imported-skill',
      'Imported Skill',
      'https://github.com/org/repo/blob/main/skills/test.md',
      'etag-123'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const results = await syncService.checkForUpdates();

    assertEqual(results.length, 1);
    assertEqual(results[0].skillId, 'imported-skill');
    assertEqual(results[0].skillName, 'Imported Skill');

    cleanup();
  });

  await test('checkSkillForUpdates detects local modifications', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'skill-1',
      'Skill One',
      'https://github.com/org/repo/blob/main/skill.md'
    );
    skill.version = '1.1.0'; // Modified locally
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set sync state with older version
    await syncService.setSyncState('skill-1', {
      skillId: 'skill-1',
      sourceUrl: skill.externalSource!.url,
      lastSynced: new Date(),
      localVersion: '1.0.0', // Original version
      status: 'synced',
    });

    const result = await syncService.checkSkillForUpdates(skill);

    assert(result.hasLocalChanges, 'Should detect local changes');

    cleanup();
  });

  // ==========================================================================
  // Status Summary
  // ==========================================================================

  console.log('\nStatus Summary:');

  await test('getStatusSummary returns correct counts', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Add various skills
    const skill1 = createImportedSkill('skill-1', 'Skill 1', 'https://github.com/a/b');
    const skill2 = createImportedSkill('skill-2', 'Skill 2', 'https://github.com/c/d');
    const skill3 = createImportedSkill('skill-3', 'Skill 3', 'https://github.com/e/f');
    const skill4 = createTestSkill({ id: 'local-skill' }); // No external source

    await skillBank.saveSkill(skill1);
    await skillBank.saveSkill(skill2);
    await skillBank.saveSkill(skill3);
    await skillBank.saveSkill(skill4);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set various sync states
    await syncService.setSyncState('skill-1', {
      skillId: 'skill-1',
      sourceUrl: 'https://github.com/a/b',
      lastSynced: new Date(),
      localVersion: '1.0.0',
      status: 'synced',
    });

    await syncService.setSyncState('skill-2', {
      skillId: 'skill-2',
      sourceUrl: 'https://github.com/c/d',
      lastSynced: new Date(),
      localVersion: '1.0.0',
      status: 'local-modified',
    });

    // skill-3 has no sync state (never synced)

    const summary = await syncService.getStatusSummary();

    assertEqual(summary.total, 3); // Only skills with external sources
    assertEqual(summary.synced, 1);
    assertEqual(summary.localModified, 1);
    assertEqual(summary.neverSynced, 1);

    cleanup();
  });

  await test('getStatusSummary includes last check time', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Before any check
    let summary = await syncService.getStatusSummary();
    assertEqual(summary.lastCheck, undefined);

    // After checking for updates
    await syncService.checkForUpdates();

    summary = await syncService.getStatusSummary();
    assert(summary.lastCheck !== undefined, 'Should have lastCheck');
    assert(summary.lastCheck instanceof Date, 'lastCheck should be Date');

    cleanup();
  });

  // ==========================================================================
  // Register Imported Skill
  // ==========================================================================

  console.log('\nRegister Imported Skill:');

  await test('registerImportedSkill sets initial sync state', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'new-skill',
      'New Skill',
      'https://github.com/org/repo/blob/main/skill.md',
      'etag-xyz'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Initially no sync state
    assertEqual(syncService.getSyncState('new-skill'), undefined);

    // Register the skill
    await syncService.registerImportedSkill(skill);

    // Now has sync state
    const state = syncService.getSyncState('new-skill');
    assert(state !== undefined, 'State should exist');
    assertEqual(state!.skillId, 'new-skill');
    assertEqual(state!.status, 'synced');
    assertEqual(state!.sourceUrl, skill.externalSource!.url);
    assertEqual(state!.sourceEtag, 'etag-xyz');

    cleanup();
  });

  await test('registerImportedSkill ignores skills without external source', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill({ id: 'local-skill' });
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    await syncService.registerImportedSkill(skill);

    // Should not create sync state
    assertEqual(syncService.getSyncState('local-skill'), undefined);

    cleanup();
  });

  // ==========================================================================
  // Mark as Synced
  // ==========================================================================

  console.log('\nMark as Synced:');

  await test('markAsSynced updates sync state to synced', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'skill-to-mark',
      'Skill to Mark',
      'https://github.com/org/repo/blob/main/skill.md'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set initial conflict state
    await syncService.setSyncState('skill-to-mark', {
      skillId: 'skill-to-mark',
      sourceUrl: skill.externalSource!.url,
      lastSynced: new Date(Date.now() - 86400000), // Yesterday
      localVersion: '1.0.0',
      status: 'conflict',
    });

    // Mark as synced
    await syncService.markAsSynced('skill-to-mark');

    const state = syncService.getSyncState('skill-to-mark');
    assert(state !== undefined, 'State should exist');
    assertEqual(state!.status, 'synced');

    cleanup();
  });

  await test('markAsSynced does nothing for nonexistent skill', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Should not throw
    await syncService.markAsSynced('nonexistent-skill');

    assertEqual(syncService.getSyncState('nonexistent-skill'), undefined);

    cleanup();
  });

  // ==========================================================================
  // Pull Remote Changes
  // ==========================================================================

  console.log('\nPull Remote Changes:');

  await test('pullRemoteChanges returns result structure', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const result = await syncService.pullRemoteChanges();

    assert(result !== null, 'Result should not be null');
    assertEqual(typeof result.pulled, 'number');
    assertEqual(typeof result.skipped, 'number');
    assertEqual(typeof result.conflicts, 'number');
    assert(Array.isArray(result.errors), 'errors should be array');
    assert(Array.isArray(result.updates), 'updates should be array');

    cleanup();
  });

  await test('pullRemoteChanges skips skills without external source', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill({ id: 'local-skill' });
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const result = await syncService.pullRemoteChanges();

    assertEqual(result.skipped, 1);
    assertEqual(result.pulled, 0);

    cleanup();
  });

  await test('pullRemoteChanges skips local-modified skills', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'modified-skill',
      'Modified Skill',
      'https://github.com/org/repo/blob/main/skill.md'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank, {
      conflictResolution: 'manual',
    });
    await syncService.initialize();

    // Set sync state with different local version to simulate local modification
    await syncService.setSyncState('modified-skill', {
      skillId: 'modified-skill',
      sourceUrl: skill.externalSource!.url,
      lastSynced: new Date(),
      localVersion: '0.9.0', // Different from skill.version (1.0.0)
      status: 'synced',
    });

    const result = await syncService.pullRemoteChanges();

    // Local-modified skills should be skipped (not pulled)
    assertEqual(result.skipped, 1);
    assertEqual(result.pulled, 0);

    cleanup();
  });

  // ==========================================================================
  // Detect Conflicts
  // ==========================================================================

  console.log('\nDetect Conflicts:');

  await test('detectConflicts returns empty array when no conflicts', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'synced-skill',
      'Synced Skill',
      'https://github.com/org/repo/blob/main/skill.md'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set synced state
    await syncService.setSyncState('synced-skill', {
      skillId: 'synced-skill',
      sourceUrl: skill.externalSource!.url,
      lastSynced: new Date(),
      localVersion: '1.0.0',
      status: 'synced',
    });

    const conflicts = await syncService.detectConflicts();

    assertEqual(conflicts.length, 0);

    cleanup();
  });

  await test('detectConflicts returns conflicting skills', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createImportedSkill(
      'conflict-skill',
      'Conflict Skill',
      'https://github.com/org/repo/blob/main/skill.md'
    );
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Set conflict state
    await syncService.setSyncState('conflict-skill', {
      skillId: 'conflict-skill',
      sourceUrl: skill.externalSource!.url,
      lastSynced: new Date(),
      localVersion: '1.0.0',
      remoteVersion: '1.1.0',
      status: 'conflict',
    });

    const conflicts = await syncService.detectConflicts();

    assertEqual(conflicts.length, 1);
    assertEqual(conflicts[0].skill.id, 'conflict-skill');
    assert(conflicts[0].localChanges.length > 0, 'Should have local changes');
    assert(conflicts[0].remoteChanges.length > 0, 'Should have remote changes');

    cleanup();
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================

  console.log('\nEdge Cases:');

  await test('handles skill with empty external source URL', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill({
      id: 'empty-source-skill',
      externalSource: {
        url: '',
        repo: '',
        scrapedAt: new Date(),
      },
    });
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const results = await syncService.checkForUpdates();

    // Should handle gracefully (not include or error)
    assert(Array.isArray(results), 'Results should be array');

    cleanup();
  });

  await test('handles non-GitHub URLs', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill({
      id: 'gitlab-skill',
      externalSource: {
        url: 'https://gitlab.com/org/repo/-/blob/main/skill.md',
        repo: 'org/repo',
        scrapedAt: new Date(),
      },
    });
    await skillBank.saveSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const result = await syncService.checkSkillForUpdates(skill);

    // Should handle non-GitHub URLs without throwing
    assert(result !== null, 'Result should not be null');
    assertEqual(result.skillId, 'gitlab-skill');

    cleanup();
  });

  await test('handles multiple skills with same source', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const sharedUrl = 'https://github.com/org/repo/blob/main/skills/all.md';

    const skill1 = createImportedSkill('skill-1', 'Skill 1', sharedUrl);
    const skill2 = createImportedSkill('skill-2', 'Skill 2', sharedUrl);

    await skillBank.saveSkill(skill1);
    await skillBank.saveSkill(skill2);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const results = await syncService.checkForUpdates();

    // Both skills should be tracked
    assertEqual(results.length, 2);

    cleanup();
  });

  // Cleanup after all tests
  cleanup();

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Services Sync', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
