/**
 * Tests for SyncManager integration with SkillBank
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { SkillBank } from '../src/skill-bank.js';
import { SyncManager, createSyncManager } from '../src/sync/sync-manager.js';
import { createDefaultSyncConfig } from '../src/sync/index.js';
import { HookRegistry } from '../src/hooks/registry.js';
import type { Skill } from '../src/types.js';

const TEST_DIR = path.join(os.tmpdir(), `skill-tree-sync-integration-test-${Date.now()}`);
const REMOTE_DIR = path.join(TEST_DIR, 'remote.git');
const REPO_DIR = path.join(TEST_DIR, 'repo');

function createSkill(overrides?: Partial<Skill>): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    version: '1.0.0',
    description: 'A test skill',
    instructions: 'Test problem\n\nTest solution\n\nTest verification',
    author: 'test',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active' as const,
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

async function setupGitRepo() {
  await fs.mkdir(TEST_DIR, { recursive: true });

  // Create a bare remote
  execSync(`git init --bare "${REMOTE_DIR}"`, { stdio: 'pipe' });

  // Clone it as working repo
  execSync(`git clone "${REMOTE_DIR}" "${REPO_DIR}"`, { stdio: 'pipe' });

  // Configure a repo-local identity so commits work on CI runners that have no
  // global git user configured. This applies to SyncManager's own commits too,
  // since they run with cwd = REPO_DIR.
  execSync('git config user.email "test@test.com"', { cwd: REPO_DIR, stdio: 'pipe' });
  execSync('git config user.name "Test"', { cwd: REPO_DIR, stdio: 'pipe' });

  // Create initial commit in working repo so we have a branch
  const dummyFile = path.join(REPO_DIR, '.gitkeep');
  await fs.writeFile(dummyFile, '');
  execSync('git add . && git commit -m "init"', { cwd: REPO_DIR, stdio: 'pipe' });

  // Normalize the branch to `main` regardless of the runner's
  // init.defaultBranch (git still defaults to `master` when unconfigured, which
  // made `git push origin main` fail on CI).
  execSync('git branch -M main', { cwd: REPO_DIR, stdio: 'pipe' });
  execSync('git push origin main', { cwd: REPO_DIR, stdio: 'pipe' });
}

describe('SkillBank sync config', () => {
  it('throws when sync is configured without filesystem storage', () => {
    expect(() => {
      new SkillBank({
        storage: { type: 'memory' },
        sync: {
          config: createDefaultSyncConfig('git@github.com:org/skills.git', 'agent-1'),
        },
      });
    }).toThrow('Sync requires a basePath');
  });

  it('throws when accessing .sync without sync configured', async () => {
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();
    expect(() => bank.sync).toThrow('Sync not configured');
  });

  it('creates SyncManager when sync is configured with filesystem storage', () => {
    const bank = new SkillBank({
      storage: { basePath: '/tmp/test-skills' },
      sync: {
        config: createDefaultSyncConfig('git@github.com:org/skills.git', 'agent-1'),
      },
    });
    // sync accessor should return SyncManager (not throw)
    expect(bank.sync).toBeInstanceOf(SyncManager);
  });
});

describe('SyncManager unit', () => {
  it('createSyncManager factory works', () => {
    const manager = createSyncManager({
      repoPath: '/tmp/test',
      config: createDefaultSyncConfig('git@github.com:org/skills.git', 'agent-1'),
      hookRegistry: new HookRegistry(),
    });
    expect(manager).toBeInstanceOf(SyncManager);
  });

  it('throws when calling methods before initialize', async () => {
    const manager = createSyncManager({
      repoPath: '/tmp/test',
      config: createDefaultSyncConfig('git@github.com:org/skills.git', 'agent-1'),
      hookRegistry: new HookRegistry(),
    });
    await expect(manager.pull()).rejects.toThrow('not initialized');
    await expect(manager.push()).rejects.toThrow('not initialized');
    await expect(manager.fetch()).rejects.toThrow('not initialized');
    await expect(manager.status()).rejects.toThrow('not initialized');
  });

  it('getPendingChanges returns empty set initially', () => {
    const manager = createSyncManager({
      repoPath: '/tmp/test',
      config: createDefaultSyncConfig('git@github.com:org/skills.git', 'agent-1'),
      hookRegistry: new HookRegistry(),
    });
    expect(manager.getPendingChanges().size).toBe(0);
  });
});

describe('SyncManager E2E with git repo', () => {
  beforeEach(async () => {
    await cleanup();
    await setupGitRepo();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('initializes and reports status', async () => {
    const config = createDefaultSyncConfig(REMOTE_DIR, 'test-agent');
    const manager = createSyncManager({
      repoPath: REPO_DIR,
      config,
      hookRegistry: new HookRegistry(),
    });

    await manager.initialize();
    const status = await manager.status();
    expect(status).toBeDefined();
    await manager.shutdown();
  });

  it('tracks changes via hooks', async () => {
    const hookRegistry = new HookRegistry();
    const config = createDefaultSyncConfig(REMOTE_DIR, 'test-agent');
    const manager = createSyncManager({
      repoPath: REPO_DIR,
      config,
      hookRegistry,
    });

    await manager.initialize();
    expect(manager.getPendingChanges().size).toBe(0);

    // Simulate a storage:after-save event via the hook registry
    await hookRegistry.execute('storage:after-save', {
      invocationId: 'test-1',
      timestamp: new Date(),
      event: 'storage:after-save',
      skill: createSkill({ id: 'skill-abc' }),
      operation: 'save',
      success: true,
    });

    expect(manager.getPendingChanges().has('skill-abc')).toBe(true);
    expect(manager.getPendingChanges().size).toBe(1);

    // Simulate a delete event
    await hookRegistry.execute('storage:after-delete', {
      invocationId: 'test-2',
      timestamp: new Date(),
      event: 'storage:after-delete',
      skill: createSkill({ id: 'skill-xyz' }),
      operation: 'delete',
      success: true,
    });

    expect(manager.getPendingChanges().has('skill-xyz')).toBe(true);
    expect(manager.getPendingChanges().size).toBe(2);

    await manager.shutdown();

    // After shutdown, hooks should be unregistered and pending cleared
    expect(manager.getPendingChanges().size).toBe(0);
  });

  it('shutdown cleans up periodic timer', async () => {
    const config = createDefaultSyncConfig(REMOTE_DIR, 'test-agent');
    // Override to periodic mode
    config.sync.mode = 'periodic';
    config.sync.intervalMs = 60000; // won't actually fire in test

    const manager = createSyncManager({
      repoPath: REPO_DIR,
      config,
      hookRegistry: new HookRegistry(),
    });

    await manager.initialize();
    // Just verify no errors on shutdown with periodic timer active
    await manager.shutdown();
  });
});

describe('SkillBank sync lifecycle', () => {
  beforeEach(async () => {
    await cleanup();
    await setupGitRepo();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('initialize sets up sync and shutdown cleans up', async () => {
    const bank = new SkillBank({
      storage: { basePath: REPO_DIR },
      sync: {
        config: createDefaultSyncConfig(REMOTE_DIR, 'test-agent'),
      },
    });

    await bank.initialize();
    expect(bank.sync).toBeInstanceOf(SyncManager);

    const status = await bank.sync.status();
    expect(status).toBeDefined();

    await bank.shutdown();
  });
});
