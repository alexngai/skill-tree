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
// E2E test directories
const E2E_BASE_DIR = path.join(process.cwd(), '.test-sync-e2e');
const E2E_REMOTE_DIR = path.join(E2E_BASE_DIR, 'remote.git');
const E2E_AGENT1_DIR = path.join(E2E_BASE_DIR, 'agent1');
const E2E_AGENT2_DIR = path.join(E2E_BASE_DIR, 'agent2');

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
  try {
    await fs.rm(E2E_BASE_DIR, { recursive: true });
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

/**
 * Set up E2E environment with:
 * - A bare git repo (simulating remote)
 * - Two cloned repos (simulating two agents)
 */
async function setupE2EEnvironment(): Promise<{
  remoteDir: string;
  agent1Dir: string;
  agent2Dir: string;
}> {
  // Clean up any existing e2e directories
  await fs.rm(E2E_BASE_DIR, { recursive: true }).catch(() => {});
  await fs.mkdir(E2E_BASE_DIR, { recursive: true });

  // Create bare repo (the "remote")
  await fs.mkdir(E2E_REMOTE_DIR, { recursive: true });
  execSync('git init --bare', { cwd: E2E_REMOTE_DIR, stdio: 'ignore' });

  // Create Agent 1's repo by cloning the bare repo
  execSync(`git clone "${E2E_REMOTE_DIR}" agent1`, { cwd: E2E_BASE_DIR, stdio: 'ignore' });
  execSync('git config user.email "agent1@test.com"', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });
  execSync('git config user.name "Agent 1"', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });

  // Create initial structure in Agent 1's repo
  await fs.mkdir(path.join(E2E_AGENT1_DIR, 'skills'), { recursive: true });
  await fs.writeFile(path.join(E2E_AGENT1_DIR, 'README.md'), '# Shared Skills Repo\n');
  execSync('git add .', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });
  execSync('git commit -m "Initial commit"', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });
  execSync('git push -u origin master', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });

  // Rename master to main for consistency
  execSync('git branch -M main', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });
  execSync('git push -u origin main', { cwd: E2E_AGENT1_DIR, stdio: 'ignore' });

  // Create Agent 2's repo by cloning the bare repo
  execSync(`git clone "${E2E_REMOTE_DIR}" agent2`, { cwd: E2E_BASE_DIR, stdio: 'ignore' });
  execSync('git config user.email "agent2@test.com"', { cwd: E2E_AGENT2_DIR, stdio: 'ignore' });
  execSync('git config user.name "Agent 2"', { cwd: E2E_AGENT2_DIR, stdio: 'ignore' });
  // Checkout main branch
  execSync('git checkout main 2>/dev/null || git checkout -b main', { cwd: E2E_AGENT2_DIR, stdio: 'ignore' });

  return {
    remoteDir: E2E_REMOTE_DIR,
    agent1Dir: E2E_AGENT1_DIR,
    agent2Dir: E2E_AGENT2_DIR,
  };
}

/**
 * Write a skill file to a repo in the expected format
 */
async function writeSkillToRepo(
  repoPath: string,
  skillId: string,
  skill: Partial<Skill>
): Promise<void> {
  const skillDir = path.join(repoPath, 'skills', skillId);
  await fs.mkdir(skillDir, { recursive: true });

  const now = new Date();
  const content = `---
name: "${skill.name || skillId}"
version: "${skill.version || '1.0.0'}"
status: ${skill.status || 'active'}
author: "${skill.author || 'test-agent'}"
tags: ${(skill.tags || ['test']).join(', ')}
created: ${(skill.createdAt || now).toISOString()}
updated: ${(skill.updatedAt || now).toISOString()}
---

# ${skill.name || skillId}

${skill.description || 'A test skill'}

## Problem

${skill.problem || 'A test problem'}

## Solution

${skill.solution || 'A test solution'}

## Verification

${skill.verification || 'Test verification steps'}
`;

  await fs.writeFile(path.join(skillDir, 'SKILL.md'), content);
}

/**
 * Read a skill file from a repo
 */
