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

describe('Materializer', () => {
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

    // Save a skill so it exists on disk
    await storage.saveSkill(createTestSkill('my-skill'));

    const symlinkDir = path.join(tmpDir, '.claude', 'skills');
    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [symlinkDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Verify symlink was created
    const symlinkPath = path.join(symlinkDir, 'my-skill');
    expect(fs.existsSync(symlinkPath)).toBe(true);

    const stat = fs.lstatSync(symlinkPath);
    expect(stat.isSymbolicLink()).toBe(true);

    // Verify it points to the right place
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

    // Symlink exists
    expect(fs.existsSync(path.join(symlinkDir, 'delete-me'))).toBe(true);

    // Delete skill and notify materializer
    await storage.deleteSkill('delete-me');
    await mat.onSkillDeleted('delete-me');

    // Symlink should be gone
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

    // AGENTS.md should exist with markers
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

    // Pre-existing content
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

    // Add another skill and regenerate
    await storage.saveSkill(createTestSkill('regen-test-2'));
    await mat.regenerateAgentsMd();

    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('regen-test');
    expect(content).toContain('regen-test-2');

    // Should have exactly one pair of markers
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

    // Create a stale symlink pointing into our .skilltree
    const staleTarget = path.join(basePath, '.skilltree', 'skills', 'dead-skill');
    fs.mkdirSync(staleTarget, { recursive: true });
    fs.symlinkSync(staleTarget, path.join(symlinkDir, 'dead-skill'), 'dir');

    const config: MaterializationConfig = {
      enabled: true,
      symlinkPaths: [symlinkDir],
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Stale symlink should be removed
    expect(fs.existsSync(path.join(symlinkDir, 'dead-skill'))).toBe(false);
    // Live symlink should exist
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
      debounceMs: 10000, // long debounce
    };

    const mat = new Materializer(storage, basePath, config);
    await mat.initialize();

    // Save two skills rapidly
    await storage.saveSkill(createTestSkill('debounce-1'));
    await mat.onSkillChanged('debounce-1');
    await storage.saveSkill(createTestSkill('debounce-2'));
    await mat.onSkillChanged('debounce-2');

    // Flush pending writes
    await mat.flush();

    const content = fs.readFileSync(agentsMdPath, 'utf-8');
    expect(content).toContain('debounce-1');
    expect(content).toContain('debounce-2');

    mat.shutdown();
  });
});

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
        debounceMs: 0, // immediate for testing
      },
    });

    await bank.initialize();
    await bank.saveSkill(createTestSkill('integrated'));

    // Give async materialization a tick to complete
    await new Promise((r) => setTimeout(r, 50));

    // Symlink should exist
    expect(fs.existsSync(path.join(symlinkDir, 'integrated'))).toBe(true);

    // AGENTS.md should be generated (may need a small delay for debounce=0)
    await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(path.join(tmpDir, 'AGENTS.md'))).toBe(true);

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

    // No crash, no symlinks (no basePath)
    expect(fs.existsSync(path.join(tmpDir, '.claude', 'skills'))).toBe(false);

    await bank.shutdown();
  });
});
