import { describe, it, expect } from 'vitest';
/**
 * Tests for storage adapters
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertNull, assertArrayLength, printSummary } from './utils.js';
import { MemoryStorageAdapter, FilesystemStorageAdapter } from '../src/storage/index.js';
import type { Skill } from '../src/types.js';

// Test data directory
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-storage-test-${Date.now()}`);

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
      { type: 'keyword', value: 'test, testing' },
    ],
    solution: '1. First step\n2. Second step\n3. Third step',
    verification: 'Run the tests to verify',
    examples: [
      { scenario: 'Basic usage', before: 'const x = 1', after: 'const x = 2' },
    ],
    notes: 'Some additional notes about this skill',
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

async function cleanup() {
  try {
    await fs.rm(TEST_DIR, { recursive: true });
  } catch {
    // Directory might not exist
  }
}

async function runTests() {
  // ==========================================================================
  // MemoryStorageAdapter Tests
  // ==========================================================================

  suite('MemoryStorageAdapter:');

  await test('initializes successfully', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    // No error means success
    assertTrue(true);
  });

  await test('throws if not initialized', async () => {
    const storage = new MemoryStorageAdapter();
    let threw = false;
    try {
      await storage.getSkill('test');
    } catch (e) {
      threw = true;
      assertTrue((e as Error).message.includes('not initialized'));
    }
    assertTrue(threw);
  });

  await test('saves and retrieves skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const skill = createSampleSkill();
    await storage.saveSkill(skill);

    const retrieved = await storage.getSkill('test-skill');
    assertNotNull(retrieved);
    assertEqual(retrieved!.id, 'test-skill');
    assertEqual(retrieved!.name, 'Test Skill');
    assertEqual(retrieved!.version, '1.0.0');
  });

  await test('retrieves specific version', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const skill1 = createSampleSkill({ version: '1.0.0' });
    const skill2 = createSampleSkill({ version: '2.0.0', name: 'Updated Skill' });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);

    const v1 = await storage.getSkill('test-skill', '1.0.0');
    const v2 = await storage.getSkill('test-skill', '2.0.0');
    const latest = await storage.getSkill('test-skill');

    assertNotNull(v1);
    assertNotNull(v2);
    assertEqual(v1!.version, '1.0.0');
    assertEqual(v2!.version, '2.0.0');
    assertEqual(latest!.version, '2.0.0'); // Latest
  });

  await test('returns null for non-existent skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const result = await storage.getSkill('non-existent');
    assertNull(result);
  });

  await test('lists all skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'skill-1', name: 'Skill 1' }));
    await storage.saveSkill(createSampleSkill({ id: 'skill-2', name: 'Skill 2' }));
    await storage.saveSkill(createSampleSkill({ id: 'skill-3', name: 'Skill 3' }));

    const skills = await storage.listSkills();
    assertArrayLength(skills, 3);
  });

  await test('lists only latest versions', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0' }));

    const skills = await storage.listSkills();
    assertArrayLength(skills, 1);
    assertEqual(skills[0].version, '2.0.0');
  });

  await test('filters by status', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'active-skill', status: 'active' }));
    await storage.saveSkill(createSampleSkill({ id: 'draft-skill', status: 'draft' }));
    await storage.saveSkill(createSampleSkill({ id: 'deprecated-skill', status: 'deprecated' }));

    const activeOnly = await storage.listSkills({ status: ['active'] });
    assertArrayLength(activeOnly, 1);
    assertEqual(activeOnly[0].id, 'active-skill');

    const activeAndDraft = await storage.listSkills({ status: ['active', 'draft'] });
    assertArrayLength(activeAndDraft, 2);
  });

  await test('filters by tags', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'ts-skill', tags: ['typescript'] }));
    await storage.saveSkill(createSampleSkill({ id: 'js-skill', tags: ['javascript'] }));
    await storage.saveSkill(createSampleSkill({ id: 'both-skill', tags: ['typescript', 'javascript'] }));

    const tsSkills = await storage.listSkills({ tags: ['typescript'] });
    assertArrayLength(tsSkills, 2);
  });

  await test('filters by author', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'skill-1', author: 'alice' }));
    await storage.saveSkill(createSampleSkill({ id: 'skill-2', author: 'bob' }));

    const aliceSkills = await storage.listSkills({ author: 'alice' });
    assertArrayLength(aliceSkills, 1);
    assertEqual(aliceSkills[0].id, 'skill-1');
  });

  await test('deletes skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill());

    const deleted = await storage.deleteSkill('test-skill');
    assertTrue(deleted);

    const result = await storage.getSkill('test-skill');
    assertNull(result);
  });

  await test('deletes specific version', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0' }));

    await storage.deleteSkill('test-skill', '1.0.0');

    const v1 = await storage.getSkill('test-skill', '1.0.0');
    const v2 = await storage.getSkill('test-skill', '2.0.0');

    assertNull(v1);
    assertNotNull(v2);
  });

  await test('returns false when deleting non-existent', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const deleted = await storage.deleteSkill('non-existent');
    assertFalse(deleted);
  });

  await test('searches skills by text', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({
      id: 'typescript-skill',
      name: 'TypeScript Fix',
      description: 'Fix TypeScript errors',
    }));
    await storage.saveSkill(createSampleSkill({
      id: 'python-skill',
      name: 'Python Helper',
      description: 'Help with Python code',
    }));

    const results = await storage.searchSkills('typescript');
    assertArrayLength(results, 1);
    assertEqual(results[0].id, 'typescript-skill');
  });

  await test('searches with multiple terms (AND)', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({
      id: 'skill-1',
      description: 'TypeScript error handling',
      triggerConditions: [{ type: 'error', value: 'module not found' }],
    }));
    await storage.saveSkill(createSampleSkill({
      id: 'skill-2',
      description: 'TypeScript performance',
      triggerConditions: [{ type: 'keyword', value: 'slow, optimization' }],
    }));

    const results = await storage.searchSkills('typescript error');
    assertArrayLength(results, 1);
    assertEqual(results[0].id, 'skill-1');
  });

  await test('gets version history', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '1.1.0' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0' }));

    const history = await storage.getVersionHistory('test-skill');
    assertArrayLength(history, 3);
    assertEqual(history[0].version, '1.0.0');
    assertEqual(history[1].version, '1.1.0');
    assertEqual(history[2].version, '2.0.0');
  });

  await test('gets lineage', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0' }));

    const lineage = await storage.getLineage('test-skill');
    assertNotNull(lineage);
    assertEqual(lineage!.rootId, 'test-skill');
    assertArrayLength(lineage!.versions, 2);
  });

  await test('clear removes all skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'skill-1' }));
    await storage.saveSkill(createSampleSkill({ id: 'skill-2' }));

    storage.clear();

    const skills = await storage.listSkills();
    assertArrayLength(skills, 0);
  });

  // ==========================================================================
  // FilesystemStorageAdapter Tests
  // ==========================================================================

  suite('FilesystemStorageAdapter:');

  // Clean up before and after filesystem tests
  await cleanup();

  await test('initializes and creates directories', async () => {
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    const stat = await fs.stat(TEST_DIR);
    assertTrue(stat.isDirectory());
  });

  await test('saves skill as SKILL.md', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({
      basePath: TEST_DIR,
      openSkillsCompatible: true,
    });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill());

    // Skills are now stored in .skilltree/skills/
    const skillPath = path.join(TEST_DIR, '.skilltree', 'skills', 'test-skill', 'SKILL.md');
    const exists = await fs.access(skillPath).then(() => true).catch(() => false);
    assertTrue(exists);

    const content = await fs.readFile(skillPath, 'utf-8');
    assertTrue(content.startsWith('---'));
    assertTrue(content.includes('name: Test Skill'));
    assertTrue(content.includes('## Problem'));
    assertTrue(content.includes('## Solution'));
  });

  await test('saves metadata file', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill());

    // Metadata is stored alongside skills in .skilltree/skills/
    const metaPath = path.join(TEST_DIR, '.skilltree', 'skills', 'test-skill', '.skilltree.json');
    const exists = await fs.access(metaPath).then(() => true).catch(() => false);
    assertTrue(exists);
  });

  await test('retrieves saved skill', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    const original = createSampleSkill();
    await storage.saveSkill(original);

    const retrieved = await storage.getSkill('test-skill');
    assertNotNull(retrieved);
    assertEqual(retrieved!.id, 'test-skill');
    assertEqual(retrieved!.name, 'Test Skill');
    assertEqual(retrieved!.version, '1.0.0');
    assertEqual(retrieved!.status, 'active');
    assertArrayLength(retrieved!.triggerConditions, 2);
    assertArrayLength(retrieved!.examples, 1);
  });

  await test('returns null for non-existent skill', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    const result = await storage.getSkill('non-existent');
    assertNull(result);
  });

  await test('lists skills from directories', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ id: 'skill-1', name: 'Skill 1' }));
    await storage.saveSkill(createSampleSkill({ id: 'skill-2', name: 'Skill 2' }));

    const skills = await storage.listSkills();
    assertArrayLength(skills, 2);
  });

  await test('deletes skill directory', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill());

    const deleted = await storage.deleteSkill('test-skill');
    assertTrue(deleted);

    // Skills are stored in .skilltree/skills/
    const skillDir = path.join(TEST_DIR, '.skilltree', 'skills', 'test-skill');
    const exists = await fs.access(skillDir).then(() => true).catch(() => false);
    assertFalse(exists);
  });

  await test('searches skills', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({
      id: 'ts-skill',
      name: 'TypeScript Skill',
      description: 'Helps with TypeScript',
    }));
    await storage.saveSkill(createSampleSkill({
      id: 'py-skill',
      name: 'Python Skill',
      description: 'Helps with Python',
    }));

    const results = await storage.searchSkills('typescript');
    assertArrayLength(results, 1);
    assertEqual(results[0].id, 'ts-skill');
  });

  await test('tracks version history', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({
      basePath: TEST_DIR,
      trackVersions: true,
    });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0' }));
    await storage.saveSkill(createSampleSkill({ version: '1.1.0' }));

    const history = await storage.getVersionHistory('test-skill');
    assertArrayLength(history, 2);
  });

  await test('retrieves specific version', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({
      basePath: TEST_DIR,
      trackVersions: true,
    });
    await storage.initialize();

    await storage.saveSkill(createSampleSkill({ version: '1.0.0', name: 'Version 1' }));
    await storage.saveSkill(createSampleSkill({ version: '2.0.0', name: 'Version 2' }));

    const v1 = await storage.getSkill('test-skill', '1.0.0');
    assertNotNull(v1);
    assertEqual(v1!.name, 'Version 1');
  });

  await test('parses trigger conditions from markdown', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    const skill = createSampleSkill({
      triggerConditions: [
        { type: 'error', value: 'Cannot find module', description: 'Module not found' },
        { type: 'pattern', value: 'import.*from' },
      ],
    });
    await storage.saveSkill(skill);

    const retrieved = await storage.getSkill('test-skill');
    assertNotNull(retrieved);
    assertArrayLength(retrieved!.triggerConditions, 2);
    assertEqual(retrieved!.triggerConditions[0].type, 'error');
    assertEqual(retrieved!.triggerConditions[0].value, 'Cannot find module');
  });

  await test('parses examples from markdown', async () => {
    await cleanup();
    const storage = new FilesystemStorageAdapter({ basePath: TEST_DIR });
    await storage.initialize();

    const skill = createSampleSkill({
      examples: [
        { scenario: 'Test Case 1', before: 'old code', after: 'new code' },
        { scenario: 'Test Case 2', before: 'before state', after: 'after state' },
      ],
    });
    await storage.saveSkill(skill);

    const retrieved = await storage.getSkill('test-skill');
    assertNotNull(retrieved);
    assertArrayLength(retrieved!.examples, 2);
    assertEqual(retrieved!.examples[0].scenario, 'Test Case 1');
    assertEqual(retrieved!.examples[0].before, 'old code');
    assertEqual(retrieved!.examples[0].after, 'new code');
  });

  // Cleanup after tests
  await cleanup();

  return printSummary();
}

describe('Storage', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
