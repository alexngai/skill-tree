import { describe, it, expect, beforeEach, afterEach } from 'vitest';
/**
 * Materialization Tests
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Materializer } from '../src/materialization/materializer.js';
import { SkillBank } from '../src/skill-bank.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import { CachedStorageAdapter } from '../src/storage/cached.js';
import type { Skill, MaterializationConfig } from '../src/types.js';

// Test data
function createTestSkill(id: string, name: string = `Test Skill ${id}`): Skill {
  return {
    id,
    name,
    version: '1.0.0',
    description: `Description for ${name}`,
    instructions: `Step-by-step solution for ${name}:\n1. First step\n2. Second step`,
    author: 'test',
    tags: ['test'],
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-15'),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
  };
}

// ===========================================================================
// Symlink mode (original tests)
// ===========================================================================

describe('Materializer (symlink mode)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-mat-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function setupStorage() {
    const basePath = tmpDir;
    const storage = new CachedStorageAdapter({
      basePath,
      openSkillsCompatible: true,
    });
    return { basePath, storage };
  }

  it('creates symlinks in configured paths on initialize', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('my-skill'));

    const symlinkDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [symlinkDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    const symlinkPath = path.join(symlinkDir, 'my-skill');
    expect(fs.existsSync(symlinkPath)).toBe(true);

    const stat = fs.lstatSync(symlinkPath);
    expect(stat.isSymbolicLink()).toBe(true);

    const target = fs.readlinkSync(symlinkPath);
    expect(path.resolve(target)).toBe(
      path.resolve(path.join(basePath, '.skilltree', 'skills', 'my-skill'))
    );
  });

  it('removes symlinks when skill is deleted', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('delete-me'));

    const symlinkDir = path.join(tmpDir, '.agent', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [symlinkDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(path.join(symlinkDir, 'delete-me'))).toBe(true);

    await storage.deleteSkill('delete-me');
    await mat.onSkillDeleted('delete-me');

    expect(fs.existsSync(path.join(symlinkDir, 'delete-me'))).toBe(false);
  });

  it('generates AGENTS.md with markers', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('gen-test'));

    const agentsMdPath = path.join(tmpDir, 'AGENTS.md');
    const config: MaterializationConfig = {
      enabled: true,
      agentsMdPath,
      agentsMdFormat: 'xml',
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(agentsMdPath)).toBe(true);
    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('<!-- SKILLTREE_START -->');
    expect(content).toContain('<!-- SKILLTREE_END -->');
    expect(content).toContain('gen-test');
  });

  it('preserves existing AGENTS.md content outside markers', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('preserve-test'));

    const agentsMdPath = path.join(tmpDir, 'AGENTS.md');
    fs.writeFileSync(agentsMdPath, '# My Project\n\nSome existing content.\n');

    const config: MaterializationConfig = {
      enabled: true,
      agentsMdPath,
      agentsMdFormat: 'xml',
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('# My Project');
    expect(content).toContain('Some existing content.');
    expect(content).toContain('<!-- SKILLTREE_START -->');
    expect(content).toContain('preserve-test');
  });

  it('replaces only marker section on regeneration', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('regen-test'));

    const agentsMdPath = path.join(tmpDir, 'AGENTS.md');
    const config: MaterializationConfig = {
      enabled: true,
      agentsMdPath,
      agentsMdFormat: 'xml',
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    await storage.saveSkill(createTestSkill('regen-test-2'));
    await mat.regenerateAgentsMd();

    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('regen-test');
    expect(content).toContain('regen-test-2');

    const startCount = (content.match(/<!-- SKILLTREE_START -->/g) || []).length;
    const endCount = (content.match(/<!-- SKILLTREE_END -->/g) || []).length;
    expect(startCount).toBe(1);
    expect(endCount).toBe(1);
  });

  it('cleans up stale symlinks on initialize', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('alive'));

    const symlinkDir = path.join(tmpDir, '.claude', 'skills');
    fs.mkdirSync(symlinkDir, { recursive: true });

    const staleTarget = path.join(basePath, '.skilltree', 'skills', 'dead-skill');
    fs.mkdirSync(staleTarget, { recursive: true });
    fs.symlinkSync(staleTarget, path.join(symlinkDir, 'dead-skill'), 'dir');

    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [symlinkDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(path.join(symlinkDir, 'dead-skill'))).toBe(false);
    expect(fs.existsSync(path.join(symlinkDir, 'alive'))).toBe(true);
  });

  it('supports multiple symlink paths', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('multi'));

    const claudeDir = path.join(tmpDir, '.claude', 'skills');
    const agentDir = path.join(tmpDir, '.agent', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [claudeDir, agentDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(path.join(claudeDir, 'multi'))).toBe(true);
    expect(fs.existsSync(path.join(agentDir, 'multi'))).toBe(true);
  });

  it('does nothing when disabled', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('noop'));

    const symlinkDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: false,
      symlinkPaths: [symlinkDir],
      agentsMdPath: path.join(tmpDir, 'AGENTS.md'),
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(symlinkDir)).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'AGENTS.md'))).toBe(false);
  });

  it('debounces AGENTS.md regeneration via flush', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();

    const agentsMdPath = path.join(tmpDir, 'AGENTS.md');
    const config: MaterializationConfig = {
      enabled: true,
      agentsMdPath,
      agentsMdFormat: 'xml',
      debounceMs: 10000,
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    await storage.saveSkill(createTestSkill('debounce-1'));
    await mat.onSkillChanged('debounce-1');
    await storage.saveSkill(createTestSkill('debounce-2'));
    await mat.onSkillChanged('debounce-2');

    await mat.flush();

    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('debounce-1');
    expect(content).toContain('debounce-2');

    mat.shutdown();
  });
});

// ===========================================================================
// Copy mode
// ===========================================================================

describe('Materializer (copy mode)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-mat-copy-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function setupStorage() {
    const basePath = tmpDir;
    const storage = new CachedStorageAdapter({
      basePath,
      openSkillsCompatible: true,
    });
    return { basePath, storage };
  }

  it('copies skill directories instead of symlinking', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('copy-skill'));

    const targetDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      mode: 'copy',
      symlinkPaths: [targetDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    const copiedPath = path.join(targetDir, 'copy-skill');
    expect(fs.existsSync(copiedPath)).toBe(true);

    // Should NOT be a symlink
    const stat = fs.lstatSync(copiedPath);
    expect(stat.isSymbolicLink()).toBe(false);
    expect(stat.isDirectory()).toBe(true);

    // Should have SKILL.md
    expect(fs.existsSync(path.join(copiedPath, 'SKILL.md'))).toBe(true);

    // Should have management marker
    expect(fs.existsSync(path.join(copiedPath, '.skilltree-managed'))).toBe(true);
  });

  it('refreshes copies on skill update', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('update-copy'));

    const targetDir = path.join(tmpDir, '.agent', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      mode: 'copy',
      symlinkPaths: [targetDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Update the skill
    const updated = createTestSkill('update-copy');
    updated.instructions = 'Updated instructions!';
    await storage.saveSkill(updated);
    await mat.onSkillChanged('update-copy');

    // The copy should be refreshed (has marker)
    const copiedPath = path.join(targetDir, 'update-copy');
    expect(fs.existsSync(path.join(copiedPath, '.skilltree-managed'))).toBe(true);
  });

  it('removes copies on skill delete', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('delete-copy'));

    const targetDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      mode: 'copy',
      symlinkPaths: [targetDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    expect(fs.existsSync(path.join(targetDir, 'delete-copy'))).toBe(true);

    await storage.deleteSkill('delete-copy');
    await mat.onSkillDeleted('delete-copy');

    expect(fs.existsSync(path.join(targetDir, 'delete-copy'))).toBe(false);
  });

  it('does not remove unmanaged directories', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();

    const targetDir = path.join(tmpDir, '.claude', 'skills');
    fs.mkdirSync(targetDir, { recursive: true });

    // Create a manual (unmanaged) skill directory
    const manualDir = path.join(targetDir, 'manual-skill');
    fs.mkdirSync(manualDir, { recursive: true });
    fs.writeFileSync(path.join(manualDir, 'SKILL.md'), '---\nname: manual\n---\n');

    const config: MaterializationConfig = {
      enabled: true,
      mode: 'copy',
      symlinkPaths: [targetDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Manual directory should not be touched
    expect(fs.existsSync(manualDir)).toBe(true);
  });

  it('cleans up stale copies with marker on initialize', async () => {
    const { basePath, storage } = setupStorage();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('alive'));

    const targetDir = path.join(tmpDir, '.claude', 'skills');
    fs.mkdirSync(targetDir, { recursive: true });

    // Create a stale managed copy
    const staleDir = path.join(targetDir, 'dead-skill');
    fs.mkdirSync(staleDir, { recursive: true });
    fs.writeFileSync(path.join(staleDir, '.skilltree-managed'), '{}');

    const config: MaterializationConfig = {
      enabled: true,
      mode: 'copy',
      symlinkPaths: [targetDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Stale managed copy should be removed
    expect(fs.existsSync(staleDir)).toBe(false);
    // Live skill should be copied
    expect(fs.existsSync(path.join(targetDir, 'alive'))).toBe(true);
  });
});

// ===========================================================================
// File watcher
// ===========================================================================

describe('Materializer (watcher)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-mat-watch-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('watch() and unwatch() lifecycle works without errors', async () => {
    const basePath = tmpDir;
    const storage = new CachedStorageAdapter({
      basePath,
      openSkillsCompatible: true,
    });
    await storage.initialize();
    await storage.saveSkill(createTestSkill('watch-test'));

    const targetDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [targetDir],
      debounceMs: 50,
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Should not throw
    mat.watch();
    mat.unwatch();
    mat.shutdown();
  });

  it('watch does nothing when disabled', () => {
    const storage = new MemoryStorageAdapter();
    const config: MaterializationConfig = {
      enabled: false,
      symlinkPaths: [],
    };

    const mat = new Materializer(storage, tmpDir, config);
    // Should not throw
    mat.watch();
    mat.unwatch();
  });
});

// ===========================================================================
// SkillBank integration
// ===========================================================================

describe('SkillBank materialization integration', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-bank-mat-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('materializes on skill save when configured', async () => {
    const symlinkDir = path.join(tmpDir, '.claude', 'skills');

    const bank = new SkillBank({
      storage: { basePath: tmpDir, openSkillsCompatible: true },
      materialization: {
        enabled: true,
        symlinkPaths: [symlinkDir],
        agentsMdPath: path.join(tmpDir, 'AGENTS.md'),
        agentsMdFormat: 'xml',
        debounceMs: 0,
      },
    });

    await bank.initialize();
    await bank.saveSkill(createTestSkill('integrated'));

    await new Promise((r) => setTimeout(r, 50));

    expect(fs.existsSync(path.join(symlinkDir, 'integrated'))).toBe(true);

    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(path.join(tmpDir, 'AGENTS.md'))).toBe(true);

    await bank.shutdown();
  });

  it('materializes in copy mode via SkillBank', async () => {
    const targetDir = path.join(tmpDir, '.agent', 'skills');

    const bank = new SkillBank({
      storage: { basePath: tmpDir, openSkillsCompatible: true },
      materialization: {
        enabled: true,
        mode: 'copy',
        symlinkPaths: [targetDir],
        debounceMs: 0,
      },
    });

    await bank.initialize();
    await bank.saveSkill(createTestSkill('copy-integrated'));

    await new Promise((r) => setTimeout(r, 50));

    const copiedPath = path.join(targetDir, 'copy-integrated');
    expect(fs.existsSync(copiedPath)).toBe(true);

    const stat = fs.lstatSync(copiedPath);
    expect(stat.isSymbolicLink()).toBe(false);
    expect(stat.isDirectory()).toBe(true);

    await bank.shutdown();
  });

  it('skips materialization with memory storage', async () => {
    const bank = new SkillBank({
      storage: { type: 'memory' },
      materialization: {
        enabled: true,
        symlinkPaths: [path.join(tmpDir, '.claude', 'skills')],
      },
    });

    await bank.initialize();
    await bank.saveSkill(createTestSkill('mem-test'));

    expect(fs.existsSync(path.join(tmpDir, '.claude', 'skills'))).toBe(false);

    await bank.shutdown();
  });
});
