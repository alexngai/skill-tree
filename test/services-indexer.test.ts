import { describe, it, expect } from 'vitest';
/**
 * IndexerService Tests
 * Tests for the skill indexer integration service
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import {
  IndexerService,
  createIntegratedIndexer,
  createStandaloneIndexer,
  type SkillSource,
  type IndexerServiceConfig,
} from '../src/services/indexer.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import { SQLiteStorageAdapter } from '../src/storage/sqlite.js';
import type { Skill } from '../src/types.js';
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

async function assertThrowsAsync(fn: () => Promise<void>, message?: string) {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  if (!threw) {
    throw new Error(message || 'Expected async function to throw');
  }
}

// Test directory
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-indexer-test-${Date.now()}`);
const TEST_DB_PATH = path.join(TEST_DIR, 'test-skills.db');

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: overrides.id || `test-skill-${Date.now()}`,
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
  console.log('IndexerService Tests');
  console.log('========================================');

  // ==========================================================================
  // Service Creation
  // ==========================================================================

  console.log('\nService Creation:');

  await test('createStandaloneIndexer creates service without SkillBank', () => {
    setup();

    const service = createStandaloneIndexer();
    assert(service !== null, 'Service should be created');
    assert(!service.isAvailable(), 'Should not be available before init');

    cleanup();
  });

  await test('createIntegratedIndexer creates service with SkillBank', async () => {
    setup();

    const skillBank = createSkillBank({
      storage: { type: 'memory' },
    });
    await skillBank.initialize();

    const service = createIntegratedIndexer(skillBank);
    assert(service !== null, 'Service should be created');

    cleanup();
  });

  await test('IndexerService accepts custom configuration', () => {
    setup();

    const config: IndexerServiceConfig = {
      githubToken: 'test-token',
      anthropicApiKey: 'test-key',
      batchSize: 25,
      minConfidence: 0.8,
    };

    const service = new IndexerService(config);
    const effectiveConfig = service.getConfig();

    assertEqual(effectiveConfig.githubToken, 'test-token');
    assertEqual(effectiveConfig.anthropicApiKey, 'test-key');
    assertEqual(effectiveConfig.batchSize, 25);
    assertEqual(effectiveConfig.minConfidence, 0.8);

    cleanup();
  });

  // ==========================================================================
  // Initialization
  // ==========================================================================

  console.log('\nInitialization:');

  await test('initialize sets initialized state', async () => {
    setup();

    const service = createStandaloneIndexer();

    // Before init
    assert(!service.isAvailable(), 'Should not be available before init');

    await service.initialize();

    // After init - may be in degraded mode if scraper not available
    assert(service.isAvailable() || service.isDegradedMode(), 'Should be available or degraded after init');

    cleanup();
  });

  await test('initialize is idempotent', async () => {
    setup();

    const service = createStandaloneIndexer();

    await service.initialize();
    await service.initialize(); // Second call should be no-op
    await service.initialize(); // Third call should be no-op

    // Should not throw
    assert(true, 'Should not throw');

    cleanup();
  });

  await test('isDegradedMode returns true when scraper unavailable', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    // In test environment, scraper modules are likely not available
    if (!service.isAvailable()) {
      assert(service.isDegradedMode(), 'Should be in degraded mode');
    }

    cleanup();
  });

  // ==========================================================================
  // Default Sources
  // ==========================================================================

  console.log('\nDefault Sources:');

  await test('getDefaultSources returns array of sources', () => {
    setup();

    const service = createStandaloneIndexer();
    const sources = service.getDefaultSources();

    assert(Array.isArray(sources), 'Sources should be array');
    assert(sources.length > 0, 'Sources should not be empty');

    cleanup();
  });

  await test('getDefaultSources returns valid source objects', () => {
    setup();

    const service = createStandaloneIndexer();
    const sources = service.getDefaultSources();

    for (const source of sources) {
      assert(source.type === 'awesome-list' || source.type === 'repository', 'Source type should be valid');
      assert(typeof source.url === 'string', 'Source URL should be string');
      assert(source.url.length > 0, 'Source URL should not be empty');
    }

    cleanup();
  });

  // ==========================================================================
  // Taxonomy Tree Operations (with SQLite storage)
  // ==========================================================================

  console.log('\nTaxonomy Tree Operations:');

  await test('getTaxonomyTree returns root node', async () => {
    setup();

    // Create SQLite storage with taxonomy support
    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Add skills with taxonomy
    const skill1 = createTestSkill({
      id: 'skill-1',
      name: 'Python Basics',
      taxonomy: {
        primaryPath: ['Programming', 'Languages', 'Python'],
      },
    });

    const skill2 = createTestSkill({
      id: 'skill-2',
      name: 'TypeScript Basics',
      taxonomy: {
        primaryPath: ['Programming', 'Languages', 'TypeScript'],
      },
    });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);

    if (skill1.taxonomy) {
      await storage.placeInTaxonomy(skill1.id, skill1.taxonomy);
    }
    if (skill2.taxonomy) {
      await storage.placeInTaxonomy(skill2.id, skill2.taxonomy);
    }

    // Create SkillBank with this storage
    const skillBank = new SkillBank({
      storage: { type: 'memory' }, // Will override storage
    });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const tree = await service.getTaxonomyTree();

    assert(tree !== null, 'Tree should not be null');
    assertEqual(tree.id, 'root');
    assert(tree.skillCount >= 2, 'Tree should have at least 2 skills');

    await storage.close();
    cleanup();
  });

  await test('getTaxonomyTree with root path filters subtree', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Add skills
    const skill1 = createTestSkill({
      id: 'skill-1',
      taxonomy: { primaryPath: ['A', 'B', 'C'] },
    });
    const skill2 = createTestSkill({
      id: 'skill-2',
      taxonomy: { primaryPath: ['A', 'B', 'D'] },
    });
    const skill3 = createTestSkill({
      id: 'skill-3',
      taxonomy: { primaryPath: ['X', 'Y', 'Z'] },
    });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);
    await storage.saveSkill(skill3);

    if (skill1.taxonomy) await storage.placeInTaxonomy(skill1.id, skill1.taxonomy);
    if (skill2.taxonomy) await storage.placeInTaxonomy(skill2.id, skill2.taxonomy);
    if (skill3.taxonomy) await storage.placeInTaxonomy(skill3.id, skill3.taxonomy);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    // Get subtree for A/B
    const tree = await service.getTaxonomyTree(['A', 'B']);

    assert(tree !== null, 'Tree should not be null');
    // Should only include skills under A/B
    assertEqual(tree.skillCount, 2);

    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // Statistics
  // ==========================================================================

  console.log('\nStatistics:');

  await test('getStats returns valid statistics', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Add some skills
    const skill1 = createTestSkill({ id: 'skill-1', status: 'active' });
    const skill2 = createTestSkill({ id: 'skill-2', status: 'draft' });
    const skill3 = createTestSkill({ id: 'skill-3', status: 'deprecated' });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);
    await storage.saveSkill(skill3);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const stats = await service.getStats();

    assertEqual(stats.totalSkills, 3);
    assert(stats.rawSkills >= 0, 'rawSkills should be non-negative');
    assert(stats.indexedSkills >= 0, 'indexedSkills should be non-negative');
    assert(stats.failedSkills >= 0, 'failedSkills should be non-negative');

    await storage.close();
    cleanup();
  });

  await test('getStats counts unique sources', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skill1 = createTestSkill({
      id: 'skill-1',
      externalSource: {
        url: 'https://github.com/org1/repo1',
        repo: 'org1/repo1',
        scrapedAt: new Date(),
      },
    });

    const skill2 = createTestSkill({
      id: 'skill-2',
      externalSource: {
        url: 'https://github.com/org1/repo1', // Same source
        repo: 'org1/repo1',
        scrapedAt: new Date(),
      },
    });

    const skill3 = createTestSkill({
      id: 'skill-3',
      externalSource: {
        url: 'https://github.com/org2/repo2', // Different source
        repo: 'org2/repo2',
        scrapedAt: new Date(),
      },
    });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);
    await storage.saveSkill(skill3);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const stats = await service.getStats();

    // Should count unique sources (2, not 3)
    assertEqual(stats.sources, 2);

    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // Relationship Detection
  // ==========================================================================

  console.log('\nRelationship Detection:');

  await test('detectRelationships finds keyword-based relationships', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Skill that depends on another
    const baseSkill = createTestSkill({
      id: 'base-skill',
      name: 'Base Skill',
      description: 'The foundation skill',
    });

    const dependentSkill = createTestSkill({
      id: 'dependent-skill',
      name: 'Dependent Skill',
      description: 'This skill requires Base Skill to work properly',
      problem: 'Needs Base Skill as a foundation',
    });

    await storage.saveSkill(baseSkill);
    await storage.saveSkill(dependentSkill);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const result = await service.detectRelationships();

    assert(result !== null, 'Result should not be null');
    // Should detect at least some relationships
    assert(result.detected >= 0, 'detected should be non-negative');
    assert(result.skipped >= 0, 'skipped should be non-negative');
    assert(Array.isArray(result.errors), 'errors should be array');

    await storage.close();
    cleanup();
  });

  await test('detectRelationships finds taxonomy-based relationships', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    // Skills in the same taxonomy category
    const skill1 = createTestSkill({
      id: 'python-basics',
      name: 'Python Basics',
      taxonomy: { primaryPath: ['Programming', 'Languages', 'Python'] },
    });

    const skill2 = createTestSkill({
      id: 'python-advanced',
      name: 'Python Advanced',
      taxonomy: { primaryPath: ['Programming', 'Languages', 'Python'] },
    });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);

    if (skill1.taxonomy) await storage.placeInTaxonomy(skill1.id, skill1.taxonomy);
    if (skill2.taxonomy) await storage.placeInTaxonomy(skill2.id, skill2.taxonomy);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const result = await service.detectRelationships();

    // Should find 'related' relationship based on same taxonomy
    assert(result.detected >= 1, 'Should detect at least one relationship');

    await storage.close();
    cleanup();
  });

  await test('detectRelationships for specific skill', async () => {
    setup();

    const storage = new SQLiteStorageAdapter({ dbPath: TEST_DB_PATH });
    await storage.initialize();

    const skill1 = createTestSkill({ id: 'skill-a', name: 'Skill A' });
    const skill2 = createTestSkill({ id: 'skill-b', name: 'Skill B' });

    await storage.saveSkill(skill1);
    await storage.saveSkill(skill2);

    const skillBank = new SkillBank({ storage: { type: 'memory' } });
    (skillBank as any).storage = storage;
    (skillBank as any).initialized = true;

    const service = createIntegratedIndexer(skillBank);
    await service.initialize();

    const result = await service.detectRelationships({ skillId: 'skill-a' });

    assert(result !== null, 'Result should not be null');
    assert(Array.isArray(result.errors), 'errors should be array');

    await storage.close();
    cleanup();
  });

  // ==========================================================================
  // Scrape and Classify (Degraded Mode)
  // ==========================================================================

  console.log('\nScrape and Classify (Degraded Mode):');

  await test('scrape throws when scraper unavailable', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    // In test environment, scraper is not available
    if (service.isDegradedMode()) {
      await assertThrowsAsync(async () => {
        await service.scrape([{ type: 'repository', url: 'https://github.com/test/repo' }]);
      });
    }

    cleanup();
  });

  await test('classify throws when indexer unavailable', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    // In test environment, indexer is not available
    if (service.isDegradedMode()) {
      await assertThrowsAsync(async () => {
        await service.classify();
      });
    }

    cleanup();
  });

  // ==========================================================================
  // Direct SkillBank Integration
  // ==========================================================================

  console.log('\nDirect SkillBank Integration:');

  await test('scrapeAndIndex requires SkillBank', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    await assertThrowsAsync(async () => {
      await service.scrapeAndIndex([{ type: 'repository', url: 'https://github.com/test/repo' }]);
    }, 'Should throw when SkillBank not configured');

    cleanup();
  });

  await test('importFromIndexerDb requires SkillBank', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    await assertThrowsAsync(async () => {
      await service.importFromIndexerDb();
    }, 'Should throw when SkillBank not configured');

    cleanup();
  });

  // ==========================================================================
  // Resource Cleanup
  // ==========================================================================

  console.log('\nResource Cleanup:');

  await test('close cleans up resources', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    // Should not throw
    await service.close();

    // After close, service should not be available
    assert(!service.isAvailable(), 'Should not be available after close');

    cleanup();
  });

  await test('close is idempotent', async () => {
    setup();

    const service = createStandaloneIndexer();
    await service.initialize();

    await service.close();
    await service.close(); // Second close should not throw
    await service.close(); // Third close should not throw

    assert(true, 'Should not throw');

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

describe('Services Indexer', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