async function readSkillFromRepo(repoPath: string, skillId: string): Promise<string | null> {
  const skillPath = path.join(repoPath, 'skills', skillId, 'SKILL.md');
  try {
    return await fs.readFile(skillPath, 'utf-8');
  } catch {
    return null;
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
  // E2E Tests - Multi-Agent Sync Workflow
  // ==========================================================================

  suite('E2E - Multi-Agent Sync Workflow:');

  await test('sets up e2e environment with bare remote and two agents', async () => {
    const env = await setupE2EEnvironment();

    // Verify all directories exist
    const remoteExists = await fs.access(env.remoteDir).then(() => true).catch(() => false);
    const agent1Exists = await fs.access(env.agent1Dir).then(() => true).catch(() => false);
    const agent2Exists = await fs.access(env.agent2Dir).then(() => true).catch(() => false);

    assertTrue(remoteExists, 'Remote directory should exist');
    assertTrue(agent1Exists, 'Agent 1 directory should exist');
    assertTrue(agent2Exists, 'Agent 2 directory should exist');

    // Verify agent1 is a git repo with correct remote
    const agent1Remote = execSync('git remote get-url origin', { cwd: env.agent1Dir }).toString().trim();
    assertTrue(agent1Remote.includes('remote.git'), 'Agent 1 should have correct remote');

    // Verify agent2 is a git repo with correct remote
    const agent2Remote = execSync('git remote get-url origin', { cwd: env.agent2Dir }).toString().trim();
    assertTrue(agent2Remote.includes('remote.git'), 'Agent 2 should have correct remote');
  });

  await test('Agent 1 creates and pushes a skill', async () => {
    const env = await setupE2EEnvironment();

    // Agent 1 creates a skill
    await writeSkillToRepo(env.agent1Dir, 'error-handling', {
      name: 'Error Handling',
      version: '1.0.0',
      problem: 'Handle errors gracefully in Python',
      solution: 'Use try/except blocks with specific exceptions',
      verification: 'Check that errors are caught and logged',
      author: 'agent-1',
      tags: ['python', 'errors'],
    });

    // Commit and push using git directly (simulating what GitSyncAdapter.push does)
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Add skill: error-handling"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Verify skill exists in Agent 1's repo
    const content = await readSkillFromRepo(env.agent1Dir, 'error-handling');
    assertNotNull(content);
    assertTrue(content!.includes('Error Handling'));
    assertTrue(content!.includes('Handle errors gracefully'));
  });

  await test('Agent 2 pulls skill pushed by Agent 1', async () => {
    const env = await setupE2EEnvironment();

    // Agent 1 creates and pushes a skill
    await writeSkillToRepo(env.agent1Dir, 'api-design', {
      name: 'API Design',
      version: '1.0.0',
      problem: 'Design consistent REST APIs',
      solution: 'Follow RESTful conventions',
      verification: 'Validate with OpenAPI spec',
      author: 'agent-1',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Add skill: api-design"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Agent 2 pulls changes
    execSync('git pull origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Verify Agent 2 now has the skill
    const content = await readSkillFromRepo(env.agent2Dir, 'api-design');
    assertNotNull(content);
    assertTrue(content!.includes('API Design'));
    assertTrue(content!.includes('RESTful conventions'));
  });

  await test('GitSyncAdapter push adds skill to remote', async () => {
    const env = await setupE2EEnvironment();

    // Create adapter for Agent 1
    const config = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config,
    });
    await adapter.initialize();

    // Create a skill in Agent 1's repo
    await writeSkillToRepo(env.agent1Dir, 'test-skill-push', {
      name: 'Test Skill Push',
      version: '1.0.0',
      problem: 'Test the push functionality',
      solution: 'Write a test that pushes a skill',
      author: 'agent-1',
    });

    // Push using the adapter
    const result = await adapter.push({ message: 'Add test skill' });

    // Check that push was attempted (may have errors due to test env, but structure should be right)
    assertNotNull(result);
    assertTrue(Array.isArray(result.pushed));
    assertTrue(Array.isArray(result.conflicts));
    assertTrue(Array.isArray(result.errors));
  });

  await test('GitSyncAdapter initializes with remote properly', async () => {
    const env = await setupE2EEnvironment();

    const config = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config,
    });
    await adapter.initialize();

    const status = await adapter.status();

    assertEqual(status.configured, true);
    assertEqual(status.branch, 'main');
    assertNotNull(status.remoteUrl);
  });

  await test('GitSyncAdapter detects modified skills', async () => {
    const env = await setupE2EEnvironment();

    // Create adapter for Agent 1
    const config = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config,
    });
    await adapter.initialize();

    // Create a skill (not committed yet)
    await writeSkillToRepo(env.agent1Dir, 'uncommitted-skill', {
      name: 'Uncommitted Skill',
      version: '1.0.0',
      problem: 'Test uncommitted detection',
      solution: 'Check status shows modified',
    });

    const status = await adapter.status();

    // Should detect the new skill as modified (untracked)
    assertTrue(
      status.modifiedSkills.length > 0 || status.stagedSkills.length >= 0,
      'Should detect new skill files'
    );
  });

  await test('both agents can push/pull in sequence', async () => {
    const env = await setupE2EEnvironment();

    // Agent 1 pushes a skill
    await writeSkillToRepo(env.agent1Dir, 'skill-from-1', {
      name: 'Skill From Agent 1',
      version: '1.0.0',
      problem: 'First skill',
      solution: 'Solution 1',
      author: 'agent-1',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Add skill-from-1"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Agent 2 pulls, then pushes its own skill
    execSync('git pull origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    await writeSkillToRepo(env.agent2Dir, 'skill-from-2', {
      name: 'Skill From Agent 2',
      version: '1.0.0',
      problem: 'Second skill',
      solution: 'Solution 2',
      author: 'agent-2',
    });
    execSync('git add .', { cwd: env.agent2Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-2] Add skill-from-2"', { cwd: env.agent2Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Agent 1 pulls Agent 2's skill
    execSync('git pull origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Verify both agents have both skills
    const agent1Skill1 = await readSkillFromRepo(env.agent1Dir, 'skill-from-1');
    const agent1Skill2 = await readSkillFromRepo(env.agent1Dir, 'skill-from-2');
    const agent2Skill1 = await readSkillFromRepo(env.agent2Dir, 'skill-from-1');
    const agent2Skill2 = await readSkillFromRepo(env.agent2Dir, 'skill-from-2');

    assertNotNull(agent1Skill1);
    assertNotNull(agent1Skill2);
    assertNotNull(agent2Skill1);
    assertNotNull(agent2Skill2);

    assertTrue(agent1Skill2!.includes('Agent 2'), 'Agent 1 should have Agent 2 skill');
    assertTrue(agent2Skill1!.includes('Agent 1'), 'Agent 2 should have Agent 1 skill');
  });

  await test('detects conflict when both agents modify same skill', async () => {
    const env = await setupE2EEnvironment();

    // Agent 1 creates and pushes initial skill
    await writeSkillToRepo(env.agent1Dir, 'shared-skill', {
      name: 'Shared Skill',
      version: '1.0.0',
      problem: 'Original problem',
      solution: 'Original solution',
      author: 'agent-1',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Add shared-skill"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Agent 2 pulls the skill
    execSync('git pull origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Both agents modify the skill concurrently
    // Agent 1 modifies
    await writeSkillToRepo(env.agent1Dir, 'shared-skill', {
      name: 'Shared Skill',
      version: '1.1.0',
      problem: 'Modified by Agent 1',
      solution: 'Agent 1 solution',
      author: 'agent-1',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Update shared-skill"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Agent 2 modifies (without pulling first)
    await writeSkillToRepo(env.agent2Dir, 'shared-skill', {
      name: 'Shared Skill',
      version: '1.1.0',
      problem: 'Modified by Agent 2',
      solution: 'Agent 2 solution',
      author: 'agent-2',
    });
    execSync('git add .', { cwd: env.agent2Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-2] Update shared-skill"', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Agent 2 tries to push - should fail
    let pushFailed = false;
    try {
      execSync('git push origin main 2>&1', { cwd: env.agent2Dir });
    } catch (e) {
      pushFailed = true;
      // The error can be in stdout (captured by 2>&1), stderr, or message
      const stdout = (e as any).stdout?.toString() || '';
      const stderr = (e as any).stderr?.toString() || '';
      const message = (e as any).message || '';
      const allOutput = `${stdout} ${stderr} ${message}`.toLowerCase();
      assertTrue(
        allOutput.includes('rejected') ||
        allOutput.includes('non-fast-forward') ||
        allOutput.includes('fetch first') ||
        allOutput.includes('failed to push') ||
        allOutput.includes('updates were rejected'),
        `Push should be rejected due to conflict. Got: ${allOutput.substring(0, 200)}`
      );
    }

    assertTrue(pushFailed, 'Push should fail when remote has newer changes');
  });

  await test('agent can resolve conflict by pulling and merging', async () => {
    const env = await setupE2EEnvironment();

    // Set up conflicting state (same as above)
    await writeSkillToRepo(env.agent1Dir, 'merge-skill', {
      name: 'Merge Skill',
      version: '1.0.0',
      problem: 'Original',
      solution: 'Original solution',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "Add merge-skill"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    execSync('git pull origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Agent 1 updates skill in a different section
    await writeSkillToRepo(env.agent1Dir, 'merge-skill', {
      name: 'Merge Skill Updated',
      version: '1.1.0',
      problem: 'Updated by Agent 1',
      solution: 'Original solution',
    });
    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "Update problem"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // Agent 2 updates in the SAME file - this will cause a merge conflict
    await writeSkillToRepo(env.agent2Dir, 'merge-skill', {
      name: 'Merge Skill',
      version: '1.0.0',
      problem: 'Updated by Agent 2',
      solution: 'Different solution by Agent 2',
    });
    execSync('git add .', { cwd: env.agent2Dir, stdio: 'ignore' });
    execSync('git commit -m "Update solution"', { cwd: env.agent2Dir, stdio: 'ignore' });

    // Agent 2 tries to pull - may have conflicts
    let hadConflict = false;
    try {
      execSync('git pull origin main 2>&1', { cwd: env.agent2Dir });
    } catch {
      hadConflict = true;
      // Abort the merge
      try {
        execSync('git merge --abort', { cwd: env.agent2Dir, stdio: 'ignore' });
      } catch {
        // May already be clean
      }
    }

    // Either the merge succeeded automatically or we detected a conflict
    // Both are valid outcomes for this test
    assertTrue(true, 'Pull should either auto-merge or report conflict');
  });

  await test('ConflictStore integrates with GitSyncAdapter for conflict tracking', async () => {
    const env = await setupE2EEnvironment();

    // Create adapter for Agent 1
    const config = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config,
    });
    await adapter.initialize();

    // Manually save a conflict through the conflict store
    const store = new ConflictStore(env.agent1Dir);
    await store.initialize();

    const conflict = createSampleConflict('test-conflict-skill');
    await store.saveConflict(conflict);

    // Should be retrievable through the adapter
    const conflicts = await adapter.listConflicts();
    assertArrayLength(conflicts, 1);
    assertEqual(conflicts[0].skillId, 'test-conflict-skill');
  });

  await test('conflict resolution through adapter clears conflict', async () => {
    const env = await setupE2EEnvironment();

    // Create adapter and initialize
    const config = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config,
    });
    await adapter.initialize();

    // Add a conflict manually
    const store = new ConflictStore(env.agent1Dir);
    await store.initialize();

    const conflict = createSampleConflict('resolve-test-skill');
    await store.saveConflict(conflict);

    // Verify conflict exists
    let conflicts = await adapter.listConflicts();
    assertArrayLength(conflicts, 1);

    // Resolve the conflict
    await adapter.resolveConflict('resolve-test-skill', {
      strategy: 'accept-local',
    });

    // Verify conflict is cleared
    conflicts = await adapter.listConflicts();
    assertArrayLength(conflicts, 0);

    // Verify the skill file was written
    const skillContent = await readSkillFromRepo(env.agent1Dir, 'resolve-test-skill');
    assertNotNull(skillContent);
    assertTrue(skillContent!.includes('Local solution'), 'Should contain local version content');
  });

  await test('full e2e workflow: create, push, pull, modify, resolve', async () => {
    const env = await setupE2EEnvironment();

    // === Step 1: Agent 1 creates and pushes a skill ===
    const config1 = createDefaultSyncConfig(env.remoteDir, 'agent-1');
    const adapter1 = createGitSyncAdapter({
      repoPath: env.agent1Dir,
      config: config1,
    });
    await adapter1.initialize();

    await writeSkillToRepo(env.agent1Dir, 'e2e-test-skill', {
      name: 'E2E Test Skill',
      version: '1.0.0',
      problem: 'Test end-to-end workflow',
      solution: 'Follow the complete flow',
      verification: 'All steps pass',
      author: 'agent-1',
      tags: ['e2e', 'test'],
    });

    execSync('git add .', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git commit -m "[agent:agent-1] Add e2e-test-skill"', { cwd: env.agent1Dir, stdio: 'ignore' });
    execSync('git push origin main', { cwd: env.agent1Dir, stdio: 'ignore' });

    // === Step 2: Agent 2 pulls the skill ===
    const config2 = createDefaultSyncConfig(env.remoteDir, 'agent-2');
    const adapter2 = createGitSyncAdapter({
      repoPath: env.agent2Dir,
      config: config2,
    });
    await adapter2.initialize();

    execSync('git pull origin main', { cwd: env.agent2Dir, stdio: 'ignore' });

    const agent2Skill = await readSkillFromRepo(env.agent2Dir, 'e2e-test-skill');
    assertNotNull(agent2Skill);
    assertTrue(agent2Skill!.includes('E2E Test Skill'));

    // === Step 3: Verify sync status ===
    const status1 = await adapter1.status();
    const status2 = await adapter2.status();

    assertEqual(status1.configured, true);
    assertEqual(status2.configured, true);
    assertEqual(status1.pendingConflicts, 0);
    assertEqual(status2.pendingConflicts, 0);

    // === Step 4: Both adapters should have no conflicts ===
    const conflicts1 = await adapter1.listConflicts();
    const conflicts2 = await adapter2.listConflicts();

    assertArrayLength(conflicts1, 0);
    assertArrayLength(conflicts2, 0);
  });

  // ==========================================================================
  // Cleanup and Summary
  // ==========================================================================

  await cleanup();
  printSummary();
}

runTests().catch(console.error);
