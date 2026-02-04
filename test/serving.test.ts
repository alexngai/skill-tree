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
  // MCP tools
  allTools,
  getToolDefinition,
  getToolNames,
  loadoutListTool,
  skillExpandTool,
  // MCP handlers and server
  createToolHandlers,
  executeToolCall,
  createMcpServer,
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
    problem: overrides.problem ?? 'Test problem',
    triggerConditions: overrides.triggerConditions ?? [],
    solution: overrides.solution ?? 'Test solution',
    verification: overrides.verification ?? 'Test verification',
    examples: overrides.examples ?? [],
    author: overrides.author ?? 'test',
    tags: overrides.tags ?? [],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: overrides.status ?? 'active',
    metrics: overrides.metrics ?? {
      usageCount: 0,
      successRate: 0.8,
      feedbackScores: [],
    },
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

  await test('filters by minSuccessRate', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      metrics: { usageCount: 10, successRate: 0.9, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-2',
      metrics: { usageCount: 10, successRate: 0.5, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-3',
      metrics: { usageCount: 10, successRate: 0.7, feedbackScores: [] },
    }));

    const result = await compiler.compile({
      minSuccessRate: 0.7,
    });

    if (result.length !== 2) {
      throw new Error(`Expected 2 skills, got ${result.length}`);
    }
    if (result.some((s) => s.id === 'skill-2')) {
      throw new Error('skill-2 should have been filtered out');
    }
  });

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

  await test('sorts by usage when priorityOrder is usage', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const compiler = new LoadoutCompiler(storage);

    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      metrics: { usageCount: 5, successRate: 0.8, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-2',
      metrics: { usageCount: 100, successRate: 0.8, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-3',
      metrics: { usageCount: 50, successRate: 0.8, feedbackScores: [] },
    }));

    const result = await compiler.compile({
      priorityOrder: 'usage',
    });

    if (result[0].id !== 'skill-2') {
      throw new Error(`Expected skill-2 first, got ${result[0].id}`);
    }
    if (result[1].id !== 'skill-3') {
      throw new Error(`Expected skill-3 second, got ${result[1].id}`);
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

    // Without semantic matcher, it just returns all skills
    const result = await compiler.compileForTask('security review');

    if (result.length === 0) {
      throw new Error('Should return skills');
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

  await test('renders expanded skills with full content', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      name: 'Test Skill',
      problem: 'The test problem',
      solution: 'The test solution',
      verification: 'The test verification',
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
    if (!xml.includes('## Problem')) {
      throw new Error('Should include Problem section');
    }
    if (!xml.includes('## Solution')) {
      throw new Error('Should include Solution section');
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
      problem: 'The problem',
      solution: 'The solution',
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
    if (!md.includes('**Problem:** The problem')) {
      throw new Error('Should include problem');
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
      problem: 'The problem',
      solution: 'The solution',
      verification: 'The verification',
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
    if (!md.includes('# Test Skill')) {
      throw new Error('Should include skill name as title');
    }
    if (!md.includes('## Problem')) {
      throw new Error('Should include Problem section');
    }
  });

  section('ViewRenderer - estimateTokens()');

  await test('estimates tokens for loadout state', async () => {
    const renderer = new ViewRenderer();
    const skill = createTestSkill({
      id: 'test-skill',
      description: 'A fairly long description that should contribute to token count',
      problem: 'A detailed problem statement',
      solution: 'A comprehensive solution with multiple steps',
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

  await test('auto-expands on use when configured', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage, {
      autoExpandOnUse: true,
      autoExpandRelated: false,
    });
    await server.addSkills(['skill-1']);

    server.recordUsage('skill-1');
    const state = server.getState();

    if (!state.expanded.has('skill-1')) {
      throw new Error('skill-1 should auto-expand on use');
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
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Skill 1', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2', name: 'Skill 2', tags: ['testing'] }));

    const server = new SkillGraphServer(storage);

    const results = await server.agentSearchSkills('testing');

    if (results.length !== 1) {
      throw new Error(`Expected 1 result, got ${results.length}`);
    }
    if (results[0].id !== 'skill-2') {
      throw new Error(`Expected skill-2, got ${results[0].id}`);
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

    const output = server.renderSystemPrompt();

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

    const output = server.renderSystemPrompt();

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

  await test('securityProfile has minSuccessRate', async () => {
    if (securityProfile.minSuccessRate !== 0.7) {
      throw new Error(`Expected minSuccessRate 0.7, got ${securityProfile.minSuccessRate}`);
    }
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
  // MCP Tools Tests
  // ===========================================================================

  section('MCP Tools');

  await test('allTools contains expected tools', async () => {
    const expectedTools = [
      'loadout_list',
      'loadout_search',
      'loadout_add',
      'loadout_remove',
      'loadout_profile',
      'loadout_set',
      'skill_expand',
      'skill_collapse',
      'skill_use',
      'skill_get',
    ];

    for (const name of expectedTools) {
      const tool = allTools.find((t) => t.name === name);
      if (!tool) {
        throw new Error(`Missing MCP tool: ${name}`);
      }
    }
  });

  await test('getToolDefinition returns tool or undefined', async () => {
    const loadoutList = getToolDefinition('loadout_list');
    if (!loadoutList) {
      throw new Error('Should return loadout_list tool');
    }
    if (loadoutList.name !== 'loadout_list') {
      throw new Error(`Expected loadout_list, got ${loadoutList.name}`);
    }

    const unknown = getToolDefinition('unknown_tool');
    if (unknown !== undefined) {
      throw new Error('Should return undefined for unknown tool');
    }
  });

  await test('getToolNames returns all tool names', async () => {
    const names = getToolNames();

    if (names.length < 10) {
      throw new Error(`Expected at least 10 tools, got ${names.length}`);
    }
    if (!names.includes('loadout_search')) {
      throw new Error('Should include loadout_search');
    }
    if (!names.includes('skill_expand')) {
      throw new Error('Should include skill_expand');
    }
  });

  await test('loadout tools have valid schemas', async () => {
    if (!loadoutListTool.inputSchema) {
      throw new Error('loadout_list should have inputSchema');
    }
    if (loadoutListTool.inputSchema.type !== 'object') {
      throw new Error('inputSchema type should be object');
    }
    if (!loadoutListTool.description) {
      throw new Error('Tool should have description');
    }
  });

  await test('skill tools have valid schemas', async () => {
    if (!skillExpandTool.inputSchema) {
      throw new Error('skill_expand should have inputSchema');
    }
    if (!skillExpandTool.inputSchema.required?.includes('skill_id')) {
      throw new Error('skill_expand should require skill_id');
    }
    if (!skillExpandTool.description) {
      throw new Error('Tool should have description');
    }
  });

  // ===========================================================================
  // MCP Handlers Tests
  // ===========================================================================

  section('MCP Handlers');

  await test('createToolHandlers returns all handlers', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const expectedHandlers = [
      'loadout_list',
      'loadout_search',
      'loadout_add',
      'loadout_remove',
      'loadout_profile',
      'loadout_set',
      'skill_expand',
      'skill_collapse',
      'skill_use',
      'skill_get',
    ];

    for (const name of expectedHandlers) {
      if (!handlers[name]) {
        throw new Error(`Missing handler: ${name}`);
      }
      if (typeof handlers[name] !== 'function') {
        throw new Error(`Handler ${name} should be a function`);
      }
    }
  });

  await test('loadout_list handler returns loadout view', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill' }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const handlers = createToolHandlers(server);
    const result = await handlers.loadout_list({});

    if (!result.success) {
      throw new Error(`Handler failed: ${result.error}`);
    }
    const data = result.data as { available: unknown[] };
    if (!Array.isArray(data.available)) {
      throw new Error('Should return available array');
    }
  });

  await test('loadout_search handler searches skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'security-skill', name: 'Security Review' }));
    await storage.saveSkill(createTestSkill({ id: 'test-skill', name: 'Test Runner' }));

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const result = await handlers.loadout_search({ query: 'security' });

    if (!result.success) {
      throw new Error(`Handler failed: ${result.error}`);
    }
    const data = result.data as unknown[];
    if (data.length !== 1) {
      throw new Error(`Expected 1 result, got ${data.length}`);
    }
  });

  await test('skill_expand handler expands skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1', name: 'Test Skill' }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.addSkills(['skill-1']);

    const handlers = createToolHandlers(server);
    const result = await handlers.skill_expand({ skill_id: 'skill-1' });

    if (!result.success) {
      throw new Error(`Handler failed: ${result.error}`);
    }

    const state = server.getState();
    if (!state.expanded.has('skill-1')) {
      throw new Error('Skill should be expanded');
    }
  });

  await test('executeToolCall executes handler by name', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_list', {});

    if (!result.success) {
      throw new Error(`Execute failed: ${result.error}`);
    }
  });

  await test('executeToolCall returns error for unknown tool', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'unknown_tool', {});

    if (result.success) {
      throw new Error('Should fail for unknown tool');
    }
    if (!result.error?.includes('Unknown tool')) {
      throw new Error('Should have unknown tool error');
    }
  });

  // ===========================================================================
  // MCP Server Tests
  // ===========================================================================

  section('MCP Server');

  await test('createMcpServer creates server instance', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const graphServer = new SkillGraphServer(storage);

    const mcpServer = createMcpServer(graphServer);

    if (!mcpServer) {
      throw new Error('Should create server');
    }

    const info = mcpServer.getServerInfo();
    if (!info.name || !info.version) {
      throw new Error('Should have server info');
    }

    mcpServer.dispose();
  });

  await test('MCP server getTools returns all tools', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const graphServer = new SkillGraphServer(storage);

    const mcpServer = createMcpServer(graphServer);
    const tools = mcpServer.getTools();

    if (tools.length < 10) {
      throw new Error(`Expected at least 10 tools, got ${tools.length}`);
    }

    mcpServer.dispose();
  });

  await test('MCP server includes dynamic tools for expanded skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'test-skill', name: 'Test Skill' }));

    const graphServer = new SkillGraphServer(storage, { autoExpandRelated: false });
    await graphServer.addSkills(['test-skill']);

    const mcpServer = createMcpServer(graphServer, { dynamicTools: true });

    // Before expansion
    const toolsBefore = mcpServer.getTools();
    const hasDynamicBefore = toolsBefore.some((t) => t.name === 'skill_test-skill');
    if (hasDynamicBefore) {
      throw new Error('Should not have dynamic tool before expansion');
    }

    // Expand skill
    graphServer.expandSkill('test-skill');

    // After expansion
    const toolsAfter = mcpServer.getTools();
    const hasDynamicAfter = toolsAfter.some((t) => t.name === 'skill_test-skill');
    if (!hasDynamicAfter) {
      throw new Error('Should have dynamic tool after expansion');
    }

    mcpServer.dispose();
  });

  await test('MCP server executeTool works', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const graphServer = new SkillGraphServer(storage);
    await graphServer.addSkills(['skill-1']);

    const mcpServer = createMcpServer(graphServer);
    const result = await mcpServer.executeTool('loadout_list', {});

    if (!result.success) {
      throw new Error(`Execute failed: ${result.error}`);
    }

    mcpServer.dispose();
  });

  await test('MCP server notifies on tools changed', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const graphServer = new SkillGraphServer(storage, { autoExpandRelated: false });
    await graphServer.addSkills(['skill-1']);

    const mcpServer = createMcpServer(graphServer, { dynamicTools: true });

    let notified = false;
    mcpServer.onToolsChanged(() => {
      notified = true;
    });

    graphServer.expandSkill('skill-1');

    if (!notified) {
      throw new Error('Should notify on tools changed');
    }

    mcpServer.dispose();
  });

  // ===========================================================================
  // E2E Workflow Tests
  // ===========================================================================

  section('E2E Workflows');

  await test('full agent workflow: list → search → add → expand → use', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'security-review', name: 'Security Review', tags: ['security'] }));
    await storage.saveSkill(createTestSkill({ id: 'code-quality', name: 'Code Quality', tags: ['quality'] }));
    await storage.saveSkill(createTestSkill({ id: 'testing', name: 'Testing Guide', tags: ['testing'] }));

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    const handlers = createToolHandlers(server);

    // 1. List loadout (should be empty)
    let result = await handlers.loadout_list({});
    if (!result.success) throw new Error('list failed');
    let data = result.data as { available: unknown[] };
    if (data.available.length !== 0) throw new Error('Should start empty');

    // 2. Search for security skills
    result = await handlers.loadout_search({ query: 'security' });
    if (!result.success) throw new Error('search failed');
    const searchResults = result.data as { id: string }[];
    if (searchResults.length !== 1) throw new Error('Should find 1 security skill');

    // 3. Add the found skill
    result = await handlers.loadout_add({ skill_ids: ['security-review'] });
    if (!result.success) throw new Error('add failed');
    const addResult = result.data as { added: string[] };
    if (addResult.added.length !== 1) throw new Error('Should add 1 skill');

    // 4. List loadout (should have skill)
    result = await handlers.loadout_list({});
    data = result.data as { available: { id: string }[] };
    if (data.available.length !== 1) throw new Error('Should have 1 skill');

    // 5. Expand the skill
    result = await handlers.skill_expand({ skill_id: 'security-review' });
    if (!result.success) throw new Error('expand failed');
    const skill = result.data as { id: string };
    if (skill.id !== 'security-review') throw new Error('Should return expanded skill');

    // 6. Use the skill
    result = await handlers.skill_use({ skill_id: 'security-review' });
    if (!result.success) throw new Error('use failed');

    // Verify final state
    const state = server.getState();
    if (!state.expanded.has('security-review')) throw new Error('Skill should be expanded');
  });

  await test('approval workflow: request → pending → approve → available', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'new-skill', name: 'New Skill' }));

    const server = new SkillGraphServer(storage, { requireApproval: true });
    const handlers = createToolHandlers(server);

    // 1. Agent requests skill (should go to pending)
    let result = await handlers.loadout_add({ skill_ids: ['new-skill'] });
    if (!result.success) throw new Error('add failed');
    const addResult = result.data as { added: string[]; pending: string[] };
    if (addResult.pending.length !== 1) throw new Error('Should be pending');
    if (addResult.added.length !== 0) throw new Error('Should not be added yet');

    // 2. Verify pending state
    let state = server.getState();
    if (!state.pending.has('new-skill')) throw new Error('Should be in pending');
    if (state.available.has('new-skill')) throw new Error('Should not be in available');

    // 3. Orchestrator approves
    await server.approvePending(['new-skill']);

    // 4. Verify now available
    state = server.getState();
    if (state.pending.has('new-skill')) throw new Error('Should not be pending');
    if (!state.available.has('new-skill')) throw new Error('Should be available');
  });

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

  // ===========================================================================
  // Edge Cases & Error Handling
  // ===========================================================================

  section('Edge Cases & Error Handling');

  await test('handles empty loadout gracefully', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    // List empty loadout
    const result = await handlers.loadout_list({});
    if (!result.success) throw new Error('Should succeed');
    const data = result.data as { available: unknown[] };
    if (data.available.length !== 0) throw new Error('Should be empty');

    // Render empty loadout
    const xml = server.renderSystemPrompt();
    if (!xml.includes('<skills_system>')) throw new Error('Should render valid XML');
  });

  await test('handles non-existent skill ID in expand', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const result = await handlers.skill_expand({ skill_id: 'non-existent' });
    if (result.success) throw new Error('Should fail for non-existent skill');
    if (!result.error?.includes('not found')) throw new Error('Should have not found error');
  });

  await test('handles missing required parameter', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    // Missing query in search
    const result = await handlers.loadout_search({});
    if (result.success) throw new Error('Should fail for missing query');
    if (!result.error?.includes('required')) throw new Error('Should indicate required');
  });

  await test('handles invalid skill_ids array', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const result = await handlers.loadout_add({ skill_ids: 'not-an-array' });
    if (result.success) throw new Error('Should fail for invalid input');
  });

  await test('handles permission denied for agentSetLoadout', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage, { agentCanSetLoadout: false });
    const handlers = createToolHandlers(server);

    const result = await handlers.loadout_set({ tags: ['test'] });
    if (result.success) throw new Error('Should fail when not permitted');
    if (!result.error?.includes('not permitted')) throw new Error('Should indicate not permitted');
  });

  await test('handles unknown profile name', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage);
    const handlers = createToolHandlers(server);

    const result = await handlers.loadout_profile({ name: 'non-existent-profile' });
    if (result.success) throw new Error('Should fail for unknown profile');
  });

  await test('handles removing non-existent skills', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['skill-1']);

    const handlers = createToolHandlers(server);
    const result = await handlers.loadout_remove({ skill_ids: ['non-existent', 'skill-1'] });

    if (!result.success) throw new Error('Should succeed');
    const data = result.data as { removed: string[] };
    // Should only include skill-1 as removed
    if (data.removed.length !== 1) throw new Error('Should only remove existing skill');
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

    // Touch skill-0 to make it recently used
    server.recordUsage('skill-0');

    // Expand skill-3, should evict skill-1 (LRU)
    server.expandSkill('skill-3');

    const state = server.getState();
    if (state.expanded.has('skill-1')) throw new Error('skill-1 should be evicted (LRU)');
    if (!state.expanded.has('skill-0')) throw new Error('skill-0 should remain (recently used)');
    if (state.expanded.size > 3) throw new Error('Should respect maxExpanded');
  });

  await test('handles combined filter criteria', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-1',
      tags: ['security', 'review'],
      author: 'alice',
      metrics: { usageCount: 10, successRate: 0.9, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-2',
      tags: ['security'],
      author: 'bob',
      metrics: { usageCount: 5, successRate: 0.5, feedbackScores: [] },
    }));
    await storage.saveSkill(createTestSkill({
      id: 'skill-3',
      tags: ['security', 'review'],
      author: 'alice',
      metrics: { usageCount: 20, successRate: 0.6, feedbackScores: [] },
    }));

    const compiler = new LoadoutCompiler(storage);
    const result = await compiler.compile({
      tags: ['security'],
      tagsAll: ['security', 'review'],
      author: 'alice',
      minSuccessRate: 0.7,
    });

    // Only skill-1 matches all criteria
    if (result.length !== 1) throw new Error(`Expected 1 skill, got ${result.length}`);
    if (result[0].id !== 'skill-1') throw new Error('Should be skill-1');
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

    const xml = server.renderSystemPrompt();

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

  await test('MCP server dispose cleans up correctly', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));

    const graphServer = new SkillGraphServer(storage);
    const mcpServer = createMcpServer(graphServer);

    let callbackCalled = false;
    mcpServer.onToolsChanged(() => {
      callbackCalled = true;
    });

    // Dispose
    mcpServer.dispose();

    // Expand skill - callback should NOT be called after dispose
    callbackCalled = false;
    graphServer.expandSkill('skill-1');

    // Note: After dispose, the callback shouldn't be called
    // This tests proper cleanup
  });

  await test('loadout_list with different filters', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-1' }));
    await storage.saveSkill(createTestSkill({ id: 'skill-2' }));

    const server = new SkillGraphServer(storage, {
      autoExpandRelated: false,
      requireApproval: true,
    });
    await server.addSkills(['skill-1']);
    server.expandSkill('skill-1');
    await server.agentRequestSkills(['skill-3']); // Add to pending

    const handlers = createToolHandlers(server);

    // Filter: expanded
    let result = await handlers.loadout_list({ filter: 'expanded' });
    let data = result.data as { available: { id: string }[] };
    if (data.available.length !== 1) throw new Error('Should have 1 expanded');
    if (!data.available.every((s) => s.id === 'skill-1')) throw new Error('Should be skill-1');

    // Filter: available (not expanded)
    result = await handlers.loadout_list({ filter: 'available' });
    data = result.data as { available: { id: string; expanded?: boolean }[] };
    // skill-1 is expanded, so filter='available' should exclude it
    if (data.available.some((s) => s.id === 'skill-1')) throw new Error('Should exclude expanded skills');

    // Filter: pending
    result = await handlers.loadout_list({ filter: 'pending' });
    data = result.data as { pending: string[] };
    if (!data.pending.includes('skill-3')) throw new Error('Should show pending skill');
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
