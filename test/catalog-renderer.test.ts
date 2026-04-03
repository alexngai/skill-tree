import { describe, it, expect } from 'vitest';

import {
  MemoryStorageAdapter,
  SkillGraphServer,
  CatalogRenderer,
  type Skill,
} from '../src/index.js';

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

function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id ?? `skill-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name: overrides.name ?? `Test Skill ${id}`,
    version: '1.0.0',
    description: overrides.description ?? 'A test skill',
    instructions: overrides.instructions ?? 'Test instructions',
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
  console.log('Catalog Renderer Tests');
  console.log('========================================');

  // ===========================================================================
  // CatalogRenderer - Tag-based fallback
  // ===========================================================================

  section('CatalogRenderer - renderOverview() with tags');

  await test('returns empty string when no skills exist', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const renderer = new CatalogRenderer(storage);

    const output = await renderer.renderOverview();
    if (output !== '') {
      throw new Error(`Expected empty string, got: ${output}`);
    }
  });

  await test('groups skills by primary tag', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill({ id: 'py-1', tags: ['python', 'testing'] }));
    await storage.saveSkill(createTestSkill({ id: 'py-2', tags: ['python', 'data'] }));
    await storage.saveSkill(createTestSkill({ id: 'py-3', tags: ['python'] }));
    await storage.saveSkill(createTestSkill({ id: 'ts-1', tags: ['typescript'] }));
    await storage.saveSkill(createTestSkill({ id: 'ts-2', tags: ['typescript'] }));
    await storage.saveSkill(createTestSkill({ id: 'go-1', tags: ['go'] }));

    const renderer = new CatalogRenderer(storage);
    const output = await renderer.renderOverview();

    if (!output.includes('<skill_catalog total="6">')) {
      throw new Error(`Expected total=6 in output: ${output}`);
    }
    if (!output.includes('path="python" count="3"')) {
      throw new Error(`Expected python count=3: ${output}`);
    }
    if (!output.includes('path="typescript" count="2"')) {
      throw new Error(`Expected typescript count=2: ${output}`);
    }
    if (!output.includes('path="go" count="1"')) {
      throw new Error(`Expected go count=1: ${output}`);
    }
    // Python should come first (highest count)
    const pythonIdx = output.indexOf('python');
    const tsIdx = output.indexOf('typescript');
    if (pythonIdx > tsIdx) {
      throw new Error('Expected python before typescript (sorted by count)');
    }
  });

  await test('respects maxCategoriesPerLevel', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    // Create skills with 5 different tags
    for (let i = 0; i < 5; i++) {
      await storage.saveSkill(createTestSkill({ id: `s-${i}`, tags: [`tag-${i}`] }));
    }

    const renderer = new CatalogRenderer(storage, { maxCategoriesPerLevel: 3 });
    const output = await renderer.renderOverview();

    const categoryCount = (output.match(/<category /g) || []).length;
    if (categoryCount > 3) {
      throw new Error(`Expected max 3 categories, got ${categoryCount}`);
    }
  });

  await test('includes usage instructions', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['testing'] }));

    const renderer = new CatalogRenderer(storage);
    const output = await renderer.renderOverview();

    if (!output.includes('skill_browse')) {
      throw new Error('Expected skill_browse usage instruction');
    }
    if (!output.includes('skill_search')) {
      throw new Error('Expected skill_search usage instruction');
    }
  });

  await test('puts untagged skills under "other"', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: [] }));

    const renderer = new CatalogRenderer(storage);
    const output = await renderer.renderOverview();

    if (!output.includes('path="other"')) {
      throw new Error('Expected "other" category for untagged skills');
    }
  });

  // ===========================================================================
  // CatalogRenderer - renderCategory() with tags
  // ===========================================================================

  section('CatalogRenderer - renderCategory() with tags');

  await test('renders skill summaries for a tag category', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill({
      id: 'py-fixtures',
      name: 'Pytest Fixtures',
      description: 'Reusable test fixtures with conftest.py patterns',
      tags: ['python', 'testing'],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'py-mock',
      name: 'Pytest Mocking',
      description: 'Mock patterns with unittest.mock',
      tags: ['python', 'testing'],
    }));
    await storage.saveSkill(createTestSkill({
      id: 'ts-1',
      tags: ['typescript'],
    }));

    const renderer = new CatalogRenderer(storage);
    const output = await renderer.renderCategory(['python']);

    if (!output.includes('id="py-fixtures"')) {
      throw new Error('Expected py-fixtures in output');
    }
    if (!output.includes('id="py-mock"')) {
      throw new Error('Expected py-mock in output');
    }
    if (output.includes('id="ts-1"')) {
      throw new Error('Should not include typescript skill');
    }
  });

  await test('respects maxSkillsAtLeaf', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    for (let i = 0; i < 10; i++) {
      await storage.saveSkill(createTestSkill({ id: `py-${i}`, tags: ['python'] }));
    }

    const renderer = new CatalogRenderer(storage, { maxSkillsAtLeaf: 3 });
    const output = await renderer.renderCategory(['python']);

    const skillCount = (output.match(/<skill id=/g) || []).length;
    if (skillCount > 3) {
      throw new Error(`Expected max 3 skills, got ${skillCount}`);
    }
    if (!output.includes('<more remaining="7">')) {
      throw new Error('Expected "more" indicator with remaining count');
    }
  });

  await test('truncates long descriptions', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const longDesc = 'A'.repeat(200);
    await storage.saveSkill(createTestSkill({ id: 's-1', description: longDesc, tags: ['test'] }));

    const renderer = new CatalogRenderer(storage, { maxSummaryLength: 50 });
    const output = await renderer.renderCategory(['test']);

    if (output.includes(longDesc)) {
      throw new Error('Expected description to be truncated');
    }
    if (!output.includes('...')) {
      throw new Error('Expected truncation ellipsis');
    }
  });

  await test('returns empty browse for unknown category', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const renderer = new CatalogRenderer(storage);
    const output = await renderer.renderCategory(['nonexistent']);

    if (!output.includes('count="0"')) {
      throw new Error('Expected count=0 for unknown category');
    }
  });

  await test('renderCategory with empty path returns overview', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const renderer = new CatalogRenderer(storage);
    const overview = await renderer.renderOverview();
    const category = await renderer.renderCategory([]);

    // Both should produce the overview
    if (!category.includes('<skill_catalog')) {
      throw new Error('Expected renderCategory([]) to return overview');
    }
  });

  // ===========================================================================
  // SkillGraphServer integration
  // ===========================================================================

  section('SkillGraphServer - catalog integration');

  await test('renderSystemPrompt includes catalog overview', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['s-1']);

    const prompt = await server.renderSystemPrompt();

    if (!prompt.includes('<skills_system>')) {
      throw new Error('Expected skills_system in prompt');
    }
    if (!prompt.includes('<skill_catalog')) {
      throw new Error('Expected skill_catalog in prompt');
    }
  });

  await test('renderSystemPrompt omits catalog when disabled', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const server = new SkillGraphServer(storage, { enableCatalog: false });
    await server.addSkills(['s-1']);

    const prompt = await server.renderSystemPrompt();

    if (prompt.includes('<skill_catalog')) {
      throw new Error('Expected no skill_catalog when catalog is disabled');
    }
  });

  await test('agentBrowseCatalog returns overview for no path', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const server = new SkillGraphServer(storage);
    const output = await server.agentBrowseCatalog();

    if (!output.includes('<skill_catalog')) {
      throw new Error('Expected skill_catalog in browse output');
    }
  });

  await test('agentBrowseCatalog returns category for path', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'py-1', tags: ['python'] }));
    await storage.saveSkill(createTestSkill({ id: 'ts-1', tags: ['typescript'] }));

    const server = new SkillGraphServer(storage);
    const output = await server.agentBrowseCatalog(['python']);

    if (!output.includes('id="py-1"')) {
      throw new Error('Expected py-1 in browse result');
    }
    if (output.includes('id="ts-1"')) {
      throw new Error('Should not include ts-1');
    }
  });

  await test('agentBrowseCatalog returns error when disabled', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const server = new SkillGraphServer(storage, { enableCatalog: false });
    const output = await server.agentBrowseCatalog();

    if (!output.includes('<error>')) {
      throw new Error('Expected error message when catalog disabled');
    }
  });

  await test('agentAddFromCatalog adds and expands skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'new-skill', tags: ['python'] }));

    const server = new SkillGraphServer(storage);
    const result = await server.agentAddFromCatalog('new-skill');

    if (!result.added) {
      throw new Error('Expected skill to be added');
    }
    if (!result.expanded) {
      throw new Error('Expected skill to be expanded');
    }

    const state = server.getState();
    if (!state.available.has('new-skill')) {
      throw new Error('Expected skill in available');
    }
    if (!state.expanded.has('new-skill')) {
      throw new Error('Expected skill in expanded');
    }
  });

  await test('agentAddFromCatalog expands already-loaded skill', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 's-1', tags: ['python'] }));

    const server = new SkillGraphServer(storage);
    await server.addSkills(['s-1']);

    const result = await server.agentAddFromCatalog('s-1');

    if (result.added) {
      throw new Error('Should not report as newly added');
    }
    if (!result.expanded) {
      throw new Error('Expected skill to be expanded');
    }
  });

  await test('agentAddFromCatalog respects requireApproval', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'new-skill', tags: ['python'] }));

    const server = new SkillGraphServer(storage, { requireApproval: true });
    const result = await server.agentAddFromCatalog('new-skill');

    if (result.added) {
      throw new Error('Should not be added when approval required');
    }
    if (!result.pending) {
      throw new Error('Expected skill to be pending');
    }
    if (result.expanded) {
      throw new Error('Should not be expanded when pending');
    }
  });

  // ===========================================================================
  // ViewRenderer - relationship hints
  // ===========================================================================

  section('ViewRenderer - relationship hints');

  await test('expanded skills show related hints', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-a',
      name: 'Skill A',
      description: 'First skill',
      relationships: [
        { targetSkillId: 'skill-b', type: 'related', confidence: 0.9, reasoning: 'Related pattern' },
      ],
    }));
    await storage.saveSkill(createTestSkill({ id: 'skill-b', name: 'Skill B', description: 'Second skill' }));

    const server = new SkillGraphServer(storage, { enableCatalog: false });
    await server.addSkills(['skill-a', 'skill-b']);
    server.expandSkill('skill-a');

    const prompt = await server.renderSystemPrompt();

    if (!prompt.includes('<related>')) {
      throw new Error('Expected <related> section in expanded skill');
    }
    if (!prompt.includes('see_also id="skill-b"')) {
      throw new Error('Expected see_also for skill-b');
    }
  });

  await test('low confidence relationships are filtered out', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({
      id: 'skill-a',
      relationships: [
        { targetSkillId: 'skill-b', type: 'related', confidence: 0.3 },
      ],
    }));

    const server = new SkillGraphServer(storage, { enableCatalog: false });
    await server.addSkills(['skill-a']);
    server.expandSkill('skill-a');

    const prompt = await server.renderSystemPrompt();

    if (prompt.includes('<related>')) {
      throw new Error('Should not show <related> for low-confidence relationships');
    }
  });

  await test('max 5 relationship hints', async () => {
    const rels = [];
    for (let i = 0; i < 8; i++) {
      rels.push({ targetSkillId: `skill-${i}`, type: 'related' as const, confidence: 0.9 - i * 0.01 });
    }

    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill({ id: 'skill-main', relationships: rels }));

    const server = new SkillGraphServer(storage, { enableCatalog: false });
    await server.addSkills(['skill-main']);
    server.expandSkill('skill-main');

    const prompt = await server.renderSystemPrompt();
    const seeAlsoCount = (prompt.match(/<see_also/g) || []).length;

    if (seeAlsoCount > 5) {
      throw new Error(`Expected max 5 see_also hints, got ${seeAlsoCount}`);
    }
  });

  // ===========================================================================
  // Summary
  // ===========================================================================

  console.log('\n========================================');
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log('========================================\n');

  return failed;
}

describe('Catalog Renderer', () => {
  it('passes all tests', async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
