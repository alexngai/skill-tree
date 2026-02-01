/**
 * Integration tests for the skills indexer
 *
 * These tests verify end-to-end workflows with mocked external services
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { unlink, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { SQLiteAdapter } from '../src/database/sqlite.js';
import { TaxonomyManager } from '../src/indexer/taxonomy.js';
import { SeedManager, PRESET_SEEDS } from '../src/seeds/index.js';
import type { RawSkill, ClassificationResult } from '../src/types/index.js';

const TEST_DB_PATH = './test-integration.db';
const TEST_CACHE_DIR = './test-cache';

describe('Integration: Taxonomy Workflow', () => {
  let db: SQLiteAdapter;
  let taxonomyManager: TaxonomyManager;

  beforeEach(async () => {
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }

    db = new SQLiteAdapter(TEST_DB_PATH);
    await db.connect();
    await db.migrate();
    taxonomyManager = new TaxonomyManager(db);
  });

  afterEach(async () => {
    await db.disconnect();
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }
  });

  it('should create taxonomy from classification results', async () => {
    // Simulate classification result
    const classification: ClassificationResult = {
      primaryPath: ['Development', 'Languages', 'Python'],
      secondaryPaths: [['Development', 'Testing']],
      confidence: 0.9,
      reasoning: 'This is a Python testing skill',
      suggestedTags: ['python', 'testing'],
    };

    // Create a test skill
    const skill: RawSkill = {
      id: 'test-skill-1',
      slug: 'python-test-helper',
      name: 'Python Test Helper',
      sourceRepo: 'test/repo',
      sourcePath: 'SKILL.md',
      sourceUrl: 'https://example.com',
      author: 'test',
      description: 'Helps with Python testing',
      content: 'Use pytest for testing',
      version: '1.0.0',
      status: 'raw',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    };

    await db.insertSkill(skill);

    // Apply classification
    await taxonomyManager.applyClassification(skill.id, classification);

    // Verify taxonomy nodes were created
    const devNode = await db.getTaxonomyNodeByPath(['Development']);
    expect(devNode).not.toBeNull();
    expect(devNode?.name).toBe('Development');

    const langNode = await db.getTaxonomyNodeByPath(['Development', 'Languages']);
    expect(langNode).not.toBeNull();
    expect(langNode?.parentId).toBe(devNode?.id);

    const pythonNode = await db.getTaxonomyNodeByPath(['Development', 'Languages', 'Python']);
    expect(pythonNode).not.toBeNull();

    // Verify placements
    const placements = await db.getSkillPlacements(skill.id);
    expect(placements.length).toBeGreaterThanOrEqual(1);

    // Should have primary placement
    const primaryPlacement = placements.find((p) => p.isPrimary);
    expect(primaryPlacement).toBeDefined();
    expect(primaryPlacement?.confidence).toBe(0.9);

    // Verify tree structure
    const tree = await db.getTaxonomyTree();
    expect(tree.children.length).toBeGreaterThan(0);
  });

  it('should handle multiple skills in same category', async () => {
    const skills: RawSkill[] = [
      {
        id: 'skill-1',
        slug: 'python-pytest',
        name: 'Pytest Helper',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Pytest testing',
        content: 'Content',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'skill-2',
        slug: 'python-unittest',
        name: 'Unittest Helper',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Unittest testing',
        content: 'Content',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      },
    ];

    for (const skill of skills) {
      await db.insertSkill(skill);
      await taxonomyManager.applyClassification(skill.id, {
        primaryPath: ['Development', 'Testing', 'Python'],
        confidence: 0.85,
        reasoning: 'Python testing skill',
        suggestedTags: ['python', 'testing'],
      });
    }

    // Verify both skills are in the same node
    const pythonTestNode = await db.getTaxonomyNodeByPath([
      'Development',
      'Testing',
      'Python',
    ]);
    expect(pythonTestNode).not.toBeNull();

    const skillsInNode = await db.getSkillsInNode(pythonTestNode!.id);
    expect(skillsInNode).toHaveLength(2);
  });
});

describe('Integration: Seeds to Sources', () => {
  it('should convert seed presets to scraper sources', () => {
    const manager = new SeedManager();
    const sources = manager.toSkillSources();

    expect(sources.length).toBeGreaterThan(0);

    for (const source of sources) {
      expect(source.type).toMatch(/^(awesome-list|repository|direct)$/);
      expect(source.url).toMatch(/^https:\/\//);
    }
  });

  it('should support preset switching', async () => {
    const manager = new SeedManager('./test-seeds-integration.json');

    // Start with default
    const defaultSources = manager.toSkillSources();

    // Switch to minimal
    await manager.setActivePreset('minimal');
    const minimalSources = manager.toSkillSources();

    expect(minimalSources.length).toBeLessThan(defaultSources.length);

    // Cleanup
    if (existsSync('./test-seeds-integration.json')) {
      await unlink('./test-seeds-integration.json');
    }
  });

  it('should allow custom repository addition', async () => {
    const manager = new SeedManager('./test-custom-seeds.json');

    const initialCount = manager.toSkillSources().length;

    await manager.addCustomSeed({
      name: 'My Custom Skills',
      url: 'https://github.com/myorg/my-skills',
      type: 'repository',
      description: 'Custom skills repository',
      enabled: true,
    });

    const newCount = manager.toSkillSources().length;
    expect(newCount).toBe(initialCount + 1);

    // Cleanup
    if (existsSync('./test-custom-seeds.json')) {
      await unlink('./test-custom-seeds.json');
    }
  });
});

describe('Integration: Full Indexing Pipeline', () => {
  let db: SQLiteAdapter;

  beforeEach(async () => {
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }

    db = new SQLiteAdapter(TEST_DB_PATH);
    await db.connect();
    await db.migrate();
  });

  afterEach(async () => {
    await db.disconnect();
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }
  });

  it('should track skill lifecycle from raw to indexed', async () => {
    // 1. Insert raw skill (simulating scrape)
    const skill: RawSkill = {
      id: 'lifecycle-skill',
      slug: 'lifecycle-test',
      name: 'Lifecycle Test Skill',
      sourceRepo: 'test/repo',
      sourcePath: 'SKILL.md',
      sourceUrl: 'https://example.com',
      author: 'test',
      description: 'Testing the full lifecycle',
      content: 'Skill content here',
      version: '1.0.0',
      status: 'raw',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    };

    await db.insertSkill(skill);

    // Verify raw status
    let retrieved = await db.getSkill(skill.id);
    expect(retrieved?.status).toBe('raw');

    // 2. Simulate indexing
    const taxonomyManager = new TaxonomyManager(db);
    await taxonomyManager.applyClassification(skill.id, {
      primaryPath: ['Productivity', 'Testing'],
      confidence: 0.88,
      reasoning: 'Productivity testing skill',
      suggestedTags: ['productivity', 'testing'],
    });

    // 3. Update to indexed status
    await db.updateSkill(skill.id, {
      status: 'indexed',
      indexedAt: new Date(),
      primaryPath: ['Productivity', 'Testing'],
      confidence: 0.88,
      tags: ['productivity', 'testing'],
    });

    // Verify indexed status
    retrieved = await db.getSkill(skill.id);
    expect(retrieved?.status).toBe('indexed');
    expect(retrieved?.indexedAt).toBeInstanceOf(Date);
    expect(retrieved?.primaryPath).toEqual(['Productivity', 'Testing']);

    // 4. Verify searchability
    const searchResults = await db.searchSkills('lifecycle');
    expect(searchResults.length).toBe(1);
    expect(searchResults[0]?.skill.id).toBe(skill.id);

    // 5. Verify statistics
    const stats = await db.getStats();
    expect(stats.totalSkills).toBe(1);
    expect(stats.indexedSkills).toBe(1);
    expect(stats.taxonomyNodes).toBeGreaterThan(0);
  });

  it('should handle indexing failures gracefully', async () => {
    const skill: RawSkill = {
      id: 'failing-skill',
      slug: 'fail-test',
      name: 'Failing Skill',
      sourceRepo: 'test/repo',
      sourcePath: 'SKILL.md',
      sourceUrl: 'https://example.com',
      author: 'test',
      description: 'This will fail',
      content: '',
      version: '1.0.0',
      status: 'raw',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    };

    await db.insertSkill(skill);

    // Simulate indexing failure
    await db.updateSkill(skill.id, {
      status: 'failed',
      indexingError: 'Classification failed: insufficient content',
    });

    const retrieved = await db.getSkill(skill.id);
    expect(retrieved?.status).toBe('failed');
    expect(retrieved?.indexingError).toContain('Classification failed');

    // Verify it shows in stats
    const stats = await db.getStats();
    expect(stats.failedSkills).toBe(1);
  });
});

describe('Integration: Relationship Detection', () => {
  let db: SQLiteAdapter;

  beforeEach(async () => {
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }

    db = new SQLiteAdapter(TEST_DB_PATH);
    await db.connect();
    await db.migrate();
  });

  afterEach(async () => {
    await db.disconnect();
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }
  });

  it('should track skill relationships', async () => {
    // Create base skill
    await db.insertSkill({
      id: 'base-skill',
      slug: 'react-base',
      name: 'React Base',
      sourceRepo: 'test/repo',
      sourcePath: 'SKILL.md',
      sourceUrl: 'https://example.com',
      author: 'test',
      description: 'Base React skill',
      content: 'React fundamentals',
      version: '1.0.0',
      status: 'indexed',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    });

    // Create extending skill
    await db.insertSkill({
      id: 'extended-skill',
      slug: 'react-testing',
      name: 'React Testing',
      sourceRepo: 'test/repo',
      sourcePath: 'SKILL.md',
      sourceUrl: 'https://example.com',
      author: 'test',
      description: 'React testing utilities',
      content: 'Testing React components',
      version: '1.0.0',
      status: 'indexed',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    });

    // Add relationship
    await db.addRelationship({
      sourceSkillId: 'extended-skill',
      targetSkillId: 'base-skill',
      type: 'extends',
      strength: 0.9,
      reasoning: 'React Testing extends React Base with testing capabilities',
      detectedAt: new Date(),
      detectedBy: 'ai',
    });

    // Verify relationship exists from both directions
    const extendedRels = await db.getSkillRelationships('extended-skill');
    expect(extendedRels).toHaveLength(1);
    expect(extendedRels[0]?.type).toBe('extends');

    const baseRels = await db.getSkillRelationships('base-skill');
    expect(baseRels).toHaveLength(1);
  });

  it('should handle multiple relationship types', async () => {
    // Create skills
    const skills = ['skill-a', 'skill-b', 'skill-c'];
    for (const id of skills) {
      await db.insertSkill({
        id,
        slug: id,
        name: id,
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: `Skill ${id}`,
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    }

    // Add various relationships
    await db.addRelationship({
      sourceSkillId: 'skill-a',
      targetSkillId: 'skill-b',
      type: 'depends_on',
      strength: 1.0,
      reasoning: 'A depends on B',
      detectedAt: new Date(),
      detectedBy: 'ai',
    });

    await db.addRelationship({
      sourceSkillId: 'skill-a',
      targetSkillId: 'skill-c',
      type: 'alternative',
      strength: 0.7,
      reasoning: 'A and C are alternatives',
      detectedAt: new Date(),
      detectedBy: 'ai',
    });

    // Verify skill-a has both relationships
    const rels = await db.getSkillRelationships('skill-a');
    expect(rels).toHaveLength(2);

    const types = rels.map((r) => r.type);
    expect(types).toContain('depends_on');
    expect(types).toContain('alternative');
  });
});

describe('Integration: Scrape State Tracking', () => {
  let db: SQLiteAdapter;

  beforeEach(async () => {
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }

    db = new SQLiteAdapter(TEST_DB_PATH);
    await db.connect();
    await db.migrate();
  });

  afterEach(async () => {
    await db.disconnect();
    if (existsSync(TEST_DB_PATH)) {
      await unlink(TEST_DB_PATH);
    }
  });

  it('should track scraping progress across multiple sources', async () => {
    const sources = [
      'https://github.com/org/repo-1',
      'https://github.com/org/repo-2',
      'https://github.com/org/repo-3',
    ];

    // Initialize all as pending
    for (const url of sources) {
      await db.upsertScrapeState({
        sourceUrl: url,
        skillCount: 0,
        status: 'pending',
      });
    }

    // Start scraping first repo
    await db.upsertScrapeState({
      sourceUrl: sources[0]!,
      skillCount: 0,
      status: 'in_progress',
    });

    // Complete first repo
    await db.upsertScrapeState({
      sourceUrl: sources[0]!,
      lastScrapedAt: new Date(),
      lastCommitSha: 'abc123',
      skillCount: 15,
      status: 'completed',
    });

    // Fail second repo
    await db.upsertScrapeState({
      sourceUrl: sources[1]!,
      skillCount: 5,
      status: 'failed',
      error: 'Rate limit exceeded',
    });

    // Verify states
    const state1 = await db.getScrapeState(sources[0]!);
    expect(state1?.status).toBe('completed');
    expect(state1?.skillCount).toBe(15);

    const state2 = await db.getScrapeState(sources[1]!);
    expect(state2?.status).toBe('failed');
    expect(state2?.error).toContain('Rate limit');

    const state3 = await db.getScrapeState(sources[2]!);
    expect(state3?.status).toBe('pending');
  });
});
