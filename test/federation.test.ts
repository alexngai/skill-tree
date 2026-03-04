/**
 * Federation Tests
 *
 * Tests for federated skill tree functionality:
 * - Remote management (add, remove, list)
 * - Browse and import operations
 * - Link vs fork import modes
 * - Upstream sync operations
 * - Share operations
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertContains,
  assertThrowsAsync,
  printSummary,
} from './utils.js';
import {
  SkillBank,
  createSkillBank,
  RemoteStore,
  RemoteManager,
  FederationManager,
  type Skill,
  type FederatedRemoteConfig,
} from '../src/index.js';

// Create temp directory for tests
function createTempDir(name: string): string {
  const tempDir = path.join('/tmp', `skill-tree-test-${name}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(tempDir, { recursive: true });
  return tempDir;
}

// Clean up temp directory
function cleanupTempDir(dir: string): void {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true });
  }
}

// Create a mock skill
function createMockSkill(id: string, overrides?: Partial<Skill>): Skill {
  return {
    id,
    name: `Test Skill: ${id}`,
    version: '1.0.0',
    description: `Description for ${id}`,
    problem: `Problem statement for ${id}`,
    solution: `Solution for ${id}`,
    verification: `Verification steps for ${id}`,
    triggerConditions: [],
    examples: [],
    author: 'test-author',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
    ...overrides,
  };
}

// Create a mock remote repo structure with .skilltree directory
async function createMockRemoteRepo(dir: string, skills: Skill[]): Promise<void> {
  // Create .skilltree/skills directory
  const skilltreeDir = path.join(dir, '.skilltree');
  const skillsDir = path.join(skilltreeDir, 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });

  // Write skills
  for (const skill of skills) {
    const skillDir = path.join(skillsDir, skill.id);
    fs.mkdirSync(skillDir, { recursive: true });

    const content = `---
name: "${skill.name}"
version: "${skill.version}"
status: ${skill.status}
author: "${skill.author}"
tags: ${skill.tags.join(', ')}
created: ${skill.createdAt.toISOString()}
updated: ${skill.updatedAt.toISOString()}
---

# ${skill.name}

${skill.description}

## Problem

${skill.problem}

## Solution

${skill.solution}

## Verification

${skill.verification}
`;

    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), content);
  }

  // Initialize as git repo
  const { execSync } = await import('child_process');
  execSync('git init --initial-branch=main', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@test.com"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "Test"', { cwd: dir, stdio: 'pipe' });
  // Disable commit signing for test repos
  execSync('git config commit.gpgsign false', { cwd: dir, stdio: 'pipe' });
  // Ensure there's always something to commit
  fs.writeFileSync(path.join(dir, '.gitkeep'), '');
  execSync('git add -A', { cwd: dir, stdio: 'pipe' });
  execSync('git commit -m "Initial commit"', { cwd: dir, stdio: 'pipe' });
}

// =============================================================================
// Main Test Runner
// =============================================================================

async function runTests() {

// =============================================================================
// RemoteStore Tests
// =============================================================================

suite('RemoteStore');

await test('initializes and creates config directory', async () => {
  const tempDir = createTempDir('remote-store-init');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    const configDir = path.join(tempDir, '.skillbank');
    assertTrue(fs.existsSync(configDir), 'Config directory should exist');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('adds a remote', async () => {
  const tempDir = createTempDir('remote-store-add');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    await store.addRemote('team', {
      url: '/path/to/repo',
      access: 'read-only',
    });

    assertTrue(store.hasRemote('team'), 'Remote should exist');
    assertEqual(store.listRemotes().length, 1, 'Should have one remote');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('validates remote name format', async () => {
  const tempDir = createTempDir('remote-store-validate');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    let threw = false;
    try {
      await store.addRemote('Invalid Name!', {
        url: '/path/to/repo',
        access: 'read-only',
      });
    } catch (err) {
      threw = true;
      assertContains((err as Error).message, 'Invalid remote name', 'Error message');
    }
    assertTrue(threw, 'Should throw error for invalid name');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('prevents duplicate remote names', async () => {
  const tempDir = createTempDir('remote-store-dup');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    await store.addRemote('team', {
      url: '/path/to/repo',
      access: 'read-only',
    });

    let threw = false;
    try {
      await store.addRemote('team', {
        url: '/other/path',
        access: 'read-only',
      });
    } catch (err) {
      threw = true;
      assertContains((err as Error).message, 'already exists', 'Error message');
    }
    assertTrue(threw, 'Should throw error for duplicate');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('removes a remote', async () => {
  const tempDir = createTempDir('remote-store-remove');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    await store.addRemote('team', {
      url: '/path/to/repo',
      access: 'read-only',
    });

    const removed = await store.removeRemote('team');
    assertTrue(removed, 'Should return true');
    assertFalse(store.hasRemote('team'), 'Remote should not exist');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('persists remotes to disk', async () => {
  const tempDir = createTempDir('remote-store-persist');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    await store.addRemote('team', {
      url: '/path/to/repo',
      access: 'read-write',
    });

    // Create new store instance and verify it loads persisted data
    const store2 = new RemoteStore({ basePath: tempDir });
    await store2.initialize();

    assertTrue(store2.hasRemote('team'), 'Remote should be persisted');
    const config = store2.getRemote('team');
    assertEqual(config?.access, 'read-write', 'Config should match');
  } finally {
    cleanupTempDir(tempDir);
  }
});

await test('sets default values for optional config', async () => {
  const tempDir = createTempDir('remote-store-defaults');
  try {
    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();

    await store.addRemote('team', {
      url: '/path/to/repo',
      access: 'read-only',
    });

    const config = store.getRemote('team');
    assertEqual(config?.branch, 'main', 'Default branch');
    assertEqual(config?.skillsPath, 'skills/', 'Default skills path');
    assertTrue(config?.localCache?.includes('.remotes') || false, 'Default cache path');
  } finally {
    cleanupTempDir(tempDir);
  }
});

// =============================================================================
// RemoteManager Tests
// =============================================================================

suite('RemoteManager');

await test('refreshes a remote (clones repo)', async () => {
  const tempDir = createTempDir('remote-manager-refresh');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('skill-one'),
      createMockSkill('skill-two'),
    ]);

    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();
    await store.addRemote('test-remote', {
      url: remoteDir,
      access: 'read-only',
    });

    const manager = new RemoteManager({
      basePath: tempDir,
      remoteStore: store,
    });
    await manager.initialize();

    const state = await manager.refreshRemote('test-remote');

    assertEqual(state.status, 'connected', 'Status should be connected');
    assertEqual(state.skillCount, 2, 'Should find 2 skills');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('lists skills from remote', async () => {
  const tempDir = createTempDir('remote-manager-list');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('skill-one'),
      createMockSkill('skill-two'),
    ]);

    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();
    await store.addRemote('test-remote', {
      url: remoteDir,
      access: 'read-only',
    });

    const manager = new RemoteManager({
      basePath: tempDir,
      remoteStore: store,
    });
    await manager.initialize();
    await manager.refreshRemote('test-remote');

    const skills = await manager.listSkills('test-remote');

    assertEqual(skills.length, 2, 'Should list 2 skills');
    assertTrue(skills.some(s => s.id === 'skill-one'), 'Should include skill-one');
    assertTrue(skills.some(s => s.id === 'skill-two'), 'Should include skill-two');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('gets a specific skill from remote', async () => {
  const tempDir = createTempDir('remote-manager-get');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('skill-one'),
    ]);

    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();
    await store.addRemote('test-remote', {
      url: remoteDir,
      access: 'read-only',
    });

    const manager = new RemoteManager({
      basePath: tempDir,
      remoteStore: store,
    });
    await manager.initialize();
    await manager.refreshRemote('test-remote');

    const skill = await manager.getSkill('test-remote', 'skill-one');

    assertNotNull(skill);
    assertEqual(skill!.id, 'skill-one', 'ID should match');
    assertEqual(skill!.name, 'Test Skill: skill-one', 'Name should match');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('returns null for non-existent skill', async () => {
  const tempDir = createTempDir('remote-manager-notfound');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const store = new RemoteStore({ basePath: tempDir });
    await store.initialize();
    await store.addRemote('test-remote', {
      url: remoteDir,
      access: 'read-only',
    });

    const manager = new RemoteManager({
      basePath: tempDir,
      remoteStore: store,
    });
    await manager.initialize();
    await manager.refreshRemote('test-remote');

    const skill = await manager.getSkill('test-remote', 'non-existent');
    assertEqual(skill, null, 'Should return null');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

// =============================================================================
// SkillBank Federation Integration Tests
// =============================================================================

suite('SkillBank Federation Integration');

await test('adds a remote via SkillBank', async () => {
  const tempDir = createTempDir('bank-add-remote');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const hasRemote = await bank.federation.hasRemote('team');
    assertTrue(hasRemote, 'Remote should exist');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('lists remotes via SkillBank', async () => {
  const tempDir = createTempDir('bank-list-remotes');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });
    await bank.federation.addRemote('community', {
      url: remoteDir,
      access: 'read-only',
    });

    const remotes = await bank.federation.listRemotes();
    assertEqual(remotes.length, 2, 'Should have 2 remotes');
    assertTrue(remotes.includes('team'), 'Should include team');
    assertTrue(remotes.includes('community'), 'Should include community');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('removes a remote via SkillBank', async () => {
  const tempDir = createTempDir('bank-remove-remote');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const removed = await bank.federation.removeRemote('team');
    assertTrue(removed, 'Should return true');

    const hasRemote = await bank.federation.hasRemote('team');
    assertFalse(hasRemote, 'Remote should not exist');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('browses skills from remote', async () => {
  const tempDir = createTempDir('bank-browse');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('remote-skill-1'),
      createMockSkill('remote-skill-2'),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('team');
    assertEqual(skills.length, 2, 'Should find 2 skills');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('browses a specific skill', async () => {
  const tempDir = createTempDir('bank-browse-skill');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('remote-skill-1'),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skill = await bank.federation.browseSkill('team', 'remote-skill-1');
    assertNotNull(skill);
    assertEqual(skill!.id, 'remote-skill-1', 'ID should match');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

// =============================================================================
// Import Tests (Link vs Fork)
// =============================================================================

suite('Import Operations');

await test('imports skill with link mode (default)', async () => {
  const tempDir = createTempDir('import-link');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('importable-skill', { version: '1.0.0' }),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.import('team', 'importable-skill');

    assertTrue(result.success, 'Import should succeed');
    assertEqual(result.mode, 'link', 'Should use link mode');
    assertEqual(result.localId, '@team/importable-skill', 'Should have namespaced ID');

    // Verify skill is saved locally
    const skill = await bank.getSkill('@team/importable-skill');
    assertNotNull(skill);
    assertNotNull(skill!.upstream);
    assertEqual(skill!.upstream!.remote, 'team', 'Upstream remote');
    assertEqual(skill!.upstream!.skillId, 'importable-skill', 'Upstream skill ID');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('imports skill with fork mode', async () => {
  const tempDir = createTempDir('import-fork');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('importable-skill', { version: '1.0.0' }),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.import('team', 'importable-skill', {
      mode: 'fork',
      as: 'my-forked-skill',
    });

    assertTrue(result.success, 'Import should succeed');
    assertEqual(result.mode, 'fork', 'Should use fork mode');
    assertEqual(result.localId, 'my-forked-skill', 'Should use custom ID');

    // Verify skill is saved locally
    const skill = await bank.getSkill('my-forked-skill');
    assertNotNull(skill);
    assertTrue(skill!.upstream === undefined, 'Should NOT have upstream tracking');
    assertNotNull(skill!.derivedFrom);
    assertTrue(skill!.derivedFrom!.length > 0, 'derivedFrom should not be empty');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('imports skill with custom ID in link mode', async () => {
  const tempDir = createTempDir('import-custom-id');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('importable-skill'),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.import('team', 'importable-skill', {
      as: 'custom-linked-id',
    });

    assertTrue(result.success, 'Import should succeed');
    assertEqual(result.localId, 'custom-linked-id', 'Should use custom ID');

    const skill = await bank.getSkill('custom-linked-id');
    assertNotNull(skill);
    assertNotNull(skill!.upstream, 'Should have upstream tracking');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('prevents import collision without overwrite', async () => {
  const tempDir = createTempDir('import-collision');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('importable-skill'),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    // First import
    await bank.federation.import('team', 'importable-skill');

    // Second import (collision)
    const result = await bank.federation.import('team', 'importable-skill');

    assertFalse(result.success, 'Should fail');
    assertContains(result.error!, 'already exists', 'Error message');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('allows import collision with overwrite', async () => {
  const tempDir = createTempDir('import-overwrite');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('importable-skill'),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    // First import
    await bank.federation.import('team', 'importable-skill');

    // Second import with overwrite
    const result = await bank.federation.import('team', 'importable-skill', {
      overwrite: true,
    });

    assertTrue(result.success, 'Should succeed with overwrite');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('returns error for non-existent skill', async () => {
  const tempDir = createTempDir('import-notfound');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.import('team', 'non-existent-skill');

    assertFalse(result.success, 'Should fail');
    assertContains(result.error!, 'not found', 'Error message');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

// =============================================================================
// Upstream Sync Tests
// =============================================================================

suite('Upstream Sync');

await test('checks upstream with no updates', async () => {
  const tempDir = createTempDir('upstream-no-updates');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('sync-skill', { version: '1.0.0' }),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    await bank.federation.import('team', 'sync-skill');

    const updates = await bank.federation.checkUpstream();
    assertEqual(updates.length, 0, 'No updates should be available');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('unlinks a skill (converts link to fork)', async () => {
  const tempDir = createTempDir('upstream-unlink');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, [
      createMockSkill('sync-skill', { version: '1.0.0' }),
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    await bank.federation.import('team', 'sync-skill');

    // Verify it's linked
    let skill = await bank.getSkill('@team/sync-skill');
    assertNotNull(skill!.upstream, 'Should be linked');

    // Unlink
    await bank.federation.unlink('@team/sync-skill');

    // Verify it's now a fork
    skill = await bank.getSkill('@team/sync-skill');
    assertTrue(skill!.upstream === undefined, 'Should not have upstream');
    assertNotNull(skill!.derivedFrom);
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('throws error when unlinking non-linked skill', async () => {
  const tempDir = createTempDir('upstream-unlink-error');
  try {
    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    // Create a local skill (not linked)
    await bank.saveSkill(createMockSkill('local-skill'));

    let threw = false;
    try {
      await bank.federation.unlink('local-skill');
    } catch (err) {
      threw = true;
      assertContains((err as Error).message, 'not linked', 'Error message');
    }
    assertTrue(threw, 'Should throw error');
  } finally {
    cleanupTempDir(tempDir);
  }
});

// =============================================================================
// Share Tests
// =============================================================================

suite('Share Operations');

await test('requires writable remote for share', async () => {
  const tempDir = createTempDir('share-readonly');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.saveSkill(createMockSkill('my-skill'));

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.share('my-skill', 'team');

    assertFalse(result.success, 'Should fail');
    assertContains(result.error!, 'read-only', 'Error message');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('returns error for non-existent local skill', async () => {
  const tempDir = createTempDir('share-notfound');
  const remoteDir = createTempDir('mock-remote');
  try {
    await createMockRemoteRepo(remoteDir, []);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-write',
    });

    const result = await bank.federation.share('non-existent', 'team');

    assertFalse(result.success, 'Should fail');
    assertContains(result.error!, 'not found', 'Error message');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('returns error for non-existent remote', async () => {
  const tempDir = createTempDir('share-no-remote');
  try {
    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.saveSkill(createMockSkill('my-skill'));

    const result = await bank.federation.share('my-skill', 'non-existent-remote');

    assertFalse(result.success, 'Should fail');
    assertContains(result.error!, 'not found', 'Error message');
  } finally {
    cleanupTempDir(tempDir);
  }
});

// =============================================================================
// Flexible Repo Structure Tests
// =============================================================================

suite('.skilltree Directory Structure');

// Create a mock repo with skills in .skilltree/ directory
async function createSkilltreeRepo(
  dir: string,
  structure: { path: string; skillId: string; skill: Skill }[],
  config?: object
): Promise<void> {
  // Create .skilltree directory
  const skilltreeDir = path.join(dir, '.skilltree');
  fs.mkdirSync(skilltreeDir, { recursive: true });

  // Write skills at specified paths (relative to .skilltree/)
  for (const item of structure) {
    const skillPath = path.join(skilltreeDir, item.path);
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });

    const content = `---
name: "${item.skill.name}"
version: "${item.skill.version}"
status: ${item.skill.status}
author: "${item.skill.author}"
tags: ${item.skill.tags.join(', ')}
created: ${item.skill.createdAt.toISOString()}
updated: ${item.skill.updatedAt.toISOString()}
---

# ${item.skill.name}

${item.skill.description}

## Problem

${item.skill.problem}

## Solution

${item.skill.solution}

## Verification

${item.skill.verification}
`;

    fs.writeFileSync(skillPath, content);
  }

  // Write config.json if provided
  if (config) {
    fs.writeFileSync(
      path.join(skilltreeDir, 'config.json'),
      JSON.stringify(config, null, 2)
    );
  }

  // Initialize as git repo
  const { execSync } = await import('child_process');
  execSync('git init --initial-branch=main', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.email "test@test.com"', { cwd: dir, stdio: 'pipe' });
  execSync('git config user.name "Test"', { cwd: dir, stdio: 'pipe' });
  execSync('git config commit.gpgsign false', { cwd: dir, stdio: 'pipe' });
  fs.writeFileSync(path.join(dir, '.gitkeep'), '');
  execSync('git add -A', { cwd: dir, stdio: 'pipe' });
  execSync('git commit -m "Initial commit"', { cwd: dir, stdio: 'pipe' });
}

await test('discovers skills in .skilltree/skills/', async () => {
  const tempDir = createTempDir('skilltree-basic');
  const remoteDir = createTempDir('mock-remote-basic');
  try {
    // Create skills in .skilltree/skills/ (default location)
    await createSkilltreeRepo(remoteDir, [
      {
        path: 'skills/auth-skill/SKILL.md',
        skillId: 'auth-skill',
        skill: createMockSkill('auth-skill'),
      },
      {
        path: 'skills/logging/SKILL.md',
        skillId: 'logging',
        skill: createMockSkill('logging'),
      },
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('team');
    assertEqual(skills.length, 2, 'Should find 2 skills');
    assertTrue(skills.some(s => s.id === 'auth-skill'), 'Should find auth-skill');
    assertTrue(skills.some(s => s.id === 'logging'), 'Should find logging');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('discovers lowercase skill.md files', async () => {
  const tempDir = createTempDir('skilltree-lowercase');
  const remoteDir = createTempDir('mock-remote-lowercase');
  try {
    await createSkilltreeRepo(remoteDir, [
      {
        path: 'skills/my-skill/skill.md',  // lowercase
        skillId: 'my-skill',
        skill: createMockSkill('my-skill'),
      },
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('team');
    assertEqual(skills.length, 1, 'Should find lowercase skill.md');
    assertEqual(skills[0].id, 'my-skill', 'ID should be directory name');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('respects config.json with explicit paths', async () => {
  const tempDir = createTempDir('skilltree-config');
  const remoteDir = createTempDir('mock-remote-config');
  try {
    // Create skills in various locations inside .skilltree/
    await createSkilltreeRepo(
      remoteDir,
      [
        {
          path: 'included/skill-a/SKILL.md',
          skillId: 'skill-a',
          skill: createMockSkill('skill-a'),
        },
        {
          path: 'excluded/skill-b/SKILL.md',
          skillId: 'skill-b',
          skill: createMockSkill('skill-b'),
        },
      ],
      {
        version: 1,
        discovery: 'explicit',
        paths: ['included'],
      }
    );

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('team');
    assertEqual(skills.length, 1, 'Should only find skills in explicit path');
    assertEqual(skills[0].id, 'skill-a', 'Should find skill-a');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('excludes common directories when scanning', async () => {
  const tempDir = createTempDir('skilltree-exclude');
  const remoteDir = createTempDir('mock-remote-exclude');
  try {
    // Create skill in .skilltree/skills/
    await createSkilltreeRepo(
      remoteDir,
      [
        {
          path: 'skills/real-skill/SKILL.md',
          skillId: 'real-skill',
          skill: createMockSkill('real-skill'),
        },
      ],
      {
        version: 1,
        discovery: 'scan',  // Scan entire .skilltree/
      }
    );

    // Manually add a skill in node_modules inside .skilltree (should be excluded)
    const nmSkillDir = path.join(remoteDir, '.skilltree', 'node_modules', 'pkg', 'nm-skill');
    fs.mkdirSync(nmSkillDir, { recursive: true });
    fs.writeFileSync(path.join(nmSkillDir, 'SKILL.md'), `---
name: "Should be excluded"
version: "1.0.0"
status: active
author: "test"
tags: test
created: 2025-01-01T00:00:00.000Z
updated: 2025-01-01T00:00:00.000Z
---

# Excluded Skill

## Problem

Test

## Solution

Test

## Verification

Test
`);

    const { execSync } = await import('child_process');
    execSync('git add -A && git commit -m "Add more files"', { cwd: remoteDir, stdio: 'pipe' });

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('team');
    assertEqual(skills.length, 1, 'Should only find non-excluded skill');
    assertEqual(skills[0].id, 'real-skill', 'Should find real-skill');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('imports skill from .skilltree/skills/', async () => {
  const tempDir = createTempDir('skilltree-import');
  const remoteDir = createTempDir('mock-remote-import');
  try {
    await createSkilltreeRepo(remoteDir, [
      {
        path: 'skills/jwt-validation/SKILL.md',
        skillId: 'jwt-validation',
        skill: createMockSkill('jwt-validation', { version: '2.0.0' }),
      },
    ]);

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('team', {
      url: remoteDir,
      access: 'read-only',
    });

    const result = await bank.federation.import('team', 'jwt-validation');

    assertTrue(result.success, 'Import should succeed');

    const skill = await bank.getSkill('@team/jwt-validation');
    assertNotNull(skill);
    assertEqual(skill!.version, '2.0.0', 'Version should match');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('handles config.json with namespace', async () => {
  const tempDir = createTempDir('skilltree-namespace');
  const remoteDir = createTempDir('mock-remote-namespace');
  try {
    await createSkilltreeRepo(
      remoteDir,
      [
        {
          path: 'skills/shared-skill/SKILL.md',
          skillId: 'shared-skill',
          skill: createMockSkill('shared-skill'),
        },
      ],
      {
        version: 1,
        namespace: 'acme-corp',
      }
    );

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('acme', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('acme');
    assertEqual(skills.length, 1, 'Should find skill');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

await test('returns empty for repo without .skilltree directory', async () => {
  const tempDir = createTempDir('skilltree-missing');
  const remoteDir = createTempDir('mock-remote-missing');
  try {
    // Create a repo WITHOUT .skilltree directory
    const { execSync } = await import('child_process');
    fs.mkdirSync(remoteDir, { recursive: true });
    execSync('git init --initial-branch=main', { cwd: remoteDir, stdio: 'pipe' });
    execSync('git config user.email "test@test.com"', { cwd: remoteDir, stdio: 'pipe' });
    execSync('git config user.name "Test"', { cwd: remoteDir, stdio: 'pipe' });
    execSync('git config commit.gpgsign false', { cwd: remoteDir, stdio: 'pipe' });
    fs.writeFileSync(path.join(remoteDir, 'README.md'), '# No skills here');
    execSync('git add -A && git commit -m "Init"', { cwd: remoteDir, stdio: 'pipe' });

    const bank = createSkillBank({
      storage: { basePath: tempDir },
    });
    await bank.initialize();

    await bank.federation.addRemote('empty', {
      url: remoteDir,
      access: 'read-only',
    });

    const skills = await bank.federation.browse('empty');
    assertEqual(skills.length, 0, 'Should find no skills');
  } finally {
    cleanupTempDir(tempDir);
    cleanupTempDir(remoteDir);
  }
});

// =============================================================================
// Error Handling Tests
// =============================================================================

suite('Federation Error Handling');

await test('requires filesystem storage for federation', async () => {
  const memoryBank = createSkillBank(); // Memory storage
  await memoryBank.initialize();

  let threw = false;
  try {
    await memoryBank.addRemote('team', {
      url: '/some/path',
      access: 'read-only',
    });
  } catch (err) {
    threw = true;
    assertContains((err as Error).message, 'filesystem storage', 'Error message');
  }
  assertTrue(threw, 'Should throw error');
});

// Print Summary
printSummary();

} // end runTests

// Vitest wrapper
describe('Federation', () => {
  it('passes all tests', async () => {
    await runTests();
  });
});
