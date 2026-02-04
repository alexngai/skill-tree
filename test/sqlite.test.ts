import { describe, it, expect } from 'vitest';
/**
 * SQLite Storage Adapter Tests
 */

import * as fs from 'fs';
import * as path from 'path';
import { SQLiteStorageAdapter } from '../src/storage/sqlite.js';
import type { Skill, SkillVersion } from '../src/types.js';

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

// Test data
function createTestSkill(id: string, version: string = '1.0.0'): Skill {
  return {
    id,
    name: `Test Skill ${id}`,
    version,
    description: 'A test skill for unit testing',
    problem: 'Test problem description',
    triggerConditions: [
      { type: 'keyword', value: 'test' },
      { type: 'error', value: 'TestError' },
    ],
    solution: 'Test solution steps',
    verification: 'Test verification',
    examples: [
      {
        scenario: 'Test scenario',
        before: 'before state',
        after: 'after state',
      },
    ],
    author: 'test-author',
    tags: ['test', 'unit-test'],
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
  };
}

// Test database path
const testDbPath = path.join(process.cwd(), 'test', '.test-sqlite.db');

// Cleanup function
function cleanup() {
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }
  // Also clean up WAL files
  if (fs.existsSync(`${testDbPath}-wal`)) {
    fs.unlinkSync(`${testDbPath}-wal`);
  }
  if (fs.existsSync(`${testDbPath}-shm`)) {
    fs.unlinkSync(`${testDbPath}-shm`);
  }
}

