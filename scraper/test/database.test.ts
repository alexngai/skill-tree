/**
 * Tests for SQLite database adapter
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { SQLiteAdapter } from '../src/database/sqlite.js';
import type { RawSkill, TaxonomyNode, SkillPlacement } from '../src/types/index.js';

const TEST_DB_PATH = './test-skills.db';

describe('SQLiteAdapter', () => {
  let db: SQLiteAdapter;

  beforeEach(async () => {
    // Clean up any existing test database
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

  describe('Skills CRUD', () => {
    const testSkill: RawSkill = {
      id: 'test-id-1',
      slug: 'test-skill',
      name: 'Test Skill',
      displayName: 'Test Skill Display',
      sourceRepo: 'test/repo',
      sourcePath: 'skills/test/SKILL.md',
      sourceUrl: 'https://github.com/test/repo/blob/main/skills/test/SKILL.md',
      author: 'testauthor',
      description: 'A test skill',
      content: '# Test Skill\n\nContent here.',
      version: '1.0.0',
      homepage: 'https://example.com',
      status: 'raw',
      scrapedAt: new Date(),
      updatedAt: new Date(),
    };

    it('should insert and retrieve a skill', async () => {
      const id = await db.insertSkill(testSkill);
      expect(id).toBe('test-id-1');

      const retrieved = await db.getSkill(id);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.name).toBe('Test Skill');
      expect(retrieved?.slug).toBe('test-skill');
      expect(retrieved?.description).toBe('A test skill');
    });

    it('should retrieve skill by slug', async () => {
      await db.insertSkill(testSkill);

      const retrieved = await db.getSkillBySlug('test-skill');
      expect(retrieved).not.toBeNull();
      expect(retrieved?.id).toBe('test-id-1');
    });

    it('should return null for non-existent skill', async () => {
      const retrieved = await db.getSkill('non-existent');
      expect(retrieved).toBeNull();
    });

    it('should list skills with filters', async () => {
      await db.insertSkill(testSkill);
      await db.insertSkill({
        ...testSkill,
        id: 'test-id-2',
        slug: 'another-skill',
        status: 'indexed',
      });

      const allSkills = await db.listSkills();
      expect(allSkills).toHaveLength(2);

      const rawSkills = await db.listSkills({ status: ['raw'] });
      expect(rawSkills).toHaveLength(1);
      expect(rawSkills[0]?.slug).toBe('test-skill');

      const indexedSkills = await db.listSkills({ status: ['indexed'] });
      expect(indexedSkills).toHaveLength(1);
      expect(indexedSkills[0]?.slug).toBe('another-skill');
    });

    it('should update a skill', async () => {
      await db.insertSkill(testSkill);

      await db.updateSkill('test-id-1', {
        status: 'indexed',
        indexedAt: new Date(),
      });

      const retrieved = await db.getSkill('test-id-1');
      expect(retrieved?.status).toBe('indexed');
      expect(retrieved?.indexedAt).toBeInstanceOf(Date);
    });

    it('should delete a skill', async () => {
      await db.insertSkill(testSkill);

      const deleted = await db.deleteSkill('test-id-1');
      expect(deleted).toBe(true);

      const retrieved = await db.getSkill('test-id-1');
      expect(retrieved).toBeNull();
    });

    it('should check if skill exists', async () => {
      expect(await db.skillExists('test-skill')).toBe(false);

      await db.insertSkill(testSkill);

      expect(await db.skillExists('test-skill')).toBe(true);
      expect(await db.skillExists('non-existent')).toBe(false);
    });
  });

  describe('Taxonomy Operations', () => {
    const rootNode: Omit<TaxonomyNode, 'id'> = {
      name: 'Development',
      path: ['Development'],
      fullPath: 'Development',
      parentId: null,
      depth: 0,
      childCount: 0,
      skillCount: 0,
      createdBy: 'manual',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('should insert and retrieve taxonomy node', async () => {
      const id = await db.insertTaxonomyNode(rootNode);
      expect(id).toBeDefined();

      const retrieved = await db.getTaxonomyNode(id);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.name).toBe('Development');
      expect(retrieved?.fullPath).toBe('Development');
    });

    it('should retrieve node by path', async () => {
      await db.insertTaxonomyNode(rootNode);

      const retrieved = await db.getTaxonomyNodeByPath(['Development']);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.name).toBe('Development');
    });

    it('should build taxonomy tree', async () => {
      const rootId = await db.insertTaxonomyNode(rootNode);

      const childNode: Omit<TaxonomyNode, 'id'> = {
        name: 'Python',
        path: ['Development', 'Python'],
        fullPath: 'Development/Python',
        parentId: rootId,
        depth: 1,
        childCount: 0,
        skillCount: 0,
        createdBy: 'ai',
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await db.insertTaxonomyNode(childNode);

      const tree = await db.getTaxonomyTree();
      expect(tree.children).toHaveLength(1);
      expect(tree.children[0]?.node.name).toBe('Development');
      expect(tree.children[0]?.children).toHaveLength(1);
      expect(tree.children[0]?.children[0]?.node.name).toBe('Python');
    });

    it('should list root nodes', async () => {
      await db.insertTaxonomyNode(rootNode);
      await db.insertTaxonomyNode({
        ...rootNode,
        name: 'Infrastructure',
        path: ['Infrastructure'],
        fullPath: 'Infrastructure',
      });

      const roots = await db.listTaxonomyNodes(null);
      expect(roots).toHaveLength(2);
    });

    it('should update taxonomy node counts', async () => {
      const id = await db.insertTaxonomyNode(rootNode);

      await db.updateTaxonomyNode(id, {
        childCount: 5,
        skillCount: 10,
      });

      const retrieved = await db.getTaxonomyNode(id);
      expect(retrieved?.childCount).toBe(5);
      expect(retrieved?.skillCount).toBe(10);
    });
  });

  describe('Skill Placements', () => {
    it('should place skill in taxonomy node', async () => {
      // Create skill
      const skillId = await db.insertSkill({
        id: 'skill-1',
        slug: 'test-skill',
        name: 'Test Skill',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      // Create taxonomy node
      const nodeId = await db.insertTaxonomyNode({
        name: 'Testing',
        path: ['Testing'],
        fullPath: 'Testing',
        parentId: null,
        depth: 0,
        childCount: 0,
        skillCount: 0,
        createdBy: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Place skill
      const placementId = await db.placeSkill({
        skillId,
        taxonomyNodeId: nodeId,
        isPrimary: true,
        confidence: 0.95,
        reasoning: 'This skill belongs in Testing category',
        placedAt: new Date(),
        placedBy: 'ai',
      });

      expect(placementId).toBeDefined();

      // Verify placement
      const placements = await db.getSkillPlacements(skillId);
      expect(placements).toHaveLength(1);
      expect(placements[0]?.isPrimary).toBe(true);
      expect(placements[0]?.confidence).toBe(0.95);
    });

    it('should get skills in a taxonomy node', async () => {
      const skillId = await db.insertSkill({
        id: 'skill-1',
        slug: 'test-skill',
        name: 'Test Skill',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      const nodeId = await db.insertTaxonomyNode({
        name: 'Testing',
        path: ['Testing'],
        fullPath: 'Testing',
        parentId: null,
        depth: 0,
        childCount: 0,
        skillCount: 0,
        createdBy: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await db.placeSkill({
        skillId,
        taxonomyNodeId: nodeId,
        isPrimary: true,
        confidence: 0.9,
        reasoning: 'Test',
        placedAt: new Date(),
        placedBy: 'ai',
      });

      const skillsInNode = await db.getSkillsInNode(nodeId);
      expect(skillsInNode).toHaveLength(1);
      expect(skillsInNode[0]?.slug).toBe('test-skill');
    });

    it('should clear skill placements', async () => {
      const skillId = await db.insertSkill({
        id: 'skill-1',
        slug: 'test-skill',
        name: 'Test Skill',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      const nodeId = await db.insertTaxonomyNode({
        name: 'Testing',
        path: ['Testing'],
        fullPath: 'Testing',
        parentId: null,
        depth: 0,
        childCount: 0,
        skillCount: 0,
        createdBy: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await db.placeSkill({
        skillId,
        taxonomyNodeId: nodeId,
        isPrimary: true,
        confidence: 0.9,
        reasoning: 'Test',
        placedAt: new Date(),
        placedBy: 'ai',
      });

      await db.clearSkillPlacements(skillId);

      const placements = await db.getSkillPlacements(skillId);
      expect(placements).toHaveLength(0);
    });
  });

  describe('Relationships', () => {
    it('should add and retrieve skill relationships', async () => {
      // Create two skills
      await db.insertSkill({
        id: 'skill-1',
        slug: 'skill-one',
        name: 'Skill One',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'First skill',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'skill-2',
        slug: 'skill-two',
        name: 'Skill Two',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Second skill',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      // Add relationship
      const relId = await db.addRelationship({
        sourceSkillId: 'skill-1',
        targetSkillId: 'skill-2',
        type: 'extends',
        strength: 0.8,
        reasoning: 'Skill One extends Skill Two',
        detectedAt: new Date(),
        detectedBy: 'ai',
      });

      expect(relId).toBeDefined();

      // Verify relationship from source
      const rels = await db.getSkillRelationships('skill-1');
      expect(rels).toHaveLength(1);
      expect(rels[0]?.type).toBe('extends');
      expect(rels[0]?.targetSkillId).toBe('skill-2');

      // Verify relationship from target
      const targetRels = await db.getSkillRelationships('skill-2');
      expect(targetRels).toHaveLength(1);
    });
  });

  describe('Search', () => {
    beforeEach(async () => {
      await db.insertSkill({
        id: 'skill-1',
        slug: 'react-testing',
        name: 'React Testing Helper',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Helps write React component tests',
        content: 'Use React Testing Library for testing.',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'skill-2',
        slug: 'python-debugging',
        name: 'Python Debugger',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Debug Python applications',
        content: 'Use pdb for debugging Python code.',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    });

    it('should search by name', async () => {
      const results = await db.searchSkills('React');
      expect(results).toHaveLength(1);
      expect(results[0]?.skill.slug).toBe('react-testing');
    });

    it('should search by description', async () => {
      const results = await db.searchSkills('component tests');
      expect(results).toHaveLength(1);
      expect(results[0]?.skill.slug).toBe('react-testing');
    });

    it('should search by content', async () => {
      const results = await db.searchSkills('pdb');
      expect(results).toHaveLength(1);
      expect(results[0]?.skill.slug).toBe('python-debugging');
    });

    it('should return empty for no matches', async () => {
      const results = await db.searchSkills('nonexistent query');
      expect(results).toHaveLength(0);
    });
  });

  describe('Statistics', () => {
    it('should return correct statistics', async () => {
      // Add some skills
      await db.insertSkill({
        id: 'skill-1',
        slug: 'skill-one',
        name: 'Skill One',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'skill-2',
        slug: 'skill-two',
        name: 'Skill Two',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'skill-3',
        slug: 'skill-three',
        name: 'Skill Three',
        sourceRepo: 'test/repo',
        sourcePath: 'SKILL.md',
        sourceUrl: 'https://example.com',
        author: 'test',
        description: 'Test',
        content: 'Content',
        version: '1.0.0',
        status: 'failed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      // Add taxonomy node
      await db.insertTaxonomyNode({
        name: 'Test',
        path: ['Test'],
        fullPath: 'Test',
        parentId: null,
        depth: 0,
        childCount: 0,
        skillCount: 0,
        createdBy: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const stats = await db.getStats();

      expect(stats.totalSkills).toBe(3);
      expect(stats.indexedSkills).toBe(1);
      expect(stats.rawSkills).toBe(1);
      expect(stats.failedSkills).toBe(1);
      expect(stats.taxonomyNodes).toBe(1);
    });
  });

  describe('Scrape State', () => {
    it('should upsert and retrieve scrape state', async () => {
      const sourceUrl = 'https://github.com/test/repo';

      await db.upsertScrapeState({
        sourceUrl,
        lastScrapedAt: new Date(),
        lastCommitSha: 'abc123',
        skillCount: 10,
        status: 'completed',
      });

      const state = await db.getScrapeState(sourceUrl);
      expect(state).not.toBeNull();
      expect(state?.skillCount).toBe(10);
      expect(state?.status).toBe('completed');
    });

    it('should update existing scrape state', async () => {
      const sourceUrl = 'https://github.com/test/repo';

      await db.upsertScrapeState({
        sourceUrl,
        skillCount: 5,
        status: 'in_progress',
      });

      await db.upsertScrapeState({
        sourceUrl,
        lastScrapedAt: new Date(),
        skillCount: 15,
        status: 'completed',
      });

      const state = await db.getScrapeState(sourceUrl);
      expect(state?.skillCount).toBe(15);
      expect(state?.status).toBe('completed');
    });
  });
});
