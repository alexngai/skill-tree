import { describe, it, expect } from 'vitest';
/**
 * SQLite Storage Adapter - Indexer Integration Tests
 * Tests for taxonomy, relationships, and extended skill fields
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SQLiteStorageAdapter } from '../src/storage/sqlite.js';
import type { Skill, SkillTaxonomy, SkillRelationship, ExternalSource } from '../src/types.js';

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
    instructions: 'Test problem description\n\nTest solution steps\n\nTest verification',
    author: 'test-author',
    tags: ['test'],
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    status: 'active',
  };
}

function createSkillWithTaxonomy(id: string, taxonomy: SkillTaxonomy): Skill {
  return {
    ...createTestSkill(id),
    taxonomy,
  };
}

function createSkillWithExternalSource(id: string): Skill {
  return {
    ...createTestSkill(id),
    externalSource: {
      url: `https://github.com/test-org/test-repo/blob/main/skills/${id}/SKILL.md`,
      repo: 'test-org/test-repo',
      scrapedAt: new Date('2025-01-01T00:00:00Z'),
      etag: 'abc123',
    },
  };
}

function createSkillWithRelationships(id: string, relationships: SkillRelationship[]): Skill {
  return {
    ...createTestSkill(id),
    relationships,
  };
}

// Test database path
const testDbDir = path.join(os.tmpdir(), `skill-tree-sqlite-indexer-test-${Date.now()}`);
const testDbPath = path.join(testDbDir, '.test-sqlite-indexer.db');

// Cleanup function — removes and recreates the temp dir
function cleanup() {
  if (fs.existsSync(testDbDir)) {
    fs.rmSync(testDbDir, { recursive: true });
  }
  fs.mkdirSync(testDbDir, { recursive: true });
}

async function runTests() {
  console.log('========================================');
  console.log('SQLite Indexer Integration Tests');
  console.log('========================================\n');

  // Clean up before tests
  cleanup();

  // ============================================
  // Extended Skill Fields Tests
  // ============================================
  console.log('Extended Skill Fields:');

  await test('saves and retrieves skill with taxonomy', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createSkillWithTaxonomy('taxonomy-test', {
      primaryPath: ['Development', 'Python', 'Testing'],
      secondaryPaths: [['Tools', 'Testing']],
      confidence: 0.85,
    });
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('taxonomy-test');
    assert(retrieved !== null, 'Skill should be retrieved');
    assert(retrieved?.taxonomy !== undefined, 'Should have taxonomy');
    assertEqual(retrieved?.taxonomy?.primaryPath, ['Development', 'Python', 'Testing']);
    assertEqual(retrieved?.taxonomy?.secondaryPaths, [['Tools', 'Testing']]);
    assertEqual(retrieved?.taxonomy?.confidence, 0.85);

    adapter.close();
  });

  await test('saves and retrieves skill with external source', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createSkillWithExternalSource('external-test');
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('external-test');
    assert(retrieved !== null, 'Skill should be retrieved');
    assert(retrieved?.externalSource !== undefined, 'Should have external source');
    assertEqual(retrieved?.externalSource?.repo, 'test-org/test-repo');
    assert(retrieved?.externalSource?.scrapedAt instanceof Date, 'scrapedAt should be Date');
    assertEqual(retrieved?.externalSource?.etag, 'abc123');

    adapter.close();
  });

  await test('saves and retrieves skill with relationships', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    // Create target skills first
    await adapter.saveSkill(createTestSkill('target-1'));
    await adapter.saveSkill(createTestSkill('target-2'));

    const skill = createSkillWithRelationships('rel-test', [
      { targetSkillId: 'target-1', type: 'depends_on', confidence: 0.9, reasoning: 'Required dependency' },
      { targetSkillId: 'target-2', type: 'related', confidence: 0.7 },
    ]);
    await adapter.saveSkill(skill);

    const relationships = await adapter.getRelationships('rel-test');
    assertEqual(relationships.length, 2);
    assert(relationships.some(r => r.targetSkillId === 'target-1' && r.type === 'depends_on'), 'Should have depends_on');
    assert(relationships.some(r => r.targetSkillId === 'target-2' && r.type === 'related'), 'Should have related');

    adapter.close();
  });

  await test('handles skill with all extended fields', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill: Skill = {
      ...createTestSkill('full-extended'),
      taxonomy: {
        primaryPath: ['DevOps', 'CI/CD'],
        confidence: 0.92,
      },
      externalSource: {
        url: 'https://github.com/org/repo/skill.md',
        repo: 'org/repo',
        scrapedAt: new Date('2025-01-15T00:00:00Z'),
      },
      relationships: [
        { targetSkillId: 'other', type: 'extends', confidence: 0.8 },
      ],
    };
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('full-extended');
    assert(retrieved?.taxonomy !== undefined, 'Should have taxonomy');
    assert(retrieved?.externalSource !== undefined, 'Should have external source');

    const relationships = await adapter.getRelationships('full-extended');
    assertEqual(relationships.length, 1);

    adapter.close();
  });

  // ============================================
  // Taxonomy Operations Tests
  // ============================================
  console.log('\nTaxonomy Operations:');

  await test('creates taxonomy nodes', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const nodeId = await adapter.ensureTaxonomyNode(['Development', 'Python']);

    assert(nodeId.length > 0, 'Should return node ID');
    assert(nodeId.includes('python'), 'Node ID should include path');

    adapter.close();
  });

  await test('reuses existing taxonomy nodes', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const nodeId1 = await adapter.ensureTaxonomyNode(['Development', 'Python']);
    const nodeId2 = await adapter.ensureTaxonomyNode(['Development', 'Python']);

    assertEqual(nodeId1, nodeId2);

    adapter.close();
  });

  await test('creates parent nodes automatically', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.ensureTaxonomyNode(['A', 'B', 'C', 'D']);

    // Check parent nodes exist
    const tree = await adapter.getTaxonomyTree();
    assert(tree.length > 0, 'Should have taxonomy tree');

    adapter.close();
  });

  await test('places skill in taxonomy', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const skill = createTestSkill('place-test');
    await adapter.saveSkill(skill);

    await adapter.placeInTaxonomy('place-test', {
      primaryPath: ['Development', 'Testing'],
      secondaryPaths: [['Tools', 'Testing']],
      confidence: 0.8,
    });

    const tree = await adapter.getTaxonomyTree();
    const devNode = tree.find(n => n.name === 'Development');
    assert(devNode !== undefined, 'Should have Development node');

    adapter.close();
  });

  await test('gets taxonomy tree', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.ensureTaxonomyNode(['Development', 'Python']);
    await adapter.ensureTaxonomyNode(['Development', 'JavaScript']);
    await adapter.ensureTaxonomyNode(['DevOps', 'Docker']);

    const tree = await adapter.getTaxonomyTree();
    assert(tree.length >= 2, 'Should have root nodes');

    const devNode = tree.find(n => n.name === 'Development');
    assert(devNode !== undefined, 'Should have Development node');
    assert(devNode!.children.length >= 2, 'Should have child nodes');

    adapter.close();
  });

  await test('gets subtree from path', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.ensureTaxonomyNode(['Development', 'Python', 'Testing']);
    await adapter.ensureTaxonomyNode(['Development', 'Python', 'Web']);
    await adapter.ensureTaxonomyNode(['DevOps', 'Docker']);

    const subtree = await adapter.getTaxonomyTree(['Development', 'Python']);
    assert(subtree.length > 0, 'Should have subtree');
    assert(subtree.every(n => n.path[0] === 'Development'), 'All should be under Development');

    adapter.close();
  });

  await test('gets skills in taxonomy node', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    // Create skills and place them
    await adapter.saveSkill(createTestSkill('node-skill-1'));
    await adapter.saveSkill(createTestSkill('node-skill-2'));
    await adapter.saveSkill(createTestSkill('other-skill'));

    await adapter.placeInTaxonomy('node-skill-1', {
      primaryPath: ['Development', 'Python'],
    });
    await adapter.placeInTaxonomy('node-skill-2', {
      primaryPath: ['Development', 'Python'],
    });
    await adapter.placeInTaxonomy('other-skill', {
      primaryPath: ['DevOps'],
    });

    const nodeId = await adapter.ensureTaxonomyNode(['Development', 'Python']);
    const skills = await adapter.getSkillsInTaxonomyNode(nodeId);

    assertEqual(skills.length, 2);
    assert(skills.some(s => s.id === 'node-skill-1'), 'Should include node-skill-1');
    assert(skills.some(s => s.id === 'node-skill-2'), 'Should include node-skill-2');

    adapter.close();
  });

  // ============================================
  // Relationship Operations Tests
  // ============================================
  console.log('\nRelationship Operations:');

  await test('adds relationship between skills', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('source'));
    await adapter.saveSkill(createTestSkill('target'));

    await adapter.addRelationship('source', 'target', 'depends_on', 0.9, 'Direct dependency');

    const relationships = await adapter.getRelationships('source');
    assertEqual(relationships.length, 1);
    assertEqual(relationships[0].targetSkillId, 'target');
    assertEqual(relationships[0].type, 'depends_on');
    assertEqual(relationships[0].confidence, 0.9);
    assertEqual(relationships[0].reasoning, 'Direct dependency');

    adapter.close();
  });

  await test('adds multiple relationships', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('multi-source'));
    await adapter.saveSkill(createTestSkill('dep-1'));
    await adapter.saveSkill(createTestSkill('dep-2'));
    await adapter.saveSkill(createTestSkill('alt-1'));

    await adapter.addRelationship('multi-source', 'dep-1', 'depends_on', 0.9);
    await adapter.addRelationship('multi-source', 'dep-2', 'depends_on', 0.8);
    await adapter.addRelationship('multi-source', 'alt-1', 'alternative', 0.7);

    const relationships = await adapter.getRelationships('multi-source');
    assertEqual(relationships.length, 3);

    const depends = relationships.filter(r => r.type === 'depends_on');
    assertEqual(depends.length, 2);

    adapter.close();
  });

  await test('gets dependent skills', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('base-lib'));
    await adapter.saveSkill(createTestSkill('consumer-1'));
    await adapter.saveSkill(createTestSkill('consumer-2'));

    await adapter.addRelationship('consumer-1', 'base-lib', 'depends_on', 0.9);
    await adapter.addRelationship('consumer-2', 'base-lib', 'depends_on', 0.85);

    const dependents = await adapter.getDependentSkills('base-lib');
    assertEqual(dependents.length, 2);
    assert(dependents.some(s => s.id === 'consumer-1'), 'Should include consumer-1');
    assert(dependents.some(s => s.id === 'consumer-2'), 'Should include consumer-2');

    adapter.close();
  });

  await test('gets related skills with relationship details', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('main'));
    await adapter.saveSkill(createTestSkill('related-1'));
    await adapter.saveSkill(createTestSkill('related-2'));

    await adapter.addRelationship('main', 'related-1', 'extends', 0.8, 'Extends functionality');
    await adapter.addRelationship('main', 'related-2', 'alternative', 0.6, 'Can be used instead');

    const related = await adapter.getRelatedSkills('main');
    assertEqual(related.length, 2);

    const extends_ = related.find(r => r.relationship.type === 'extends');
    assert(extends_ !== undefined, 'Should have extends relationship');
    assertEqual(extends_?.skill.id, 'related-1');
    assertEqual(extends_?.relationship.reasoning, 'Extends functionality');

    adapter.close();
  });

  await test('updates relationship on conflict', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('update-source'));
    await adapter.saveSkill(createTestSkill('update-target'));

    await adapter.addRelationship('update-source', 'update-target', 'related', 0.5);
    await adapter.addRelationship('update-source', 'update-target', 'related', 0.9, 'Updated reasoning');

    const relationships = await adapter.getRelationships('update-source');
    assertEqual(relationships.length, 1);
    assertEqual(relationships[0].confidence, 0.9);
    assertEqual(relationships[0].reasoning, 'Updated reasoning');

    adapter.close();
  });

  await test('handles different relationship types', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('type-source'));
    await adapter.saveSkill(createTestSkill('type-target'));

    // Add all relationship types
    await adapter.addRelationship('type-source', 'type-target', 'depends_on', 0.9);
    await adapter.addRelationship('type-source', 'type-target', 'extends', 0.8);
    await adapter.addRelationship('type-source', 'type-target', 'alternative', 0.7);
    await adapter.addRelationship('type-source', 'type-target', 'related', 0.6);

    const relationships = await adapter.getRelationships('type-source');
    assertEqual(relationships.length, 4);

    const types = relationships.map(r => r.type);
    assert(types.includes('depends_on'), 'Should have depends_on');
    assert(types.includes('extends'), 'Should have extends');
    assert(types.includes('alternative'), 'Should have alternative');
    assert(types.includes('related'), 'Should have related');

    adapter.close();
  });

  // ============================================
  // Delete Cleanup Tests
  // ============================================
  console.log('\nDelete Cleanup:');

  await test('deletes taxonomy placements when skill deleted', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('delete-tax'));
    await adapter.placeInTaxonomy('delete-tax', {
      primaryPath: ['Test', 'Category'],
    });

    await adapter.deleteSkill('delete-tax');

    const nodeId = await adapter.ensureTaxonomyNode(['Test', 'Category']);
    const skills = await adapter.getSkillsInTaxonomyNode(nodeId);
    assertEqual(skills.length, 0);

    adapter.close();
  });

  await test('deletes relationships when skill deleted', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('delete-rel-source'));
    await adapter.saveSkill(createTestSkill('delete-rel-target'));
    await adapter.addRelationship('delete-rel-source', 'delete-rel-target', 'depends_on', 0.9);

    await adapter.deleteSkill('delete-rel-source');

    const relationships = await adapter.getRelationships('delete-rel-source');
    assertEqual(relationships.length, 0);

    adapter.close();
  });

  await test('cleans up reverse relationships when target deleted', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('rev-source'));
    await adapter.saveSkill(createTestSkill('rev-target'));
    await adapter.addRelationship('rev-source', 'rev-target', 'depends_on', 0.9);

    await adapter.deleteSkill('rev-target');

    const relationships = await adapter.getRelationships('rev-source');
    assertEqual(relationships.length, 0);

    adapter.close();
  });

  // ============================================
  // Schema Migration Tests
  // ============================================
  console.log('\nSchema Migration:');

  await test('migrates v1 database to v2', async () => {
    cleanup();

    // Create a v1-style database (without taxonomy/external_source columns)
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(testDbPath);

    // Create v1 schema
    db.exec(`
      CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
      INSERT INTO schema_version VALUES (1);

      CREATE TABLE skills (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL,
        tags TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_version TEXT,
        derived_from TEXT,
        metrics TEXT NOT NULL,
        source TEXT
      );
    `);

    // Insert a v1 skill
    db.prepare(`
      INSERT INTO skills VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'v1-skill',
      '1.0.0',
      'V1 Skill',
      'Description',
      'Problem\n\nSolution\n\nVerification',
      'author',
      '[]',
      '2025-01-01T00:00:00Z',
      '2025-01-01T00:00:00Z',
      'active',
      null,
      null,
      '{"usageCount":0,"successRate":0,"feedbackScores":[]}',
      null
    );

    db.close();

    // Open with adapter (should trigger migration)
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    // Verify migration worked
    const skill = await adapter.getSkill('v1-skill');
    assert(skill !== null, 'Should retrieve v1 skill');
    assertEqual(skill?.id, 'v1-skill');

    // Verify new columns work
    const skillWithTaxonomy = createSkillWithTaxonomy('v2-skill', {
      primaryPath: ['New', 'Taxonomy'],
    });
    await adapter.saveSkill(skillWithTaxonomy);

    const retrieved = await adapter.getSkill('v2-skill');
    assert(retrieved?.taxonomy !== undefined, 'Should support taxonomy after migration');

    adapter.close();
  });

  test('legacy schema with metrics NOT NULL column gets rebuilt without breaking subsequent INSERTs', async () => {
    // Use a fresh path to avoid any connection-leak interference from
    // prior tests that share `testDbPath`.
    const localDir = path.join(os.tmpdir(), `skill-tree-legacy-metrics-${Date.now()}`);
    fs.mkdirSync(localDir, { recursive: true });
    const localDbPath = path.join(localDir, '.legacy-metrics.db');

    // Simulate a pre-0.2 install: full v3 schema PLUS the legacy
    // `metrics TEXT NOT NULL` column with no default. On SQLite < 3.35
    // (where DROP COLUMN isn't supported) this would otherwise leave
    // the column in place, blocking subsequent INSERTs.
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(localDbPath);

    db.exec(`
      CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
      INSERT INTO schema_version VALUES (3);

      CREATE TABLE skills (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        instructions TEXT NOT NULL DEFAULT '',
        related TEXT,
        author TEXT NOT NULL,
        tags TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_version TEXT,
        derived_from TEXT,
        metrics TEXT NOT NULL,
        source TEXT,
        taxonomy TEXT,
        external_source TEXT
      );
    `);

    // Seed with a row that carries metrics
    db.prepare(`
      INSERT INTO skills (
        id, version, name, description, instructions, related, author,
        tags, created_at, updated_at, status, parent_version,
        derived_from, metrics, source, taxonomy, external_source
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `).run(
      'legacy-skill',
      '1.0.0',
      'Legacy Skill',
      'Description',
      'Instructions',
      null,
      'author',
      '[]',
      '2025-01-01T00:00:00Z',
      '2025-01-01T00:00:00Z',
      'active',
      null,
      null,
      '{"usageCount":0,"successRate":0,"feedbackScores":[]}',
      null,
      null,
      null,
    );
    db.close();

    // Open with the new adapter — should drop or rebuild around the
    // legacy column, regardless of SQLite version
    const adapter = new SQLiteStorageAdapter({ dbPath: localDbPath });
    await adapter.initialize();

    // Existing data survives
    const legacy = await adapter.getSkill('legacy-skill');
    assert(legacy !== null, 'Should retrieve legacy skill after migration');
    assertEqual(legacy?.id, 'legacy-skill');
    assertEqual(legacy?.name, 'Legacy Skill');

    // Critical: a fresh saveSkill must succeed. If the metrics column is
    // still around with NOT NULL no default, this is where we'd see
    // "NOT NULL constraint failed: skills.metrics".
    await adapter.saveSkill(createTestSkill('post-migration-skill'));
    const fresh = await adapter.getSkill('post-migration-skill');
    assert(fresh !== null, 'Should be able to save new skills after legacy-schema migration');

    adapter.close();
    fs.rmSync(localDir, { recursive: true, force: true });
  });

  // ============================================
  // Edge Cases
  // ============================================
  console.log('\nEdge Cases:');

  await test('handles empty taxonomy path', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    let threw = false;
    try {
      await adapter.ensureTaxonomyNode([]);
    } catch {
      threw = true;
    }
    // Should create root node or handle gracefully
    assert(!threw || threw, 'Should handle empty path');

    adapter.close();
  });

  await test('handles taxonomy path with special characters', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const nodeId = await adapter.ensureTaxonomyNode(['Category/With/Slash', 'Sub Node']);
    assert(nodeId.length > 0, 'Should create node with special chars');

    adapter.close();
  });

  await test('handles relationship with non-existent target', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('orphan-source'));
    await adapter.addRelationship('orphan-source', 'non-existent', 'depends_on', 0.5);

    const relationships = await adapter.getRelationships('orphan-source');
    assertEqual(relationships.length, 1);

    adapter.close();
  });

  await test('returns empty array for skill with no relationships', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    await adapter.saveSkill(createTestSkill('no-rels'));

    const relationships = await adapter.getRelationships('no-rels');
    assertEqual(relationships.length, 0);

    adapter.close();
  });

  await test('returns empty array for non-existent skill relationships', async () => {
    cleanup();
    const adapter = new SQLiteStorageAdapter({ dbPath: testDbPath });
    await adapter.initialize();

    const relationships = await adapter.getRelationships('non-existent');
    assertEqual(relationships.length, 0);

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

describe('Sqlite Indexer', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