async function runTests() {
  console.log('========================================');
  console.log('SQLite Storage Adapter Tests');
  console.log('========================================\n');

  // Clean up before tests
  cleanup();

  // ============================================
  // Initialization Tests
  // ============================================
  console.log('Initialization:');

  await test('creates database file', async () => {
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();
    assert(fs.existsSync(testDbPath), 'Database file should exist');
    adapter.close();
  });

  await test('creates database in nested directory', async () => {
    const nestedPath = path.join(process.cwd(), 'test', 'nested', 'dir', 'test.db');
    const adapter = new SQLiteStorageAdapter({ dbPath: nestedPath });
    await adapter.initialize();
    assert(fs.existsSync(nestedPath), 'Database file should exist');
    adapter.close();
    // Cleanup
    fs.unlinkSync(nestedPath);
    fs.rmdirSync(path.dirname(nestedPath));
    fs.rmdirSync(path.dirname(path.dirname(nestedPath)));
  });

  await test('throws if operations called before initialize', async () => {
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    let threw = false;
    try {
      await adapter.listSkills();
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw if not initialized');
  });

  // ============================================
  // CRUD Operations
  // ============================================
  console.log('\nCRUD Operations:');

  await test('saves and retrieves skill', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createTestSkill('crud-test-1');
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('crud-test-1');
    assert(retrieved !== null, 'Skill should be retrieved');
    assertEqual(retrieved?.id, skill.id);
    assertEqual(retrieved?.name, skill.name);

    adapter.close();
  });

  await test('updates existing skill', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createTestSkill('update-test');
    await adapter.saveSkill(skill);

    // Update the skill
    const updatedSkill = { ...skill, name: 'Updated Name', version: '1.0.1' };
    await adapter.saveSkill(updatedSkill);

    const retrieved = await adapter.getSkill('update-test');
    assertEqual(retrieved?.name, 'Updated Name');
    assertEqual(retrieved?.version, '1.0.1');

    adapter.close();
  });

  await test('lists all skills', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('list-1'));
    await adapter.saveSkill(createTestSkill('list-2'));
    await adapter.saveSkill(createTestSkill('list-3'));

    const skills = await adapter.listSkills();
    assertEqual(skills.length, 3);

    adapter.close();
  });

  await test('deletes skill', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('delete-test'));
    let skill = await adapter.getSkill('delete-test');
    assert(skill !== null, 'Skill should exist before delete');

    const deleted = await adapter.deleteSkill('delete-test');
    assert(deleted, 'Delete should return true');

    skill = await adapter.getSkill('delete-test');
    assert(skill === null, 'Skill should not exist after delete');

    adapter.close();
  });

  await test('returns null for non-existent skill', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = await adapter.getSkill('non-existent');
    assert(skill === null, 'Should return null');

    adapter.close();
  });

  await test('returns false when deleting non-existent skill', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const deleted = await adapter.deleteSkill('non-existent');
    assert(!deleted, 'Delete should return false');

    adapter.close();
  });

  // ============================================
  // Filter Tests
  // ============================================
  console.log('\nFilter Operations:');

  await test('filters by status', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const active = { ...createTestSkill('filter-active'), status: 'active' as const };
    const deprecated = { ...createTestSkill('filter-deprecated'), status: 'deprecated' as const };
    const draft = { ...createTestSkill('filter-draft'), status: 'draft' as const };

    await adapter.saveSkill(active);
    await adapter.saveSkill(deprecated);
    await adapter.saveSkill(draft);

    const activeSkills = await adapter.listSkills({ status: ['active'] });
    assertEqual(activeSkills.length, 1);
    assertEqual(activeSkills[0].id, 'filter-active');

    const multiStatus = await adapter.listSkills({ status: ['active', 'draft'] });
    assertEqual(multiStatus.length, 2);

    adapter.close();
  });

  await test('filters by author', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill1 = { ...createTestSkill('author-1'), author: 'alice' };
    const skill2 = { ...createTestSkill('author-2'), author: 'bob' };

    await adapter.saveSkill(skill1);
    await adapter.saveSkill(skill2);

    const aliceSkills = await adapter.listSkills({ author: 'alice' });
    assertEqual(aliceSkills.length, 1);
    assertEqual(aliceSkills[0].author, 'alice');

    adapter.close();
  });

  await test('filters by tags', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill1 = { ...createTestSkill('tag-1'), tags: ['react', 'frontend'] };
    const skill2 = { ...createTestSkill('tag-2'), tags: ['node', 'backend'] };
    const skill3 = { ...createTestSkill('tag-3'), tags: ['react', 'backend'] };

    await adapter.saveSkill(skill1);
    await adapter.saveSkill(skill2);
    await adapter.saveSkill(skill3);

    const reactSkills = await adapter.listSkills({ tags: ['react'] });
    assertEqual(reactSkills.length, 2);

    adapter.close();
  });

  await test('filters by success rate', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const highRate = {
      ...createTestSkill('rate-high'),
      metrics: { usageCount: 10, successRate: 0.9, feedbackScores: [] },
    };
    const lowRate = {
      ...createTestSkill('rate-low'),
      metrics: { usageCount: 10, successRate: 0.3, feedbackScores: [] },
    };

    await adapter.saveSkill(highRate);
    await adapter.saveSkill(lowRate);

    const goodSkills = await adapter.listSkills({ minSuccessRate: 0.5 });
    assertEqual(goodSkills.length, 1);
    assertEqual(goodSkills[0].id, 'rate-high');

    adapter.close();
  });

  await test('filters by date range', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const oldSkill = {
      ...createTestSkill('old'),
      createdAt: new Date('2024-01-01'),
    };
    const newSkill = {
      ...createTestSkill('new'),
      createdAt: new Date('2025-06-01'),
    };

    await adapter.saveSkill(oldSkill);
    await adapter.saveSkill(newSkill);

    const after2025 = await adapter.listSkills({
      createdAfter: new Date('2025-01-01'),
    });
    assertEqual(after2025.length, 1);
    assertEqual(after2025[0].id, 'new');

    adapter.close();
  });

  // ============================================
  // Version Tests
  // ============================================
  console.log('\nVersion Operations:');

  await test('retrieves specific version', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const v1 = createTestSkill('version-test');
    await adapter.saveSkill(v1);

    const v2 = { ...v1, version: '2.0.0', name: 'V2 Name' };
    await adapter.saveSkill(v2);

    const retrievedV1 = await adapter.getSkill('version-test', '1.0.0');
    assertEqual(retrievedV1?.name, 'Test Skill version-test');

    const retrievedV2 = await adapter.getSkill('version-test', '2.0.0');
    assertEqual(retrievedV2?.name, 'V2 Name');

    adapter.close();
  });

  await test('gets version history', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const v1 = createTestSkill('history-test');
    await adapter.saveSkill(v1);

    const v2 = { ...v1, version: '1.1.0' };
    await adapter.saveSkill(v2);

    const v3 = { ...v1, version: '2.0.0' };
    await adapter.saveSkill(v3);

    const history = await adapter.getVersionHistory('history-test');
    assertEqual(history.length, 3);
    assertEqual(history[0].version, '1.0.0');
    assertEqual(history[1].version, '1.1.0');
    assertEqual(history[2].version, '2.0.0');

    adapter.close();
  });

  await test('deletes specific version', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const v1 = createTestSkill('delete-version');
    await adapter.saveSkill(v1);

    const v2 = { ...v1, version: '2.0.0' };
    await adapter.saveSkill(v2);

    await adapter.deleteSkill('delete-version', '1.0.0');

    const history = await adapter.getVersionHistory('delete-version');
    assertEqual(history.length, 1);
    assertEqual(history[0].version, '2.0.0');

    adapter.close();
  });

  // ============================================
  // Lineage Tests
  // ============================================
  console.log('\nLineage Operations:');

  await test('tracks lineage', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createTestSkill('lineage-test');
    await adapter.saveSkill(skill);

    const lineage = await adapter.getLineage('lineage-test');
    assert(lineage !== null, 'Lineage should exist');
    assertEqual(lineage?.rootId, 'lineage-test');

    adapter.close();
  });

  await test('records forks', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const original = createTestSkill('original');
    await adapter.saveSkill(original);

    const forked = { ...createTestSkill('forked'), parentVersion: '1.0.0' };
    await adapter.saveSkill(forked);

    await adapter.addFork('original', 'forked', '1.0.0', 'Test fork');

    const lineage = await adapter.getLineage('original');
    assert(lineage !== null, 'Lineage should exist');
    assertEqual(lineage?.forks.length, 1);
    assertEqual(lineage?.forks[0].forkedSkillId, 'forked');
    assertEqual(lineage?.forks[0].reason, 'Test fork');

    adapter.close();
  });

  // ============================================
  // Search Tests
  // ============================================
  console.log('\nSearch Operations:');

  await test('searches skills with FTS', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath, enableFTS: true });
    await adapter.initialize();

    const skill1 = {
      ...createTestSkill('search-1'),
      name: 'TypeScript Import Fix',
      description: 'Fixes TypeScript import errors',
    };
    const skill2 = {
      ...createTestSkill('search-2'),
      name: 'React Hook Pattern',
      description: 'Best practices for React hooks',
    };
    const skill3 = {
      ...createTestSkill('search-3'),
      name: 'Python Debug',
      description: 'Debugging Python scripts',
    };

    await adapter.saveSkill(skill1);
    await adapter.saveSkill(skill2);
    await adapter.saveSkill(skill3);

    const results = await adapter.searchSkills('TypeScript');
    assertEqual(results.length, 1);
    assertEqual(results[0].id, 'search-1');

    adapter.close();
  });

  await test('searches by problem field', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath, enableFTS: true });
    await adapter.initialize();

    const skill = {
      ...createTestSkill('problem-search'),
      problem: 'When encountering a segmentation fault in C++',
    };
    await adapter.saveSkill(skill);

    const results = await adapter.searchSkills('segmentation fault');
    assertEqual(results.length, 1);

    adapter.close();
  });

  await test('search returns empty for no matches', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath, enableFTS: true });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('no-match'));

    const results = await adapter.searchSkills('xyznonexistent');
    assertEqual(results.length, 0);

    adapter.close();
  });

  // ============================================
  // Statistics Tests
  // ============================================
  console.log('\nStatistics Operations:');

  await test('gets tag counts', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill({ ...createTestSkill('tag-count-1'), tags: ['react', 'frontend'] });
    await adapter.saveSkill({ ...createTestSkill('tag-count-2'), tags: ['react', 'testing'] });
    await adapter.saveSkill({ ...createTestSkill('tag-count-3'), tags: ['node', 'backend'] });

    const counts = await adapter.getTagCounts();
    assertEqual(counts.get('react'), 2);
    assertEqual(counts.get('node'), 1);
    assertEqual(counts.get('frontend'), 1);

    adapter.close();
  });

  await test('gets status counts', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill({ ...createTestSkill('status-1'), status: 'active' });
    await adapter.saveSkill({ ...createTestSkill('status-2'), status: 'active' });
    await adapter.saveSkill({ ...createTestSkill('status-3'), status: 'deprecated' });

    const counts = await adapter.getStatusCounts();
    assertEqual(counts.get('active'), 2);
    assertEqual(counts.get('deprecated'), 1);

    adapter.close();
  });

  // ============================================
  // Import/Export Tests
  // ============================================
  console.log('\nImport/Export Operations:');

  await test('exports all skills', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('export-1'));
    await adapter.saveSkill(createTestSkill('export-2'));

    const exported = await adapter.exportAll();
    assertEqual(exported.length, 2);

    adapter.close();
  });

  await test('imports skills', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skills = [
      createTestSkill('import-1'),
      createTestSkill('import-2'),
      createTestSkill('import-3'),
    ];

    const result = await adapter.importSkills(skills);
    assertEqual(result.imported, 3);
    assertEqual(result.failed, 0);

    const all = await adapter.listSkills();
    assertEqual(all.length, 3);

    adapter.close();
  });

  // ============================================
  // Edge Cases
  // ============================================
  console.log('\nEdge Cases:');

  await test('handles skill with optional fields', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill: Skill = {
      ...createTestSkill('optional-fields'),
      notes: 'Some notes',
      parentVersion: '0.9.0',
      derivedFrom: ['other-skill'],
      source: {
        type: 'extracted',
        sessionId: 'session-123',
        importedAt: new Date('2025-01-01'),
      },
    };
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('optional-fields');
    assertEqual(retrieved?.notes, 'Some notes');
    assertEqual(retrieved?.parentVersion, '0.9.0');
    assertEqual(retrieved?.derivedFrom?.length, 1);
    assertEqual(retrieved?.source?.type, 'extracted');

    adapter.close();
  });

  await test('handles skill with empty arrays', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill: Skill = {
      ...createTestSkill('empty-arrays'),
      tags: [],
      triggerConditions: [],
      examples: [],
    };
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('empty-arrays');
    assertEqual(retrieved?.tags.length, 0);
    assertEqual(retrieved?.triggerConditions.length, 0);
    assertEqual(retrieved?.examples.length, 0);

    adapter.close();
  });

  await test('handles special characters in content', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill: Skill = {
      ...createTestSkill('special-chars'),
      name: "Skill with 'quotes' and \"double quotes\"",
      description: 'Contains SQL injection attempt: \'; DROP TABLE skills; --',
      solution: 'Handle unicode: 日本語 emoji: 🎉',
    };
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('special-chars');
    assertEqual(retrieved?.name, "Skill with 'quotes' and \"double quotes\"");
    assert(retrieved?.description.includes('DROP TABLE'), 'Should preserve SQL-like text');
    assert(retrieved?.solution.includes('日本語'), 'Should handle unicode');

    adapter.close();
  });

  await test('handles reopening database', async () => {
    cleanup();

    // First session
    let adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();
    await adapter.saveSkill(createTestSkill('reopen-test'));
    adapter.close();

    // Second session
    adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();
    const skill = await adapter.getSkill('reopen-test');
    assert(skill !== null, 'Skill should persist across sessions');
    adapter.close();
  });

  await test('works with WAL mode disabled', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({
      dbPath: testDbPath,
      walMode: false,
    });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('no-wal'));
    const skill = await adapter.getSkill('no-wal');
    assert(skill !== null, 'Should work without WAL');

    adapter.close();
  });

  await test('works with FTS disabled', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({
      dbPath: testDbPath,
      enableFTS: false,
    });
    await adapter.initialize();

    await adapter.saveSkill({
      ...createTestSkill('no-fts'),
      description: 'Searchable content',
    });

    // Should fall back to basic text search
    const results = await adapter.searchSkills('Searchable');
    assertEqual(results.length, 1);

    adapter.close();
  });

  // Final cleanup
  cleanup();

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Sqlite', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
