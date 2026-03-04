import { describe, it, expect } from 'vitest';
/**
 * AGENTS.md Integration Tests
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  AgentsGenerator,
  AgentsParser,
  AgentsSync,
  createAgentsGenerator,
  createAgentsParser,
  generateAgentsMd,
} from '../src/agents/index.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import type { Skill } from '../src/types.js';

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
function createTestSkill(id: string, name: string = `Test Skill ${id}`): Skill {
  return {
    id,
    name,
    version: '1.0.0',
    description: `Description for ${name}`,
    problem: `Problem that ${name} solves`,
    triggerConditions: [
      { type: 'keyword', value: 'test keyword' },
      { type: 'error', value: 'TestError', description: 'When test error occurs' },
    ],
    solution: `Step-by-step solution for ${name}:\n1. First step\n2. Second step`,
    verification: 'Verify the solution works',
    examples: [
      {
        scenario: 'Example scenario',
        before: 'const x = 1',
        after: 'const x = 2',
      },
    ],
    notes: 'Additional notes about this skill',
    author: 'test',
    tags: ['test', 'example'],
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-15'),
    status: 'active',
    metrics: {
      usageCount: 10,
      successRate: 0.8,
      feedbackScores: [0.9, 0.8],
    },
  };
}

// Test file path
const testAgentsPath = path.join(os.tmpdir(), `skill-tree-agents-test-${Date.now()}`, '.test-AGENTS.md');

// Cleanup function — removes and recreates the temp dir
const testAgentsDir = path.dirname(testAgentsPath);
function cleanup() {
  if (fs.existsSync(testAgentsDir)) {
    fs.rmSync(testAgentsDir, { recursive: true });
  }
  fs.mkdirSync(testAgentsDir, { recursive: true });
}

async function runTests() {
  console.log('========================================');
  console.log('AGENTS.md Integration Tests');
  console.log('========================================\n');

  cleanup();

  // ============================================
  // Generator Tests
  // ============================================
  console.log('Generator:');

  await test('creates generator with default config', () => {
    const generator = createAgentsGenerator();
    assert(generator !== null, 'Generator should be created');
  });

  await test('generates XML format skill', async () => {
    const generator = createAgentsGenerator({ format: 'xml' });
    const skill = createTestSkill('xml-test', 'XML Test Skill');

    const content = generator.generateSkill(skill);

    assert(content.includes('<skill'), 'Should have skill tag');
    assert(content.includes('id="xml-test"'), 'Should have ID attribute');
    assert(content.includes('<name>XML Test Skill</name>'), 'Should have name');
    assert(content.includes('<triggers>'), 'Should have triggers');
    assert(content.includes('<examples>'), 'Should have examples');
    assert(content.includes('<![CDATA['), 'Should use CDATA for code');
  });

  await test('generates Markdown format skill', async () => {
    const generator = createAgentsGenerator({ format: 'markdown' });
    const skill = createTestSkill('md-test', 'Markdown Test Skill');

    const content = generator.generateSkill(skill);

    assert(content.includes('### Markdown Test Skill'), 'Should have heading');
    assert(content.includes('**Problem:**'), 'Should have problem section');
    assert(content.includes('**Solution:**'), 'Should have solution section');
    assert(content.includes('**Triggers:**'), 'Should have triggers section');
    assert(content.includes('Tags:'), 'Should have tags');
  });

  await test('generates JSON format skill', async () => {
    const generator = createAgentsGenerator({ format: 'json' });
    const skill = createTestSkill('json-test', 'JSON Test Skill');

    const content = generator.generateSkill(skill);

    assert(content.includes('```json'), 'Should have JSON code block');
    assert(content.includes('"name": "JSON Test Skill"'), 'Should have name');
    assert(content.includes('"id": "json-test"'), 'Should have ID');
  });

  await test('respects includeIds option', async () => {
    const withIds = createAgentsGenerator({ format: 'xml', includeIds: true });
    const withoutIds = createAgentsGenerator({ format: 'xml', includeIds: false });
    const skill = createTestSkill('id-test');

    const contentWith = withIds.generateSkill(skill);
    const contentWithout = withoutIds.generateSkill(skill);

    assert(contentWith.includes('id="id-test"'), 'Should include ID when enabled');
    assert(!contentWithout.includes('id="id-test"'), 'Should not include ID when disabled');
  });

  await test('respects includeExamples option', async () => {
    const withExamples = createAgentsGenerator({ format: 'xml', includeExamples: true });
    const withoutExamples = createAgentsGenerator({ format: 'xml', includeExamples: false });
    const skill = createTestSkill('ex-test');

    const contentWith = withExamples.generateSkill(skill);
    const contentWithout = withoutExamples.generateSkill(skill);

    assert(contentWith.includes('<examples>'), 'Should include examples when enabled');
    assert(!contentWithout.includes('<examples>'), 'Should not include examples when disabled');
  });

  await test('limits examples with maxExamples', async () => {
    const generator = createAgentsGenerator({ format: 'xml', maxExamples: 1 });
    const skill = createTestSkill('max-ex-test');
    skill.examples = [
      { scenario: 'Example 1', before: 'a', after: 'b' },
      { scenario: 'Example 2', before: 'c', after: 'd' },
      { scenario: 'Example 3', before: 'e', after: 'f' },
    ];

    const content = generator.generateSkill(skill);

    const exampleCount = (content.match(/<example>/g) || []).length;
    assertEqual(exampleCount, 1);
  });

  await test('generates from storage', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createTestSkill('gen-1', 'First Skill'));
    await storage.saveSkill(createTestSkill('gen-2', 'Second Skill'));

    const content = await generateAgentsMd(storage, { format: 'xml' });

    assert(content.includes('First Skill'), 'Should include first skill');
    assert(content.includes('Second Skill'), 'Should include second skill');
    assert(content.includes('# Agent Skills'), 'Should have header');
  });

  await test('filters skills by tags', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const skill1 = createTestSkill('filter-1', 'React Skill');
    skill1.tags = ['react', 'frontend'];
    await storage.saveSkill(skill1);

    const skill2 = createTestSkill('filter-2', 'Node Skill');
    skill2.tags = ['node', 'backend'];
    await storage.saveSkill(skill2);

    const content = await generateAgentsMd(storage, {
      format: 'xml',
      filter: { tags: ['react'] },
    });

    assert(content.includes('React Skill'), 'Should include react skill');
    assert(!content.includes('Node Skill'), 'Should not include node skill');
  });

  await test('groups skills by tags', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const skill1 = createTestSkill('group-1', 'React Component');
    skill1.tags = ['react'];
    await storage.saveSkill(skill1);

    const skill2 = createTestSkill('group-2', 'Node Server');
    skill2.tags = ['node'];
    await storage.saveSkill(skill2);

    const generator = createAgentsGenerator({
      format: 'xml',
      groupByTags: true,
    });

    const content = await generator.generate(storage);

    assert(content.includes('## React'), 'Should have React section');
    assert(content.includes('## Node'), 'Should have Node section');
  });

  // ============================================
  // Parser Tests
  // ============================================
  console.log('\nParser:');

  await test('parses XML format skills', () => {
    const parser = createAgentsParser();

    const content = `
# Agent Skills

<skill id="test-1" version="2.0.0">
  <name>Test Skill</name>
  <description>A test skill description</description>
  <problem>The problem to solve</problem>
  <triggers>
    <trigger type="keyword">test keyword</trigger>
    <trigger type="error">TestError</trigger>
  </triggers>
  <solution>The solution steps</solution>
  <verification>How to verify</verification>
  <tags>test, example</tags>
</skill>
`;

    const result = parser.parse(content);

    assertEqual(result.skills.length, 1);
    assertEqual(result.skills[0].id, 'test-1');
    assertEqual(result.skills[0].version, '2.0.0');
    assertEqual(result.skills[0].name, 'Test Skill');
    assertEqual(result.skills[0].description, 'A test skill description');
    assertEqual(result.skills[0].triggers?.length, 2);
    assertEqual(result.skills[0].tags?.length, 2);
  });

  await test('parses Markdown format skills', () => {
    const parser = createAgentsParser();

    const content = `
# Agent Skills

### My Test Skill (v1.2.0) {#my-test}

*Short description of the skill*

**Problem:**
The problem to solve

**Triggers:**
- \`test keyword\` (keyword)
- \`ErrorMessage\` (error)

**Solution:**
Step by step solution

Tags: \`test\`, \`example\`
`;

    const result = parser.parse(content);

    assertEqual(result.skills.length, 1);
    assertEqual(result.skills[0].id, 'my-test');
    assertEqual(result.skills[0].version, '1.2.0');
    assertEqual(result.skills[0].name, 'My Test Skill');
    assert(result.skills[0].problem?.includes('problem to solve'), 'Should have problem');
    assertEqual(result.skills[0].triggers?.length, 2);
  });

  await test('parses examples with CDATA', () => {
    const parser = createAgentsParser();

    const content = `
<skill id="example-test">
  <name>Example Skill</name>
  <description>Skill with examples</description>
  <examples>
    <example>
      <scenario>Basic example</scenario>
      <before><![CDATA[const x = 1]]></before>
      <after><![CDATA[const x = 2]]></after>
    </example>
  </examples>
</skill>
`;

    const result = parser.parse(content);

    assertEqual(result.skills.length, 1);
    assertEqual(result.skills[0].examples?.length, 1);
    assertEqual(result.skills[0].examples?.[0].scenario, 'Basic example');
    assertEqual(result.skills[0].examples?.[0].before, 'const x = 1');
    assertEqual(result.skills[0].examples?.[0].after, 'const x = 2');
  });

  await test('extracts header and footer', () => {
    const parser = createAgentsParser();

    const content = `
# My Custom Header

Some intro text.

<skill id="middle">
  <name>Middle Skill</name>
  <description>In the middle</description>
</skill>

## Footer Section

Some footer content.
`;

    const result = parser.parse(content);

    assert(result.header?.includes('My Custom Header'), 'Should have header');
    assert(result.footer?.includes('Footer Section'), 'Should have footer');
  });

  await test('converts parsed skill to Skill type', () => {
    const parser = createAgentsParser();

    const content = `
<skill id="convert-test" version="1.5.0">
  <name>Convert Test</name>
  <description>Test conversion</description>
  <problem>Test problem</problem>
  <solution>Test solution</solution>
  <triggers>
    <trigger type="keyword">test</trigger>
  </triggers>
  <tags>test, conversion</tags>
</skill>
`;

    const result = parser.parse(content);
    const skill = parser.toSkill(result.skills[0], { author: 'test-author' });

    assertEqual(skill.id, 'convert-test');
    assertEqual(skill.version, '1.5.0');
    assertEqual(skill.name, 'Convert Test');
    assertEqual(skill.author, 'test-author');
    assertEqual(skill.status, 'active');
    assertEqual(skill.source?.type, 'imported');
    assertEqual(skill.triggerConditions.length, 1);
    assertEqual(skill.tags.length, 2);
  });

  await test('generates ID from name when not provided', () => {
    const parser = createAgentsParser();

    const content = `
<skill>
  <name>My New Skill Name</name>
  <description>No ID provided</description>
</skill>
`;

    const result = parser.parse(content);
    const skill = parser.toSkill(result.skills[0]);

    assertEqual(skill.id, 'my-new-skill-name');
  });

  await test('handles empty content', () => {
    const parser = createAgentsParser();
    const result = parser.parse('');

    assertEqual(result.skills.length, 0);
    assert(result.warnings.length > 0, 'Should have warning');
  });

  await test('handles malformed XML gracefully', () => {
    const parser = createAgentsParser();

    const content = `
<skill id="broken">
  <name>Broken Skill
  <description>Missing closing tags
</skill>
`;

    // Should not throw
    const result = parser.parse(content);
    // May or may not parse successfully, but shouldn't crash
    assert(true, 'Should handle malformed content');
  });

  // ============================================
  // Sync Tests
  // ============================================
  console.log('\nSync:');

  await test('exports to AGENTS.md file', async () => {
    cleanup();

    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('export-1', 'Export Test'));

    const sync = new AgentsSync();
    const result = await sync.sync(testAgentsPath, storage, {
      direction: 'export',
      generatorConfig: { format: 'xml' },
    });

    assert(fs.existsSync(testAgentsPath), 'File should be created');
    assert(result.added.includes('export-1'), 'Should report as added');

    const content = fs.readFileSync(testAgentsPath, 'utf-8');
    assert(content.includes('Export Test'), 'Should contain skill');

    cleanup();
  });

  await test('imports from AGENTS.md file', async () => {
    cleanup();

    // Create AGENTS.md
    fs.writeFileSync(testAgentsPath, `
<skill id="import-1" version="1.0.0">
  <name>Import Test</name>
  <description>Skill to import</description>
  <problem>Test problem</problem>
  <solution>Test solution</solution>
</skill>
`);

    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const sync = new AgentsSync();
    const result = await sync.sync(testAgentsPath, storage, {
      direction: 'import',
    });

    assertEqual(result.added.length, 1);
    assertEqual(result.added[0], 'import-1');

    const skill = await storage.getSkill('import-1');
    assert(skill !== null, 'Skill should be imported');
    assertEqual(skill?.name, 'Import Test');

    cleanup();
  });

  await test('handles import conflicts with skip strategy', async () => {
    cleanup();

    // Create existing skill
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('conflict-1', 'Original Name'));

    // Create AGENTS.md with same ID but different name
    fs.writeFileSync(testAgentsPath, `
<skill id="conflict-1" version="2.0.0">
  <name>Updated Name</name>
  <description>Updated skill</description>
</skill>
`);

    const sync = new AgentsSync();
    const result = await sync.sync(testAgentsPath, storage, {
      direction: 'import',
      conflictStrategy: 'skip',
    });

    assertEqual(result.unchanged.length, 1);

    const skill = await storage.getSkill('conflict-1');
    assertEqual(skill?.name, 'Original Name'); // Should keep original

    cleanup();
  });

  await test('handles import conflicts with agents-wins strategy', async () => {
    cleanup();

    // Create existing skill
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkill('conflict-2', 'Original Name'));

    // Create AGENTS.md with same ID but different name
    fs.writeFileSync(testAgentsPath, `
<skill id="conflict-2" version="2.0.0">
  <name>Updated Name</name>
  <description>Updated skill</description>
</skill>
`);

    const sync = new AgentsSync();
    const result = await sync.sync(testAgentsPath, storage, {
      direction: 'import',
      conflictStrategy: 'agents-wins',
    });

    assertEqual(result.updated.length, 1);

    const skill = await storage.getSkill('conflict-2');
    assertEqual(skill?.name, 'Updated Name'); // Should be updated

    cleanup();
  });

  await test('dry run does not make changes', async () => {
    cleanup();

    fs.writeFileSync(testAgentsPath, `
<skill id="dry-run-test">
  <name>Dry Run Test</name>
  <description>Should not be imported</description>
</skill>
`);

    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const sync = new AgentsSync();
    const result = await sync.sync(testAgentsPath, storage, {
      direction: 'import',
      dryRun: true,
    });

    assertEqual(result.added.length, 1); // Reports as would be added

    const skill = await storage.getSkill('dry-run-test');
    assert(skill === null, 'Skill should not actually be imported');

    cleanup();
  });

  await test('handles missing AGENTS.md file', async () => {
    cleanup();

    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    const sync = new AgentsSync();
    const result = await sync.sync('/nonexistent/path/AGENTS.md', storage, {
      direction: 'import',
    });

    assert(result.warnings.length > 0, 'Should have warning about missing file');
  });

  // Final cleanup
  cleanup();

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Agents', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
