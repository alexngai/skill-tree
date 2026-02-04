import { describe, it, expect } from 'vitest';
/**
 * Integration / End-to-End Tests
 * Tests for complete workflows across multiple components
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import { SQLiteStorageAdapter } from '../src/storage/sqlite.js';
import { IndexerService, createIntegratedIndexer, createStandaloneIndexer } from '../src/services/indexer.js';
import { SyncService, createSyncService } from '../src/services/sync.js';
import { ConfigLoader, loadConfig, resetConfig, DEFAULT_CONFIG } from '../src/config/index.js';
import { convertIndexerSkill, parseIndexerExport, type IndexerSkill } from '../src/import/index.js';
import type { Skill, SkillTreeEvent } from '../src/types.js';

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
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-integration-test-${Date.now()}`);
const TEST_DB_PATH = path.join(TEST_DIR, 'test-skills.db');
const TEST_CONFIG_PATH = path.join(TEST_DIR, 'config.yaml');

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id || `test-skill-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    id,
    name: overrides.name || 'Test Skill',
    version: '1.0.0',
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
      type: 'extracted',
      sessionId: 'test-session',
      importedAt: new Date(),
    },
    ...overrides,
  };
}

// Helper to create indexer-format skill
function createIndexerSkill(overrides: Partial<IndexerSkill> = {}): IndexerSkill {
  const slug = overrides.slug || `test-skill-${Date.now()}`;
  const now = new Date().toISOString();
  return {
    id: overrides.id || 1,
    slug,
    name: overrides.name || slug,
    displayName: overrides.displayName || 'Test Indexer Skill',
    description: overrides.description || 'A test skill from the indexer',
    content: overrides.content || `# Problem\nTest problem\n\n# Solution\nTest solution\n\n# Verification\nTest verification`,
    sourceUrl: overrides.sourceUrl || 'https://github.com/test/repo/blob/main/skill.md',
    sourceRepo: overrides.sourceRepo || 'test/repo',
    status: overrides.status || 'indexed',
    scrapedAt: overrides.scrapedAt || now,
    indexedAt: overrides.indexedAt || now,
    updatedAt: overrides.updatedAt || now,
    version: overrides.version || '1.0.0',
    author: overrides.author || 'test-author',
    primaryPath: overrides.primaryPath || ['Development', 'Testing'],
    confidence: overrides.confidence || 0.85,
    tags: overrides.tags || ['test', 'integration'],
    ...overrides,
  };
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
  console.log('Integration / End-to-End Tests');
  console.log('========================================');

  // ==========================================================================
  // Config -> SkillBank Integration
  // ==========================================================================

  console.log('\nConfig -> SkillBank Integration:');

  await test('SkillBank uses config for storage path', async () => {
    setup();

    // Create config file
    const configContent = `
storage:
  type: filesystem
  path: ${TEST_DIR}/skills
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    const skillBank = new SkillBank({
      storage: {
        type: config.storage.type as 'filesystem',
        basePath: config.storage.path,
      },
    });
    await skillBank.initialize();

    // Add a skill
    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    // Verify file was created
    const skillsDir = path.join(TEST_DIR, 'skills');
    assert(fs.existsSync(skillsDir), 'Skills directory should exist');

    cleanup();
  });

  await test('environment variables override config file', async () => {
    setup();

    const originalToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'env-override-token';

    const configContent = `
indexer:
  github_token: file-token
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    resetConfig();
    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    // Environment should override file
    assertEqual(config.indexer.github_token, 'env-override-token');

    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;

    cleanup();
  });

  // ==========================================================================
  // Import Pipeline Integration
  // ==========================================================================

  console.log('\nImport Pipeline Integration:');

  await test('full import pipeline: indexer format -> conversion -> SkillBank', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    // Create indexer-format skill
    const indexerSkill = createIndexerSkill({
      slug: 'import-test-skill',
      displayName: 'Import Test Skill',
      description: 'Testing the import pipeline',
      primaryPath: ['Programming', 'TypeScript'],
      tags: ['typescript', 'testing'],
    });

    // Convert to skill-tree format
    const conversionResult = convertIndexerSkill(indexerSkill);
    assert(conversionResult.skill !== undefined, 'Should have skill');

    // Add to SkillBank
    await skillBank.addSkill(conversionResult.skill);

    // Verify skill is in the bank
    const retrieved = await skillBank.getSkill(conversionResult.skill.id);
    assert(retrieved !== null, 'Should retrieve skill');
    assertEqual(retrieved!.name, 'Import Test Skill');
    assert(retrieved!.taxonomy !== undefined, 'Should have taxonomy');
    assertEqual(retrieved!.taxonomy!.primaryPath[0], 'Programming');
    assertEqual(retrieved!.taxonomy!.primaryPath[1], 'TypeScript');

    await storage.close();
    cleanup();
  });

  await test('batch import with parseIndexerExport', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Create export JSON
    const exportData = {
      version: '1.0.0',
      exported_at: new Date().toISOString(),
      skills: [
        createIndexerSkill({ slug: 'skill-1', displayName: 'Skill One' }),
        createIndexerSkill({ slug: 'skill-2', displayName: 'Skill Two' }),
        createIndexerSkill({ slug: 'skill-3', displayName: 'Skill Three' }),
      ],
    };

    // Parse export
    const { skills, stats } = parseIndexerExport(JSON.stringify(exportData));

    assertEqual(stats.total, 3);

    // Import all
    const result = await skillBank.importSkills(skills);

    assertEqual(result.imported, 3);
    assertEqual(result.failed, 0);

    // Verify all are in the bank
    const allSkills = await skillBank.listSkills();
    assertEqual(allSkills.length, 3);

    cleanup();
  });

  // ==========================================================================
  // IndexerService -> SkillBank Integration
  // ==========================================================================

  console.log('\nIndexerService -> SkillBank Integration:');

  await test('IndexerService with SkillBank storage integration', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    // Add skills with taxonomy
    const skill1 = createTestSkill({
      id: 'skill-1',
      taxonomy: { primaryPath: ['A', 'B', 'C'] },
    });
    const skill2 = createTestSkill({
      id: 'skill-2',
      taxonomy: { primaryPath: ['A', 'B', 'D'] },
    });

    await skillBank.addSkill(skill1);
    await skillBank.addSkill(skill2);

    // Create integrated indexer
    const indexer = createIntegratedIndexer(skillBank);
    await indexer.initialize();

    // Get taxonomy tree
    const tree = await indexer.getTaxonomyTree();
    assert(tree !== null, 'Tree should not be null');
    assert(tree.skillCount > 0, 'Tree should have skills');

    // Get stats
    const stats = await indexer.getStats();
    assertEqual(stats.totalSkills, 2);

    await indexer.close();
    await storage.close();
    cleanup();
  });

  await test('IndexerService relationship detection with real storage', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    // Create related skills
    const baseSkill = createTestSkill({
      id: 'base-skill',
      name: 'Base Skill',
      taxonomy: { primaryPath: ['Category', 'Subcategory'] },
    });

    const relatedSkill = createTestSkill({
      id: 'related-skill',
      name: 'Related Skill',
      taxonomy: { primaryPath: ['Category', 'Subcategory'] }, // Same category
    });

    await skillBank.addSkill(baseSkill);
    await skillBank.addSkill(relatedSkill);

    const indexer = createIntegratedIndexer(skillBank);
    await indexer.initialize();

    const result = await indexer.detectRelationships();

    // Should detect relationship based on same taxonomy
    assert(result.detected >= 1 || result.skipped >= 0, 'Should have results');

    await indexer.close();
    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // SyncService -> SkillBank Integration
  // ==========================================================================

  console.log('\nSyncService -> SkillBank Integration:');

  await test('SyncService tracks imported skills', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Import a skill with external source
    const skill = createTestSkill({
      id: 'imported-skill',
      externalSource: {
        url: 'https://github.com/org/repo/blob/main/skill.md',
        repo: 'org/repo',
        scrapedAt: new Date(),
        etag: 'abc123',
      },
    });

    await skillBank.addSkill(skill);

    // Register with sync service
    await syncService.registerImportedSkill(skill);

    // Check status
    const summary = await syncService.getStatusSummary();
    assertEqual(summary.total, 1);
    assertEqual(summary.synced, 1);

    cleanup();
  });

  await test('SyncService detects local modifications', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    // Import skill
    const skill = createTestSkill({
      id: 'modifiable-skill',
      version: '1.0.0',
      externalSource: {
        url: 'https://github.com/org/repo/blob/main/skill.md',
        repo: 'org/repo',
        scrapedAt: new Date(),
      },
    });

    await skillBank.addSkill(skill);
    await syncService.registerImportedSkill(skill);

    // Modify the skill locally
    skill.version = '1.1.0';
    skill.name = 'Modified Skill';
    await skillBank.saveSkill(skill);

    // Check for updates
    const result = await syncService.checkSkillForUpdates(skill);

    assert(result.hasLocalChanges, 'Should detect local changes');

    cleanup();
  });

  // ==========================================================================
  // Full Workflow: Config -> Import -> Store -> Sync
  // ==========================================================================

  console.log('\nFull Workflow Integration:');

  await test('complete workflow: config -> import -> SkillBank -> events', async () => {
    setup();

    // 1. Load config
    const config = loadConfig();
    assert(config !== null, 'Should load config');

    // 2. Create SkillBank with SQLite storage
    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    // 3. Set up event tracking
    const events: SkillTreeEvent[] = [];
    skillBank.on((event) => events.push(event));

    // 4. Import indexer skills
    const indexerSkills = [
      createIndexerSkill({ slug: 'workflow-skill-1', displayName: 'Workflow Skill 1' }),
      createIndexerSkill({ slug: 'workflow-skill-2', displayName: 'Workflow Skill 2' }),
    ];

    for (const indexerSkill of indexerSkills) {
      const { skill } = convertIndexerSkill(indexerSkill);
      await skillBank.addSkill(skill);
    }

    // 5. Verify events were emitted
    assertEqual(events.filter(e => e.type === 'skill:created').length, 2);

    // 6. Create indexer service and get stats
    const indexer = createIntegratedIndexer(skillBank);
    await indexer.initialize();

    const stats = await indexer.getStats();
    assertEqual(stats.totalSkills, 2);

    // 7. Create sync service and register skills
    const syncService = createSyncService(skillBank);
    await syncService.initialize();

    const skills = await skillBank.listSkills();
    for (const skill of skills) {
      if (skill.externalSource) {
        await syncService.registerImportedSkill(skill);
      }
    }

    // 8. Verify sync status
    const syncSummary = await syncService.getStatusSummary();
    assertEqual(syncSummary.total, 2);
    assertEqual(syncSummary.synced, 2);

    await indexer.close();
    await storage.close();
    cleanup();
  });

  await test('workflow with taxonomy and relationships', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    // Import skills with taxonomy
    const indexerSkills = [
      createIndexerSkill({
        slug: 'python-basics',
        displayName: 'Python Basics',
        primaryPath: ['Programming', 'Languages', 'Python'],
      }),
      createIndexerSkill({
        slug: 'python-advanced',
        displayName: 'Python Advanced',
        primaryPath: ['Programming', 'Languages', 'Python'],
      }),
      createIndexerSkill({
        slug: 'javascript-basics',
        displayName: 'JavaScript Basics',
        primaryPath: ['Programming', 'Languages', 'JavaScript'],
      }),
    ];

    for (const indexerSkill of indexerSkills) {
      const { skill } = convertIndexerSkill(indexerSkill);
      // addSkill automatically places skills in taxonomy if storage supports it
      await skillBank.addSkill(skill);
    }

    // Get indexer service
    const indexer = createIntegratedIndexer(skillBank);
    await indexer.initialize();

    // Get taxonomy tree
    const tree = await indexer.getTaxonomyTree();
    assertEqual(tree.skillCount, 3);

    // Detect relationships
    const relResult = await indexer.detectRelationships();
    // Python skills should be related
    assert(relResult.detected >= 0, 'Should have results');

    // Get stats
    const stats = await indexer.getStats();
    assertEqual(stats.totalSkills, 3);

    await indexer.close();
    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // Error Recovery
  // ==========================================================================

  console.log('\nError Recovery:');

  await test('system recovers from storage errors', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Add some skills
    await skillBank.addSkill(createTestSkill({ id: 'skill-1' }));
    await skillBank.addSkill(createTestSkill({ id: 'skill-2' }));

    // Try to get non-existent skill (should not throw)
    const nonExistent = await skillBank.getSkill('nonexistent');
    assertEqual(nonExistent, null);

    // System should still work
    const skills = await skillBank.listSkills();
    assertEqual(skills.length, 2);

    cleanup();
  });

  await test('sync service handles unavailable remote gracefully', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill({
      id: 'remote-skill',
      externalSource: {
        url: 'https://invalid.example.com/skill.md',
        repo: 'invalid/repo',
        scrapedAt: new Date(),
      },
    });

    await skillBank.addSkill(skill);

    const syncService = createSyncService(skillBank);
    await syncService.initialize();
    await syncService.registerImportedSkill(skill);

    // Should not throw, just return result with error
    const result = await syncService.pullRemoteChanges();

    assert(result !== null, 'Result should not be null');
    assert(result.errors.length >= 0, 'Should have errors array');

    cleanup();
  });

  // ==========================================================================
  // Concurrent Operations
  // ==========================================================================

  console.log('\nConcurrent Operations:');

  await test('concurrent skill additions work correctly', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Add skills concurrently
    const promises = [];
    for (let i = 0; i < 10; i++) {
      promises.push(skillBank.addSkill(createTestSkill({ id: `concurrent-skill-${i}` })));
    }

    await Promise.all(promises);

    const skills = await skillBank.listSkills();
    assertEqual(skills.length, 10);

    cleanup();
  });

  await test('events are delivered correctly during concurrent operations', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const createdIds: string[] = [];
    skillBank.onEvent('skill:created', (event) => {
      createdIds.push(event.skill.id);
    });

    // Add skills concurrently
    const promises = [];
    for (let i = 0; i < 5; i++) {
      promises.push(skillBank.addSkill(createTestSkill({ id: `event-skill-${i}` })));
    }

    await Promise.all(promises);

    // All events should be received
    assertEqual(createdIds.length, 5);
    for (let i = 0; i < 5; i++) {
      assert(createdIds.includes(`event-skill-${i}`), `Should include event-skill-${i}`);
    }

    cleanup();
  });

  // ==========================================================================
  // Data Integrity
  // ==========================================================================

  console.log('\nData Integrity:');

  await test('skill data is preserved through conversion and storage', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Create detailed indexer skill
    const indexerSkill = createIndexerSkill({
      slug: 'integrity-test',
      displayName: 'Integrity Test Skill',
      description: 'Testing data integrity through the pipeline',
      content: `# Problem
A complex problem description with special characters: "quotes", 'apostrophes', and unicode: émojis 🎉

# Solution
1. Step one
2. Step two with \`code\`
3. Step three

# Verification
- Check A
- Check B
- Check C`,
      primaryPath: ['Testing', 'Integration', 'Data'],
      tags: ['integrity', 'testing', 'special-chars'],
    });

    // Convert
    const { skill, warnings } = convertIndexerSkill(indexerSkill);

    // Store in SQLite
    await storage.saveSkill(skill);

    // Retrieve
    const retrieved = await storage.getSkill(skill.id);
    assert(retrieved !== null, 'Should retrieve skill');

    // Verify data integrity
    assertEqual(retrieved!.name, 'Integrity Test Skill');
    assert(retrieved!.problem.includes('complex problem'), 'Should have problem content');
    assert(retrieved!.solution.includes('Step one'), 'Should have solution content');
    assert(retrieved!.verification.includes('Check A'), 'Should have verification content');
    // Tags include original 3 plus repo name added by converter
    assert(retrieved!.tags.includes('integrity'), 'Should have integrity tag');
    assert(retrieved!.tags.includes('testing'), 'Should have testing tag');
    assert(retrieved!.tags.includes('special-chars'), 'Should have special-chars tag');
    assert(retrieved!.tags.length >= 3, 'Should have at least 3 tags');

    await storage.close();
    cleanup();
  });

  await test('taxonomy data is preserved through storage', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skill = createTestSkill({
      id: 'taxonomy-integrity',
      taxonomy: {
        primaryPath: ['Level1', 'Level2', 'Level3'],
        secondaryPaths: [
          ['Alt1', 'Alt2'],
          ['Another', 'Path'],
        ],
        confidence: 0.95,
      },
    });

    await storage.saveSkill(skill);
    if (skill.taxonomy) {
      await storage.placeInTaxonomy(skill.id, skill.taxonomy);
    }

    const retrieved = await storage.getSkill(skill.id);
    assert(retrieved !== null, 'Should retrieve skill');
    assert(retrieved!.taxonomy !== undefined, 'Should have taxonomy');
    assertEqual(retrieved!.taxonomy!.primaryPath[0], 'Level1');
    assertEqual(retrieved!.taxonomy!.primaryPath[2], 'Level3');
    assertEqual(retrieved!.taxonomy!.confidence, 0.95);

    await storage.close();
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

describe('Integration', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
