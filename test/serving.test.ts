import { describe, it, expect } from 'vitest';
/**
 * Tests for the serving layer
 */

import {
  MemoryStorageAdapter,
  LoadoutCompiler,
  ViewRenderer,
  ProjectDetector,
  SkillGraphServer,
  builtInProfiles,
  listBuiltInProfiles,
  getBuiltInProfile,
  codeReviewProfile,
  securityProfile,
  type Skill,
  type LoadoutCriteria,
  type LoadoutState,
  type ServingEvent,
} from '../src/index.js';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// Simple test runner
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => {
        passed++;
        console.log(`  ✓ ${name}`);
      })
      .catch((error) => {
        failed++;
        console.log(`  ✗ ${name}`);
        console.log(`    ${error.message}`);
      });
  } else {
    passed++;
    console.log(`  ✓ ${name}`);
  }
}

function section(name: string) {
  console.log(`\n${name}:`);
}

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id ?? `skill-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name: overrides.name ?? `Test Skill ${id}`,
    version: '1.0.0',
    description: overrides.description ?? 'A test skill',
    instructions: overrides.instructions ?? 'Test problem\n\nTest solution\n\nTest verification',
    author: overrides.author ?? 'test',
    tags: overrides.tags ?? [],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: overrides.status ?? 'active',
    relationships: overrides.relationships,
    serving: overrides.serving,
  };
}

async function runTests() {
  console.log('========================================');
  console.log('Serving Layer Tests');
  console.log('========================================');

  // ===========================================================================
  // LoadoutCompiler Tests
  // ===========================================================================

  section('LoadoutCompiler - compile()');

  await test('returns empty array when no skills exist', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    const result = await compiler.compile({});
    if (result.length !== 0) {
      throw new Error(`Expected empty array, got ${result.length} skills`);
    }
  });

  await test('returns all active skills with empty criteria', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1', status: 'active' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', status: 'active' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3', status: 'deprecated' }));

    const result = await compiler.compile({});

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
  });

  section('LoadoutCompiler - applyExplicitFilters()');

  await test('excludes skills by ID', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3' }));

    const result = await compiler.compile({
      exclude: ['skill-2'],
    });

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
    if (result.some((s) => s.id === 'skill-2')) {
      throw new Error('skill-2 should have been excluded');
    }
  });

  section('LoadoutCompiler - include presence guarantee');

  await test('include surfaces skills that other filters would have dropped', async () => {
    // include must guarantee presence regardless of tag/status filters.
    // Without this guarantee, calling code can't reliably express
    // "always include this specific skill plus whatever else matches."
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'security-1', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'security-2', tags: ['security'] }));
    // off-tag skill that wouldn't match the tag filter
    await storage.saveSkill(createTestSkill({ id: 'off-tag', tags: ['unrelated'] }));

    const result = await compiler.compile({
      tags: ['security'],
      include: ['off-tag'],
    });

    const ids = result.map((s) => s.id).sort();
    expect(ids).toEqual(['off-tag', 'security-1', 'security-2'].sort());
  });

  await test('include preserves the order specified in the include list', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'a' }));
    await storage.saveSkill(createTestSkill({ id: 'b' }));
    await storage.saveSkill(createTestSkill({ id: 'c' }));

    const result = await compiler.compile({ include: ['c', 'a', 'b'] });
    expect(result.map((s) => s.id)).toEqual(['c', 'a', 'b']);
  });

  await test('exclude wins over include when an ID appears in both', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'shared-id' }));
    await storage.saveSkill(createTestSkill({ id: 'other' }));

    const result = await compiler.compile({
      include: ['shared-id', 'other'],
      exclude: ['shared-id'],
    });

    const ids = result.map((s) => s.id);
    expect(ids).toContain('other');
    expect(ids).not.toContain('shared-id');
  });

  await test('include + maxSkills: include.length restricts to exactly the included set', async () => {
    // Documented "restrict to N specific skills" pattern.
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      await storage.saveSkill(createTestSkill({ id }));
    }

    const targets = ['c', 'a'];
    const result = await compiler.compile({
      include: targets,
      maxSkills: targets.length,
    });

    expect(result.map((s) => s.id)).toEqual(targets);
  });

  await test('include silently drops IDs that do not exist in storage', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'real' }));

    const result = await compiler.compile({
      include: ['real', 'imaginary'],
    });

    expect(result.map((s) => s.id)).toEqual(['real']);
  });

  await test('include of an inactive (non-default-status) skill is honored', async () => {
    // Default status filter is ['active']. A draft skill listed in
    // include should still appear — presence guarantee overrides
    // status filtering.
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'active-skill', status: 'active' }));
    await storage.saveSkill(createTestSkill({ id: 'draft-skill', status: 'draft' }));

    const result = await compiler.compile({ include: ['draft-skill'] });

    const ids = result.map((s) => s.id);
    expect(ids).toContain('draft-skill');
  });

  section('LoadoutCompiler - applyTagFilters()');

  await test('filters by tags (any match)', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['security', 'review'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['testing'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3', tags: ['security'] }));

    const result = await compiler.compile({
      tags: ['security'],
    });

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
  });

  await test('filters by tagsAll (all must match)', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['security', 'review'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['testing'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3', tags: ['security'] }));

    const result = await compiler.compile({
      tagsAll: ['security', 'review'],
    });

    if (result.length !== 1) {
      throw new Error(`Expected 1 skill, got ${result.length}`);
    }
    if (result[0].id !== 'skill-1') {
      throw new Error(`Expected skill-1, got ${result[0].id}`);
    }
  });

  section('LoadoutCompiler - applyQualityFilters()');

  await test('filters by author', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1', author: 'alice' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', author: 'bob' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3', author: 'alice' }));

    const result = await compiler.compile({
      author: 'alice',
    });

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
  });

  section('LoadoutCompiler - applyRelationshipFilters()');

  await test('includes root skills and their dependencies', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      relationships: [{ targetSkillId: 'skill-2', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-3' }));

    const result = await compiler.compile({
      rootSkills: ['skill-1'],
      includeDependencies: true,
    });

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
    const ids = result.map((s) => s.id);
    if (!ids.includes('skill-1') || !ids.includes('skill-2')) {
      throw new Error(`Expected skill-1 and skill-2, got ${ids.join(', ')}`);
    }
  });

  await test('respects depth limit', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      relationships: [{ targetSkillId: 'skill-2', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-2',
      relationships: [{ targetSkillId: 'skill-3', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-3',
      relationships: [{ targetSkillId: 'skill-4', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({ id: 'skill-4' }));

    const result = await compiler.compile({
      rootSkills: ['skill-1'],
      includeDependencies: true,
      depth: 1,
    });

    // Depth 1 should only get skill-1 and skill-2
    if (result.length !== 2) {
      throw new Error(`Expected 2 skills with depth=1, got ${result.length}`);
    }
  });

  section('LoadoutCompiler - applyLimits()');

  await test('limits by maxSkills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    for (let i = 0; i < 10; i++) {
      await storage.saveSkill(createTestSkill({ id: `skill-${i}` }));
    }

    const result = await compiler.compile({
      maxSkills: 5,
    });

    if (result.length !== 5) {
      throw new Error(`Expected 5 skills, got ${result.length}`);
    }
  });

  await test('respects maxTokens budget', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      serving: { tokenEstimate: 100 },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-2',
      serving: { tokenEstimate: 200 },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-3',
      serving: { tokenEstimate: 150 },
    }));

    const result = await compiler.compile({
      maxTokens: 300,
    });

    // skill-1 (100) + skill-2 (200) = 300, skill-3 would exceed
    if (result.length !== 2) {
      throw new Error(`Expected 2 skills within token budget, got ${result.length}`);
    }
  });

  section('LoadoutCompiler - mergeLoadouts()');

  await test('replaces loadout in replace mode', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    const current = [createTestSkill({ id: 'skill-1' })];
    const additions = [createTestSkill({ id: 'skill-2' })];

    const result = compiler.mergeLoadouts(current, additions, 'replace');

    if (result.length !== 1 || result[0].id !== 'skill-2') {
      throw new Error('Replace mode should completely replace the loadout');
    }
  });

  await test('merges unique skills in merge mode', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    const current = [
      createTestSkill({ id: 'skill-1' }),
      createTestSkill({ id: 'skill-2' }),
    ];
    const additions = [
      createTestSkill({ id: 'skill-2' }),
      createTestSkill({ id: 'skill-3' }),
    ];

    const result = compiler.mergeLoadouts(current, additions, 'merge');

    if (result.length !== 3) {
      throw new Error(`Expected 3 skills, got ${result.length}`);
    }
  });

  await test('removes skills in subtract mode', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    const current = [
      createTestSkill({ id: 'skill-1' }),
      createTestSkill({ id: 'skill-2' }),
      createTestSkill({ id: 'skill-3' }),
    ];
    const toRemove = [createTestSkill({ id: 'skill-2' })];

    const result = compiler.mergeLoadouts(current, toRemove, 'subtract');

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
    if (result.some((s) => s.id === 'skill-2')) {
      throw new Error('skill-2 should have been removed');
    }
  });

  section('LoadoutCompiler - compileForTask()');

  await test('compiles with task description', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'security-skill',
      name: 'Security Review',
      description: 'Review code for security vulnerabilities',
      tags: ['security'],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'testing-skill',
      name: 'TDD Workflow',
      description: 'Test-driven development patterns',
      tags: ['testing'],
    }));

    const result = await compiler.compileForTask('security review');

    if (result.length === 0) {
      throw new Error('Should return skills');
    }
    // BM25 semantic filter should boost security skill to first position
    if (result[0].id !== 'security-skill') {
      throw new Error(`Expected security-skill first, got ${result[0].id}`);
    }
  });

  await test('BM25 search ranks relevant skills higher', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill({
      id: 'cache-skill',
      name: 'LRU Cache Pattern',
      description: 'How to implement an O(1) LRU cache using Map for ordering',
      tags: ['cache', 'data-structure', 'lru'],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'trie-skill',
      name: 'Trie Data Structure',
      description: 'Prefix tree for autocomplete and spell checking',
      tags: ['data-structure', 'trie', 'autocomplete'],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'sort-skill',
      name: 'Sorting Algorithms',
      description: 'Comparison and distribution sorting implementations',
      tags: ['algorithms', 'sorting'],
    }));

    const results = await storage.searchSkills('cache eviction lru');
    if (results.length === 0) {
      throw new Error('BM25 should find cache skill');
    }
    if (results[0].id !== 'cache-skill') {
      throw new Error(`Expected cache-skill first, got ${results[0].id}`);
    }

    const results2 = await storage.searchSkills('autocomplete prefix');
    if (results2.length === 0) {
      throw new Error('BM25 should find trie skill');
    }
    if (results2[0].id !== 'trie-skill') {
      throw new Error(`Expected trie-skill first, got ${results2[0].id}`);
    }
  });

  section('LoadoutCompiler - compileFromProfile()');

  await test('compiles using profile criteria', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['testing'] }));

    const profiles = {
      'security-review': {
        tags: ['security'],
        maxSkills: 5,
      },
    };

    const result = await compiler.compileFromProfile('security-review', profiles);

    if (result.length !== 1) {
      throw new Error(`Expected 1 skill, got ${result.length}`);
    }
    if (result[0].id !== 'skill-1') {
      throw new Error(`Expected skill-1, got ${result[0].id}`);
    }
  });

  await test('throws error for unknown profile', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    try {
      await compiler.compileFromProfile('unknown', {});
      throw new Error('Should have thrown');
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes('Profile not found')) {
        throw err;
      }
    }
  });

  // ===========================================================================
  // ViewRenderer Tests
  // ===========================================================================

  section('ViewRenderer - renderXml()');

  await test('renders empty loadout', async () => {
    const renderer = new ViewRenderer();
    const state: LoadoutState = {
      available: new Map(),
      expanded: new Set(),
      pending: new Set(),
    };

    const xml = renderer.renderXml(state);

    if (!xml.includes('<skills_system>')) {
      throw new Error('Missing skills_system tag');
    }
    if (!xml.includes('</skills_system>')) {
      throw new Error('Missing closing skills_system tag');
    }
  });

  await test('renders available skills in collapsed state', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      description: 'A test skill for rendering',
      tags: ['testing', 'render'],
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(),
      pending: new Set(),
    };

    const xml = renderer.renderXml(state);

    if (!xml.includes('state="available"')) {
      throw new Error('Should show available state');
    }
    if (!xml.includes('<name>Test Skill</name>')) {
      throw new Error('Should include skill name');
    }
    if (!xml.includes('<tags>testing, render</tags>')) {
      throw new Error('Should include tags');
    }
  });

  await test('renders instruction preview in collapsed state', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      description: 'A test skill',
      tags: ['testing'],
      serving: {
        instructionPreview: 'Use Map for O(1) ordering — delete then re-set to move to end.',
      },
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(),
      pending: new Set(),
    };

    const xml = renderer.renderXml(state);

    if (!xml.includes('<key_insight>')) {
      throw new Error('Should include key_insight element for collapsed skill with instructionPreview');
    }
    if (!xml.includes('Use Map for O(1) ordering')) {
      throw new Error('Should include the instruction preview content');
    }
  });

  await test('omits key_insight when no instructionPreview set', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      description: 'A test skill',
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(),
      pending: new Set(),
    };

    const xml = renderer.renderXml(state);

    if (xml.includes('<key_insight>')) {
      throw new Error('Should not include key_insight when no instructionPreview');
    }
  });

  await test('renders expanded skills with full content', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      instructions: 'The test problem\n\nThe test solution\n\nThe test verification',
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(['test-skill']),
      pending: new Set(),
    };

    const xml = renderer.renderXml(state);

    if (!xml.includes('state="expanded"')) {
      throw new Error('Should show expanded state');
    }
    if (!xml.includes('## Instructions') && !xml.includes('The test problem')) {
      throw new Error('Should include instructions content');
    }
  });

  await test('renders pending requests', async () => {
    const renderer = new ViewRenderer();

    const state: LoadoutState = {
      available: new Map(),
      expanded: new Set(),
      pending: new Set(['pending-skill-1', 'pending-skill-2']),
    };

    const xml = renderer.renderXml(state);

    if (!xml.includes('<pending_requests>')) {
      throw new Error('Should include pending_requests section');
    }
    if (!xml.includes('pending-skill-1')) {
      throw new Error('Should include pending skill ID');
    }
  });

  section('ViewRenderer - renderMarkdown()');

  await test('renders markdown table', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      tags: ['testing'],
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(),
      pending: new Set(),
    };

    const md = renderer.renderMarkdown(state);

    if (!md.includes('# Current Skill Loadout')) {
      throw new Error('Should include title');
    }
    if (!md.includes('| Skill | Status | Tags |')) {
      throw new Error('Should include table header');
    }
    if (!md.includes('📦 Available')) {
      throw new Error('Should show Available status');
    }
  });

  await test('shows expanded skill details', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      instructions: 'The problem\n\nThe solution',
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(['test-skill']),
      pending: new Set(),
    };

    const md = renderer.renderMarkdown(state);

    if (!md.includes('## Expanded Skills')) {
      throw new Error('Should include Expanded Skills section');
    }
    if (!md.includes('The problem')) {
      throw new Error('Should include instructions content');
    }
  });

  section('ViewRenderer - renderSkillMd()');

  await test('renders SKILL.md format with YAML frontmatter', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      description: 'A test skill',
      tags: ['testing', 'example'],
      instructions: 'The problem\n\nThe solution\n\nThe verification',
    });

    const md = renderer.renderSkillMd(skill);

    if (!md.startsWith('---\n')) {
      throw new Error('Should start with YAML frontmatter');
    }
    if (!md.includes('name: test-skill')) {
      throw new Error('Should include skill ID in frontmatter');
    }
    if (!md.includes('tags: [testing, example]')) {
      throw new Error('Should include tags in frontmatter');
    }
    if (!md.includes('The problem')) {
      throw new Error('Should include instructions body');
    }
  });

  section('ViewRenderer - estimateTokens()');

  await test('estimates tokens for loadout state', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      description: 'A fairly long description that should contribute to token count',
      instructions: 'A detailed problem statement\n\nA comprehensive solution with multiple steps',
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(['test-skill']),
      pending: new Set(),
    };

    const tokens = renderer.estimateTokens(state);

    if (tokens < 200) {
      throw new Error(`Expected at least 200 tokens, got ${tokens}`);
    }
  });

  section('ViewRenderer - toSummaries()');

  await test('converts loadout to skill summaries', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      tags: ['testing'],
    });

    const state: LoadoutState = {
      available: new Map([['test-skill', skill]]),
      expanded: new Set(['test-skill']),
      pending: new Set(),
    };

    const summaries = renderer.toSummaries(state);

    if (summaries.length !== 1) {
      throw new Error(`Expected 1 summary, got ${summaries.length}`);
    }
    if (summaries[0].id !== 'test-skill') {
      throw new Error('Summary ID mismatch');
    }
    if (summaries[0].expanded !== true) {
      throw new Error('Should mark as expanded');
    }
  });

  // ===========================================================================
  // ProjectDetector Tests
  // ===========================================================================

  section('ProjectDetector - detectProjectContext()');

  // Create a temp directory for project detection tests
  const testDir = join(tmpdir(), `skill-tree-test-${Date.now()}`);
  mkdirSync(testDir, { recursive: true });

  await test('detects Node.js project', async () => {
    const projectDir = join(testDir, 'nodejs-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), JSON.stringify({
      name: 'test-project',
      dependencies: {},
    }));

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (context.type !== 'nodejs') {
      throw new Error(`Expected nodejs, got ${context.type}`);
    }
    if (!context.patterns.includes('nodejs')) {
      throw new Error('Should have nodejs tag');
    }
  });

  await test('detects TypeScript', async () => {
    const projectDir = join(testDir, 'ts-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), '{}');
    writeFileSync(join(projectDir, 'tsconfig.json'), '{}');

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (!context.patterns.includes('typescript')) {
      throw new Error('Should detect TypeScript');
    }
  });

  await test('detects React framework', async () => {
    const projectDir = join(testDir, 'react-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), JSON.stringify({
      dependencies: { react: '^18.0.0' },
    }));

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (!context.frameworks.includes('react')) {
      throw new Error('Should detect React framework');
    }
  });

  await test('detects Docker', async () => {
    const projectDir = join(testDir, 'docker-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'Dockerfile'), 'FROM node:18');

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (!context.patterns.includes('docker')) {
      throw new Error('Should detect Docker');
    }
  });

  await test('detects GitHub Actions', async () => {
    const projectDir = join(testDir, 'gh-actions-project');
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(join(projectDir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(projectDir, '.github', 'workflows', 'ci.yml'), 'name: CI');

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (!context.patterns.includes('github-actions')) {
      throw new Error('Should detect GitHub Actions');
    }
  });

  await test('detects package manager from lock file', async () => {
    const projectDir = join(testDir, 'pnpm-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), '{}');
    writeFileSync(join(projectDir, 'pnpm-lock.yaml'), '');

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);

    if (context.packageManager !== 'pnpm') {
      throw new Error(`Expected pnpm, got ${context.packageManager}`);
    }
  });

  await test('caches detection results', async () => {
    const projectDir = join(testDir, 'cache-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), '{}');

    const detector = new ProjectDetector();

    // First call
    const context1 = await detector.detectProjectContext(projectDir);
    // Second call should use cache
    const context2 = await detector.detectProjectContext(projectDir);

    if (context1 !== context2) {
      throw new Error('Should return cached result');
    }

    // Clear cache
    detector.clearCache();
    const context3 = await detector.detectProjectContext(projectDir);

    if (context1 === context3) {
      throw new Error('Should return fresh result after cache clear');
    }
  });

  section('ProjectDetector - contextToCriteria()');

  await test('converts context to loadout criteria', async () => {
    const projectDir = join(testDir, 'criteria-project');
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, 'package.json'), JSON.stringify({
      dependencies: { react: '^18.0.0', jest: '^29.0.0' },
    }));
    writeFileSync(join(projectDir, 'tsconfig.json'), '{}');

    const detector = new ProjectDetector();
    const context = await detector.detectProjectContext(projectDir);
    const criteria = detector.contextToCriteria(context);

    if (!criteria.tags || criteria.tags.length === 0) {
      throw new Error('Should have tags');
    }
    if (!criteria.tags.includes('nodejs')) {
      throw new Error('Should include nodejs tag');
    }
    if (!criteria.tags.includes('react')) {
      throw new Error('Should include react tag');
    }
    if (!criteria.tags.includes('typescript')) {
      throw new Error('Should include typescript tag');
    }
  });

  // Cleanup temp directory
  try {
    rmSync(testDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }

  // ===========================================================================
  // SkillGraphServer Tests
  // ===========================================================================

  section('SkillGraphServer - setLoadout()');

  await test('sets loadout from criteria', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['testing'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['security'] }));

    const server = new SkillGraphServer(storage);
    const state = await server.setLoadout({ tags: ['testing'] });

    if (state.available.size !== 1) {
      throw new Error(`Expected 1 skill, got ${state.available.size}`);
    }
    if (!state.available.has('skill-1')) {
      throw new Error('Expected skill-1 to be available');
    }
  });

  await test('sets loadout for task description', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);
    const state = await server.setLoadoutForTask('test task');

    if (state.source.type !== 'task') {
      throw new Error(`Expected task source, got ${state.source.type}`);
    }
    if (state.source.taskDescription !== 'test task') {
      throw new Error('Task description not stored');
    }
  });

  await test('sets loadout from profile', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, {
      profiles: {
        'security-review': { tags: ['security'] },
      },
    });

    const state = await server.setLoadoutFromProfile('security-review');

    if (state.available.size !== 1) {
      throw new Error(`Expected 1 skill, got ${state.available.size}`);
    }
    if (state.source.profileName !== 'security-review') {
      throw new Error('Profile name not stored');
    }
  });

  await test('throws error for unknown profile', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const server = new SkillGraphServer(storage);

    try {
      await server.setLoadoutFromProfile('unknown');
      throw new Error('Should have thrown');
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes('Profile not found')) {
        throw err;
      }
    }
  });

  section('SkillGraphServer - addSkills() and removeSkills()');

  await test('adds skills to loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2' }));

    const server = new SkillGraphServer(storage);
    await server.setLoadout({});

    await server.addSkills(['skill-1', 'skill-2']);
    const state = server.getState();

    if (state.available.size !== 2) {
      throw new Error(`Expected 2 skills, got ${state.available.size}`);
    }
  });

  await test('removes skills from loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2' }));

    const server = new SkillGraphServer(storage);
    await server.setLoadout({});
    await server.addSkills(['skill-1', 'skill-2']);

    server.removeSkills(['skill-1']);
    const state = server.getState();

    if (state.available.size !== 1) {
      throw new Error(`Expected 1 skill, got ${state.available.size}`);
    }
    if (state.available.has('skill-1')) {
      throw new Error('skill-1 should have been removed');
    }
  });

  section('SkillGraphServer - expansion management');

  await test('expands and collapses skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.addSkills(['skill-1']);

    server.expandSkill('skill-1');
    let state = server.getState();
    if (!state.expanded.has('skill-1')) {
      throw new Error('skill-1 should be expanded');
    }

    server.collapseSkill('skill-1');
    state = server.getState();
    if (state.expanded.has('skill-1')) {
      throw new Error('skill-1 should be collapsed');
    }
  });

  await test('respects maxExpanded limit', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    for (let i = 0; i < 5; i++) {
      await storage.saveSkill(createTestSkill({ id: `skill-${i}` }));
    }

    const server = new SkillGraphServer(storage, {
      maxExpanded: 2,
      autoExpandRelated: false,
    });
    await server.addSkills(['skill-0', 'skill-1', 'skill-2', 'skill-3', 'skill-4']);

    server.expandSkill('skill-0');
    server.expandSkill('skill-1');
    server.expandSkill('skill-2'); // Should evict skill-0

    const state = server.getState();
    if (state.expanded.size > 2) {
      throw new Error(`Expected max 2 expanded, got ${state.expanded.size}`);
    }
  });

  section('SkillGraphServer - pending approval');

  await test('adds to pending when requireApproval is true', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { requireApproval: true });

    const result = await server.agentRequestSkills(['skill-1']);

    if (result.pending.length !== 1) {
      throw new Error('Should add to pending');
    }

    const state = server.getState();
    if (!state.pending.has('skill-1')) {
      throw new Error('skill-1 should be pending');
    }
    if (state.available.has('skill-1')) {
      throw new Error('skill-1 should not be in available yet');
    }
  });

  await test('approves pending skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { requireApproval: true });
    await server.agentRequestSkills(['skill-1']);

    await server.approvePending(['skill-1']);
    const state = server.getState();

    if (!state.available.has('skill-1')) {
      throw new Error('skill-1 should be in available after approval');
    }
    if (state.pending.has('skill-1')) {
      throw new Error('skill-1 should not be pending after approval');
    }
  });

  await test('denies pending skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { requireApproval: true });
    await server.agentRequestSkills(['skill-1']);

    server.denyPending(['skill-1']);
    const state = server.getState();

    if (state.pending.has('skill-1')) {
      throw new Error('skill-1 should not be pending after denial');
    }
    if (state.available.has('skill-1')) {
      throw new Error('skill-1 should not be available after denial');
    }
  });

  section('SkillGraphServer - agent permissions');

  await test('blocks agent modifications when agentCanModify is false', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { agentCanModify: false });

    const result = await server.agentRequestSkills(['skill-1']);

    if (result.added.length !== 0 || result.pending.length !== 0) {
      throw new Error('Should block agent modifications');
    }
  });

  await test('blocks agent setLoadout when agentCanSetLoadout is false', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, { agentCanSetLoadout: false });

    const result = await server.agentSetLoadout({ tags: ['testing'] });

    if (result !== null) {
      throw new Error('Should block agent setLoadout');
    }
  });

  await test('allows agent setLoadout when agentCanSetLoadout is true', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, { agentCanSetLoadout: true });

    const result = await server.agentSetLoadout({ tags: ['testing'] });

    if (result === null) {
      throw new Error('Should allow agent setLoadout');
    }
  });

  section('SkillGraphServer - agent search and list');

  await test('agent searches skills by name', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'security-review', name: 'Security Review' }));
    await storage.saveSkill(createTestSkill({ id: 'testing-skill', name: 'Test Runner' }));
    await storage.saveSkill(createTestSkill({ id: 'docker-skill', name: 'Docker Setup' }));

    const server = new SkillGraphServer(storage);

    const results = await server.agentSearchSkills('security');

    if (results.length !== 1) {
      throw new Error(`Expected 1 result, got ${results.length}`);
    }
    if (results[0].id !== 'security-review') {
      throw new Error(`Expected security-review, got ${results[0].id}`);
    }
  });

  await test('agent searches skills by tags', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Security Skill', description: 'Security vulnerability scanning', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', name: 'Testing Skill', description: 'Automated testing patterns', tags: ['testing'] }));

    const server = new SkillGraphServer(storage);

    const results = await server.agentSearchSkills('testing');

    if (results.length === 0) {
      throw new Error('Expected at least 1 result');
    }
    if (results[0].id !== 'skill-2') {
      throw new Error(`Expected skill-2 ranked first, got ${results[0].id}`);
    }
  });

  await test('agent search respects limit', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    for (let i = 0; i < 10; i++) {
      await storage.saveSkill(createTestSkill({ id: `test-skill-${i}`, name: `Test Skill ${i}` }));
    }

    const server = new SkillGraphServer(storage);

    const results = await server.agentSearchSkills('test', 3);

    if (results.length !== 3) {
      throw new Error(`Expected 3 results, got ${results.length}`);
    }
  });

  await test('agent expands skill and returns it', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.addSkills(['skill-1']);

    const skill = server.agentExpandSkill('skill-1');

    if (skill === null) {
      throw new Error('Should return the skill');
    }
    if (skill.id !== 'skill-1') {
      throw new Error(`Expected skill-1, got ${skill.id}`);
    }

    const state = server.getState();
    if (!state.expanded.has('skill-1')) {
      throw new Error('skill-1 should be expanded');
    }
  });

  await test('agent expand returns null for skill not in loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);
    // Don't add skill-1 to loadout

    const skill = server.agentExpandSkill('skill-1');

    if (skill !== null) {
      throw new Error('Should return null for skill not in loadout');
    }
  });

  await test('agent collapses skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.addSkills(['skill-1']);
    server.expandSkill('skill-1');

    const result = server.agentCollapseSkill('skill-1');

    if (!result) {
      throw new Error('Should return true');
    }

    const state = server.getState();
    if (state.expanded.has('skill-1')) {
      throw new Error('skill-1 should be collapsed');
    }
  });

  await test('agent lists loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, {
      profiles: { 'test-profile': { tags: ['testing'] } },
      requireApproval: true,
    });
    await server.addSkills(['skill-1']);
    await server.agentRequestSkills(['skill-2']); // Add to pending

    const view = server.agentListLoadout();

    if (view.available.length !== 1) {
      throw new Error(`Expected 1 available, got ${view.available.length}`);
    }
    if (view.available[0].id !== 'skill-1') {
      throw new Error(`Expected skill-1, got ${view.available[0].id}`);
    }
    if (view.pending.length !== 1) {
      throw new Error(`Expected 1 pending, got ${view.pending.length}`);
    }
    if (!view.profiles.includes('test-profile')) {
      throw new Error('Should include test-profile');
    }
  });

  section('SkillGraphServer - events');

  await test('emits loadout:changed event', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);

    const events: ServingEvent[] = [];
    server.on((e) => events.push(e));

    await server.setLoadout({});

    const loadoutChangedEvents = events.filter((e) => e.type === 'loadout:changed');
    if (loadoutChangedEvents.length === 0) {
      throw new Error('Should emit loadout:changed event');
    }
  });

  await test('emits skill:expanded event', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.addSkills(['skill-1']);

    const events: ServingEvent[] = [];
    server.on((e) => events.push(e));

    server.expandSkill('skill-1');

    const expandedEvents = events.filter(
      (e) => e.type === 'skill:expanded' && e.skillId === 'skill-1'
    );
    if (expandedEvents.length === 0) {
      throw new Error('Should emit skill:expanded event');
    }
  });

  await test('unsubscribe works', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);

    let eventCount = 0;
    const unsubscribe = server.on(() => eventCount++);

    await server.setLoadout({});
    if (eventCount === 0) {
      throw new Error('Should receive events before unsubscribe');
    }

    const countBefore = eventCount;
    unsubscribe();
    await server.setLoadout({});

    if (eventCount !== countBefore) {
      throw new Error('Should not receive events after unsubscribe');
    }
  });

  section('SkillGraphServer - rendering');

  await test('renders system prompt as XML by default', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill' }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const output = await server.renderSystemPrompt();

    if (!output.includes('<skills_system>')) {
      throw new Error('Should render XML format');
    }
    if (!output.includes('Test Skill')) {
      throw new Error('Should include skill name');
    }
  });

  await test('renders markdown when configured', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill' }));

    const server = new SkillGraphServer(storage, { outputFormat: 'markdown' });
    await server.addSkills(['skill-1']);

    const output = await server.renderSystemPrompt();

    if (!output.includes('# Current Skill Loadout')) {
      throw new Error('Should render markdown format');
    }
  });

  await test('estimates tokens for current loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      description: 'A test skill with some content',
    }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const tokens = server.estimateTokens();

    if (tokens < 50) {
      throw new Error(`Expected more tokens, got ${tokens}`);
    }
  });

  section('SkillGraphServer - profiles');

  await test('returns available profile names', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage, {
      profiles: {
        'my-security': { tags: ['security'] },
        'my-testing': { tags: ['testing'] },
      },
    });

    const profiles = server.getProfiles();

    // Should include built-in profiles + custom profiles
    if (profiles.length < 10) {
      throw new Error(`Expected at least 10 profiles (8 built-in + 2 custom), got ${profiles.length}`);
    }
    if (!profiles.includes('my-security') || !profiles.includes('my-testing')) {
      throw new Error('Missing custom profiles');
    }
    if (!profiles.includes('security') || !profiles.includes('debugging')) {
      throw new Error('Missing built-in profiles');
    }
  });

  await test('adds profile at runtime', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['new'] }));

    const server = new SkillGraphServer(storage);
    server.addProfile('new-profile', { tags: ['new'] });

    const profiles = server.getProfiles();
    if (!profiles.includes('new-profile')) {
      throw new Error('New profile should be added');
    }

    const state = await server.setLoadoutFromProfile('new-profile');
    if (state.available.size !== 1) {
      throw new Error('Should use new profile');
    }
  });

  // ===========================================================================
  // Built-in Profiles Tests
  // ===========================================================================

  section('Built-in Profiles');

  await test('builtInProfiles contains expected profiles', async () => {
    const expectedProfiles = [
      'code-review',
      'implementation',
      'debugging',
      'security',
      'testing',
      'refactoring',
      'documentation',
      'devops',
    ];

    for (const name of expectedProfiles) {
      if (!builtInProfiles[name]) {
        throw new Error(`Missing built-in profile: ${name}`);
      }
    }
  });

  await test('listBuiltInProfiles returns all profile names', async () => {
    const profiles = listBuiltInProfiles();

    if (profiles.length < 8) {
      throw new Error(`Expected at least 8 profiles, got ${profiles.length}`);
    }
    if (!profiles.includes('security')) {
      throw new Error('Should include security profile');
    }
    if (!profiles.includes('debugging')) {
      throw new Error('Should include debugging profile');
    }
  });

  await test('getBuiltInProfile returns profile or undefined', async () => {
    const security = getBuiltInProfile('security');
    if (!security) {
      throw new Error('Should return security profile');
    }
    if (!security.tags?.includes('security')) {
      throw new Error('Security profile should have security tag');
    }

    const unknown = getBuiltInProfile('unknown-profile');
    if (unknown !== undefined) {
      throw new Error('Should return undefined for unknown profile');
    }
  });

  await test('codeReviewProfile has correct configuration', async () => {
    if (!codeReviewProfile.tags?.includes('review')) {
      throw new Error('Should have review tag');
    }
    if (!codeReviewProfile.taskDescription) {
      throw new Error('Should have taskDescription');
    }
    if (codeReviewProfile.maxSkills !== 6) {
      throw new Error(`Expected maxSkills 6, got ${codeReviewProfile.maxSkills}`);
    }
  });

  await test('securityProfile filters on tagsAll: ["security"]', async () => {
    if (!securityProfile.tagsAll?.includes('security')) {
      throw new Error('Should have security in tagsAll');
    }
  });

  await test('SkillGraphServer includes built-in profiles by default', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const profiles = server.getProfiles();

    if (!profiles.includes('security')) {
      throw new Error('Should include built-in security profile');
    }
    if (!profiles.includes('code-review')) {
      throw new Error('Should include built-in code-review profile');
    }
    if (!profiles.includes('debugging')) {
      throw new Error('Should include built-in debugging profile');
    }
  });

  await test('user profiles override built-in profiles', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'custom-skill', tags: ['custom'] }));

    // Override the security profile with custom criteria
    const server = new SkillGraphServer(storage, {
      profiles: {
        'security': { tags: ['custom'], maxSkills: 1 },
      },
    });

    const state = await server.setLoadoutFromProfile('security');

    // Should use the custom override, not the built-in
    if (state.available.size !== 1) {
      throw new Error('Should use overridden profile');
    }
    if (!state.available.has('custom-skill')) {
      throw new Error('Should have custom-skill from overridden profile');
    }
  });

  await test('can use built-in profile to set loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['testing'] }));

    const server = new SkillGraphServer(storage);
    const state = await server.setLoadoutFromProfile('security');

    // Should filter to security-tagged skills
    if (!state.available.has('skill-1')) {
      throw new Error('Should include security-tagged skill');
    }
  });

  // ===========================================================================
  // Additional Serving Layer Tests
  // ===========================================================================

  section('Additional Serving Layer Tests');

  await test('profile switching mid-workflow', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'security-skill', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'testing-skill', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, {
      profiles: {
        'security-mode': { tags: ['security'] },
        'testing-mode': { tags: ['testing'] },
      },
    });

    // Start with security profile
    await server.setLoadoutFromProfile('security-mode');
    let state = server.getState();
    if (!state.available.has('security-skill')) throw new Error('Should have security skill');
    if (state.available.has('testing-skill')) throw new Error('Should not have testing skill');

    // Switch to testing profile
    await server.agentSwitchProfile('testing-mode');
    state = server.getState();
    if (state.available.has('security-skill')) throw new Error('Should not have security skill');
    if (!state.available.has('testing-skill')) throw new Error('Should have testing skill');
  });

  await test('orchestrator setLoadout → agent expands → orchestrator changes loadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', tags: ['a'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', tags: ['b'] }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });

    // Orchestrator sets initial loadout
    await server.setLoadout({ tags: ['a'] });
    let state = server.getState();
    if (!state.available.has('skill-1')) throw new Error('Should have skill-1');

    // Agent expands skill
    server.expandSkill('skill-1');
    if (!state.expanded.has('skill-1')) throw new Error('Should expand skill-1');

    // Orchestrator changes loadout - expanded state should reset
    await server.setLoadout({ tags: ['b'] });
    state = server.getState();
    if (state.available.has('skill-1')) throw new Error('skill-1 should be gone');
    if (!state.available.has('skill-2')) throw new Error('Should have skill-2');
    if (state.expanded.has('skill-1')) throw new Error('Expansion should be cleared');
  });

  await test('handles empty loadout rendering', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);

    // Render empty loadout
    const xml = await server.renderSystemPrompt();
    if (!xml.includes('<skills_system>')) throw new Error('Should render valid XML');
  });

  await test('handles circular skill dependencies', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-a',
      relationships: [{ targetSkillId: 'skill-b', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-b',
      relationships: [{ targetSkillId: 'skill-c', type: 'depends_on', confidence: 1 }],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-c',
      relationships: [{ targetSkillId: 'skill-a', type: 'depends_on', confidence: 1 }],
    }));

    const compiler = new LoadoutCompiler(storage);
    // Should not infinite loop
    const result = await compiler.compile({
      rootSkills: ['skill-a'],
      includeDependencies: true,
      depth: 10,
    });

    // Should include all 3 skills without hanging
    if (result.length !== 3) throw new Error(`Expected 3 skills, got ${result.length}`);
  });

  await test('handles maxExpanded with eviction strategies', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    for (let i = 0; i < 5; i++) {
      await storage.saveSkill(createTestSkill({ id: `skill-${i}` }));
    }

    // Test LRU eviction
    const server = new SkillGraphServer(storage, {
      maxExpanded: 3,
      evictionStrategy: 'lru',
      autoExpandRelated: false,
    });
    await server.addSkills(['skill-0', 'skill-1', 'skill-2', 'skill-3', 'skill-4']);

    // Expand 0, 1, 2
    server.expandSkill('skill-0');
    server.expandSkill('skill-1');
    server.expandSkill('skill-2');

    // Expand skill-3, should evict skill-0 (LRU — least recently expanded)
    server.expandSkill('skill-3');

    const state = server.getState();
    if (state.expanded.has('skill-0')) throw new Error('skill-0 should be evicted (LRU)');
    if (state.expanded.size > 3) throw new Error('Should respect maxExpanded');
  });

  await test('priority eviction removes skill without expansionGroup first', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'high-priority',
      serving: { expansionGroup: 'core' },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'low-priority',
    }));
    await storage.saveSkill(createTestSkill({
      id: 'also-high',
      serving: { expansionGroup: 'core' },
    }));
    await storage.saveSkill(createTestSkill({ id: 'newcomer' }));

    const server = new SkillGraphServer(storage, {
      maxExpanded: 2,
      evictionStrategy: 'priority',
      autoExpandRelated: false,
    });
    await server.addSkills(['high-priority', 'low-priority', 'also-high', 'newcomer']);

    server.expandSkill('high-priority');
    server.expandSkill('low-priority');

    // Expanding newcomer should evict low-priority (no expansionGroup = priority 0)
    server.expandSkill('newcomer');

    const state = server.getState();
    if (state.expanded.has('low-priority')) {
      throw new Error('low-priority should be evicted (no expansionGroup)');
    }
    if (!state.expanded.has('high-priority')) {
      throw new Error('high-priority should survive eviction');
    }
    if (state.expanded.size > 2) throw new Error('Should respect maxExpanded');
  });

  await test('manual eviction prevents auto-eviction', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    for (let i = 0; i < 4; i++) {
      await storage.saveSkill(createTestSkill({ id: `skill-${i}` }));
    }

    const server = new SkillGraphServer(storage, {
      maxExpanded: 2,
      evictionStrategy: 'manual',
      autoExpandRelated: false,
    });
    await server.addSkills(['skill-0', 'skill-1', 'skill-2', 'skill-3']);

    server.expandSkill('skill-0');
    server.expandSkill('skill-1');

    // With manual strategy, expanding a third adds it without evicting existing ones
    server.expandSkill('skill-2');

    const state = server.getState();
    if (!state.expanded.has('skill-0') || !state.expanded.has('skill-1')) {
      throw new Error('Original skills should remain expanded with manual strategy');
    }
    if (!state.expanded.has('skill-2')) {
      throw new Error('New skill should be expanded (manual strategy allows overflow)');
    }

    // Manual collapse reduces the count
    server.collapseSkill('skill-0');
    const after = server.getState();
    if (after.expanded.has('skill-0')) {
      throw new Error('skill-0 should be collapsed after manual collapse');
    }
    if (after.expanded.size !== 2) {
      throw new Error(`Expected 2 expanded after collapse, got ${after.expanded.size}`);
    }
  });

  await test('handles combined filter criteria (tags + tagsAll + author)', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-alice-both',
      tags: ['security', 'review'],
      author: 'alice',
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-bob-security',
      tags: ['security'],
      author: 'bob',
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-alice-security',
      tags: ['security'],
      author: 'alice',
    }));

    const compiler = new LoadoutCompiler(storage);
    const result = await compiler.compile({
      tags: ['security'],
      tagsAll: ['security', 'review'],
      author: 'alice',
    });

    // Only skill-alice-both has both tags AND alice as author
    if (result.length !== 1) throw new Error(`Expected 1 skill, got ${result.length}`);
    if (result[0].id !== 'skill-alice-both') throw new Error('Should be skill-alice-both');
  });

  await test('ViewRenderer escapes XML special characters', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      name: 'Test <Skill> & "More"',
      description: "Contains 'quotes' and <tags>",
    }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const xml = await server.renderSystemPrompt();

    // Should escape special characters
    if (xml.includes('<Skill>') && !xml.includes('&lt;Skill&gt;')) {
      throw new Error('Should escape < and >');
    }
    if (xml.includes('"More"') && !xml.includes('&quot;More&quot;')) {
      throw new Error('Should escape quotes');
    }
  });

  await test('handles large loadout (50+ skills)', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    for (let i = 0; i < 50; i++) {
      await storage.saveSkill(createTestSkill({
        id: `skill-${i}`,
        tags: ['large-test'],
      }));
    }

    const compiler = new LoadoutCompiler(storage);
    const result = await compiler.compile({
      tags: ['large-test'],
      maxSkills: 25,
    });

    if (result.length !== 25) throw new Error(`Expected 25 skills, got ${result.length}`);
  });

  await test('event emission order is correct', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });

    const events: string[] = [];
    server.on((e) => events.push(e.type));

    await server.addSkills(['skill-1']);
    server.expandSkill('skill-1');
    server.collapseSkill('skill-1');

    // Verify event order
    if (events[0] !== 'loadout:changed') throw new Error('First event should be loadout:changed');
    if (events[1] !== 'skill:expanded') throw new Error('Second event should be skill:expanded');
    if (events[2] !== 'skill:collapsed') throw new Error('Third event should be skill:collapsed');
  });

  // ===========================================================================
  // Summary
  // ===========================================================================

  console.log('\n========================================');
  console.log(`${passed} passed, ${failed} failed`);
  console.log('========================================');
  return failed > 0 ? 1 : 0;
}

describe('Serving', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
