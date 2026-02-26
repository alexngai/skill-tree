import { describe, it, expect } from 'vitest';
/**
 * Publisher Integration Tests
 *
 * Tests the cognitive-core → skill-tree publishing pipeline:
 * - convertPlaybookToSkill: Playbook → Skill conversion
 * - SkillPublisher: Publishing skills to StorageAdapter
 * - End-to-end: Publish → retrieve → search → deprecate
 */

import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertNull, assertContains, assertGreaterThan, printSummary } from './utils.js';
import { MemoryStorageAdapter } from '../src/storage/index.js';
import type { Skill } from '../src/types.js';

// Import cognitive-core types directly from the reference source
import { convertPlaybookToSkill, SkillPublisher } from '../references/cognitive-core/src/surfacing/skill-publisher.js';
import { createPlaybook } from '../references/cognitive-core/src/types/playbook.js';
import type { Playbook } from '../references/cognitive-core/src/types/playbook.js';

// ============================================================================
// Test Helpers
// ============================================================================

function createTestPlaybook(overrides?: Partial<Playbook>): Playbook {
  const now = new Date('2025-01-15T10:00:00Z');
  return createPlaybook({
    id: 'test-playbook-1',
    name: 'fix-ts-import-error',
    applicability: {
      situations: ['TypeScript module import fails with TS2307'],
      triggers: ['TS2307', 'Cannot find module'],
      antiPatterns: ['When the module genuinely does not exist'],
      domains: ['typescript', 'nodejs'],
    },
    guidance: {
      strategy: 'Check for missing .js extension in ES module imports',
      tactics: [
        'Look for imports without file extensions',
        'Add .js extension to relative imports',
        'Check tsconfig module resolution settings',
      ],
      steps: [
        'Find the failing import statement',
        'Add .js extension',
        'Run tsc --noEmit to verify',
      ],
      codeExample: 'import { helper } from "./utils.js"; // Note the .js extension',
    },
    verification: {
      successIndicators: ['Build passes', 'No TS2307 errors'],
      failureIndicators: ['Same error persists', 'New import errors'],
      rollbackStrategy: 'Remove the .js extension and try a different approach',
    },
    evolution: {
      version: '1.2.0',
      createdFrom: ['session-abc-123'],
      failures: [],
      refinements: [
        {
          context: 'monorepo',
          addition: 'Also check workspace package.json exports field',
          source: 'failure',
          addedAt: now,
        },
      ],
      successCount: 8,
      failureCount: 2,
      lastUsed: now,
    },
    confidence: 0.85,
    complexity: 'simple',
    estimatedEffort: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function createMinimalPlaybook(): Playbook {
  return createPlaybook({
    id: 'minimal-playbook',
    name: 'minimal-fix',
    applicability: {
      situations: [],
      triggers: [],
      antiPatterns: [],
      domains: [],
    },
    guidance: {
      strategy: 'A simple fix',
      tactics: [],
    },
    verification: {
      successIndicators: [],
      failureIndicators: [],
    },
    evolution: {
      version: '1.0.0',
      createdFrom: [],
      failures: [],
      refinements: [],
      successCount: 0,
      failureCount: 0,
    },
    confidence: 0.5,
    complexity: 'simple',
    estimatedEffort: 1,
  });
}

async function createInitializedStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();
  return storage;
}

// ============================================================================
// Tests
// ============================================================================

async function runTests() {
  // ==========================================================================
  // convertPlaybookToSkill - Field Mapping
  // ==========================================================================

  suite('convertPlaybookToSkill - Field Mapping:');

  await test('maps basic identity fields', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.id, 'test-playbook-1');
    assertEqual(skill.name, 'fix-ts-import-error');
    assertEqual(skill.version, '1.2.0');
    assertEqual(skill.author, 'cognitive-core');
    assertEqual(skill.status, 'active');
  });

  await test('maps situations to problem', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertContains(skill.problem, 'TypeScript module import fails with TS2307');
  });

  await test('maps first situation to description', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.description, 'TypeScript module import fails with TS2307');
  });

  await test('builds solution from strategy, tactics, and steps', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertContains(skill.solution, 'Check for missing .js extension');
    assertContains(skill.solution, 'Tactics:');
    assertContains(skill.solution, 'Look for imports without file extensions');
    assertContains(skill.solution, 'Steps:');
    assertContains(skill.solution, 'Add .js extension');
  });

  await test('maps success indicators to verification', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertContains(skill.verification, 'Build passes');
    assertContains(skill.verification, 'No TS2307 errors');
  });

  await test('maps domains to tags', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertTrue(skill.tags.includes('typescript'));
    assertTrue(skill.tags.includes('nodejs'));
  });

  await test('maps timestamps', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.createdAt.toISOString(), '2025-01-15T10:00:00.000Z');
    assertEqual(skill.updatedAt.toISOString(), '2025-01-15T10:00:00.000Z');
  });

  await test('maps evolution metrics', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.metrics.usageCount, 10); // 8 success + 2 failure
    assertEqual(skill.metrics.successRate, 0.8); // 8/10
    assertEqual(skill.metrics.averageConfidence, 0.85);
    assertNotNull(skill.metrics.lastUsed);
  });

  await test('maps source from evolution', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertNotNull(skill.source);
    assertEqual(skill.source!.type, 'extracted');
    assertEqual(skill.source!.sessionId, 'session-abc-123');
  });

  await test('maps code example to examples array', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.examples.length, 1);
    assertContains(skill.examples[0].after, '.js extension');
  });

  await test('builds notes from anti-patterns, failure indicators, refinements, and rollback', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertNotNull(skill.notes);
    assertContains(skill.notes!, 'Do NOT use when:');
    assertContains(skill.notes!, 'module genuinely does not exist');
    assertContains(skill.notes!, 'Watch for:');
    assertContains(skill.notes!, 'Same error persists');
    assertContains(skill.notes!, 'Refinements:');
    assertContains(skill.notes!, 'monorepo');
    assertContains(skill.notes!, 'Rollback:');
  });

  await test('sets serving metadata', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertNotNull(skill.serving);
    assertNotNull(skill.serving!.summary);
    assertGreaterThan(skill.serving!.tokenEstimate!, 0);
  });

  // ==========================================================================
  // convertPlaybookToSkill - Trigger Conditions
  // ==========================================================================

  suite('convertPlaybookToSkill - Trigger Conditions:');

  await test('creates context triggers from situations', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    const contextTriggers = skill.triggerConditions.filter(t => t.type === 'context');
    assertEqual(contextTriggers.length, 1);
    assertEqual(contextTriggers[0].value, 'TypeScript module import fails with TS2307');
  });

  await test('detects error-type triggers', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    const errorTriggers = skill.triggerConditions.filter(t => t.type === 'error');
    assertTrue(errorTriggers.length >= 1);
    assertTrue(errorTriggers.some(t => t.value === 'TS2307'));
  });

  await test('detects keyword triggers for text patterns', () => {
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    const keywordTriggers = skill.triggerConditions.filter(t => t.type === 'keyword');
    assertTrue(keywordTriggers.some(t => t.value === 'Cannot find module'));
  });

  await test('detects pattern triggers for glob/regex patterns', () => {
    const playbook = createPlaybook({
      name: 'pattern-test',
      applicability: {
        situations: [],
        triggers: ['*.config.ts', '/src/**/*.tsx'],
        antiPatterns: [],
        domains: [],
      },
      guidance: { strategy: 'test', tactics: [] },
    });

    const skill = convertPlaybookToSkill(playbook);
    const patternTriggers = skill.triggerConditions.filter(t => t.type === 'pattern');
    assertEqual(patternTriggers.length, 2);
  });

  // ==========================================================================
  // convertPlaybookToSkill - Edge Cases
  // ==========================================================================

  suite('convertPlaybookToSkill - Edge Cases:');

  await test('handles minimal playbook with empty arrays', () => {
    const playbook = createMinimalPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.name, 'minimal-fix');
    assertEqual(skill.problem, ''); // empty situations joined
    assertEqual(skill.triggerConditions.length, 0);
    assertEqual(skill.examples.length, 0);
    assertEqual(skill.tags.length, 0);
    // Default verification when no success indicators
    assertContains(skill.verification, 'Verify the approach worked');
    // No notes when nothing to add
    assertEqual(skill.notes, undefined);
  });

  await test('handles playbook with no code example', () => {
    const playbook = createTestPlaybook();
    playbook.guidance.codeExample = undefined;
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.examples.length, 0);
  });

  await test('handles playbook with zero usage', () => {
    const playbook = createMinimalPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertEqual(skill.metrics.usageCount, 0);
    assertEqual(skill.metrics.successRate, 0);
  });

  await test('truncates long descriptions for serving summary', () => {
    const longSituation = 'A'.repeat(200);
    const playbook = createPlaybook({
      name: 'long-desc',
      applicability: {
        situations: [longSituation],
        triggers: [],
        antiPatterns: [],
        domains: [],
      },
      guidance: { strategy: 'test', tactics: [] },
    });

    const skill = convertPlaybookToSkill(playbook);
    assertTrue(skill.serving!.summary!.length <= 150);
    assertTrue(skill.serving!.summary!.endsWith('...'));
  });

  await test('uses name + strategy as fallback description when no situations', () => {
    const playbook = createMinimalPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    assertContains(skill.description, 'minimal-fix');
    assertContains(skill.description, 'A simple fix');
  });

  await test('handles playbook with multiple situations', () => {
    const playbook = createPlaybook({
      name: 'multi-sit',
      applicability: {
        situations: ['Situation A', 'Situation B', 'Situation C'],
        triggers: [],
        antiPatterns: [],
        domains: [],
      },
      guidance: { strategy: 'test', tactics: [] },
    });

    const skill = convertPlaybookToSkill(playbook);
    // Description uses first situation
    assertEqual(skill.description, 'Situation A');
    // Problem joins all situations
    assertContains(skill.problem, 'Situation A');
    assertContains(skill.problem, 'Situation B');
    assertContains(skill.problem, 'Situation C');
  });

  // ==========================================================================
  // convertPlaybookToSkill - Type Compatibility
  // ==========================================================================

  suite('convertPlaybookToSkill - Type Compatibility:');

  await test('returned skill has all required Skill fields', () => {
    const playbook = createTestPlaybook();
    const skill: Skill = convertPlaybookToSkill(playbook);

    // If this compiles and these properties exist, the type is compatible
    assertNotNull(skill.id);
    assertNotNull(skill.name);
    assertNotNull(skill.version);
    assertNotNull(skill.description);
    assertNotNull(skill.problem);
    assertNotNull(skill.triggerConditions);
    assertNotNull(skill.solution);
    assertNotNull(skill.verification);
    assertNotNull(skill.examples);
    assertNotNull(skill.author);
    assertNotNull(skill.tags);
    assertNotNull(skill.status);
    assertNotNull(skill.metrics);
    assertNotNull(skill.createdAt);
    assertNotNull(skill.updatedAt);
  });

  await test('skill can be stored in MemoryStorageAdapter', async () => {
    const storage = await createInitializedStorage();
    const playbook = createTestPlaybook();
    const skill = convertPlaybookToSkill(playbook);

    // Should not throw
    await storage.saveSkill(skill);
    const retrieved = await storage.getSkill(skill.id);
    assertNotNull(retrieved);
    assertEqual(retrieved!.id, skill.id);
    assertEqual(retrieved!.name, skill.name);
  });

  // ==========================================================================
  // SkillPublisher - Publish Operations
  // ==========================================================================

  suite('SkillPublisher - Publish:');

  await test('publishes a playbook as a new skill', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);
    const playbook = createTestPlaybook();

    const result = await publisher.publishPlaybook(playbook);

    assertTrue(result.published);
    assertEqual(result.skillId, 'test-playbook-1');
    assertEqual(result.version, '1.2.0');
    assertFalse(result.isUpdate);
    assertEqual(result.error, undefined);
  });

  await test('published skill is retrievable from storage', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);
    const playbook = createTestPlaybook();

    await publisher.publishPlaybook(playbook);

    const skill = await storage.getSkill('test-playbook-1');
    assertNotNull(skill);
    assertEqual(skill!.name, 'fix-ts-import-error');
    assertEqual(skill!.version, '1.2.0');
    assertEqual(skill!.status, 'active');
    assertContains(skill!.solution, 'Check for missing .js extension');
  });

  await test('republishing an existing skill marks it as an update', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);
    const playbook = createTestPlaybook();

    // First publish
    const first = await publisher.publishPlaybook(playbook);
    assertFalse(first.isUpdate);

    // Update and republish
    playbook.evolution.version = '1.3.0';
    playbook.guidance.strategy = 'Updated strategy';
    const second = await publisher.publishPlaybook(playbook);

    assertTrue(second.published);
    assertTrue(second.isUpdate);
    assertEqual(second.version, '1.3.0');

    // Verify the skill was actually updated
    const skill = await storage.getSkill('test-playbook-1');
    assertEqual(skill!.version, '1.3.0');
    assertContains(skill!.solution, 'Updated strategy');
  });

  await test('tracks published IDs', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    assertFalse(publisher.isPublished('test-playbook-1'));
    assertEqual(publisher.getPublishedCount(), 0);

    await publisher.publishPlaybook(createTestPlaybook());

    assertTrue(publisher.isPublished('test-playbook-1'));
    assertEqual(publisher.getPublishedCount(), 1);
  });

  await test('publishes multiple playbooks', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    const playbooks = [
      createTestPlaybook({ id: 'pb-1', name: 'skill-one' }),
      createTestPlaybook({ id: 'pb-2', name: 'skill-two' }),
      createTestPlaybook({ id: 'pb-3', name: 'skill-three' }),
    ];

    const results = await publisher.publishPlaybooks(playbooks as Playbook[]);

    assertEqual(results.length, 3);
    assertTrue(results.every(r => r.published));
    assertEqual(publisher.getPublishedCount(), 3);

    // Verify all are in storage
    const skills = await storage.listSkills();
    assertEqual(skills.length, 3);
  });

  // ==========================================================================
  // SkillPublisher - Deprecate Operations
  // ==========================================================================

  suite('SkillPublisher - Deprecate:');

  await test('deprecates an existing skill', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    // Publish first
    await publisher.publishPlaybook(createTestPlaybook());
    assertTrue(publisher.isPublished('test-playbook-1'));

    // Deprecate
    const result = await publisher.deprecateSkill('test-playbook-1', 'Low performance');

    assertTrue(result.deprecated);
    assertEqual(result.skillId, 'test-playbook-1');
    assertFalse(publisher.isPublished('test-playbook-1'));

    // Verify skill is deprecated in storage
    const skill = await storage.getSkill('test-playbook-1');
    assertNotNull(skill);
    assertEqual(skill!.status, 'deprecated');
    assertContains(skill!.notes!, 'Deprecated: Low performance');
  });

  await test('deprecating non-existent skill returns error', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    const result = await publisher.deprecateSkill('nonexistent', 'test');

    assertFalse(result.deprecated);
    assertEqual(result.skillId, 'nonexistent');
    assertContains(result.error!, 'not found');
  });

  await test('deprecation preserves existing notes', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    // Publish a playbook that has notes
    const playbook = createTestPlaybook();
    await publisher.publishPlaybook(playbook);

    // Verify initial notes exist
    const before = await storage.getSkill('test-playbook-1');
    assertNotNull(before!.notes);

    // Deprecate
    await publisher.deprecateSkill('test-playbook-1', 'Superseded by v2');

    const after = await storage.getSkill('test-playbook-1');
    // Should have both original notes and deprecation note
    assertContains(after!.notes!, 'Do NOT use when:'); // original
    assertContains(after!.notes!, 'Deprecated: Superseded by v2'); // new
  });

  // ==========================================================================
  // End-to-End: Full Publishing Pipeline
  // ==========================================================================

  suite('End-to-End - Full Publishing Pipeline:');

  await test('publish → retrieve → search → list → deprecate lifecycle', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    // 1. Publish several skills
    const playbooks = [
      createTestPlaybook({
        id: 'ts-import',
        name: 'fix-ts-import',
        applicability: {
          situations: ['TypeScript import error TS2307'],
          triggers: ['TS2307'],
          antiPatterns: [],
          domains: ['typescript'],
        },
        guidance: {
          strategy: 'Add .js extension to imports',
          tactics: ['Check relative imports'],
        },
      }),
      createTestPlaybook({
        id: 'react-hooks',
        name: 'fix-react-hooks',
        applicability: {
          situations: ['React hooks called outside component'],
          triggers: ['Invalid hook call'],
          antiPatterns: [],
          domains: ['react', 'typescript'],
        },
        guidance: {
          strategy: 'Move hook calls inside function component body',
          tactics: ['Check hook rules'],
        },
      }),
      createTestPlaybook({
        id: 'node-memory',
        name: 'fix-node-memory-leak',
        applicability: {
          situations: ['Node.js process runs out of memory'],
          triggers: ['FATAL ERROR: CALL_AND_RETRY_LAST'],
          antiPatterns: [],
          domains: ['nodejs'],
        },
        guidance: {
          strategy: 'Profile heap usage and find leak source',
          tactics: ['Use --inspect flag', 'Check event listeners'],
        },
      }),
    ];

    for (const pb of playbooks) {
      const result = await publisher.publishPlaybook(pb as Playbook);
      assertTrue(result.published, `Should publish ${(pb as Playbook).id}`);
    }

    // 2. Verify all skills are in storage
    const allSkills = await storage.listSkills();
    assertEqual(allSkills.length, 3);

    // 3. Retrieve individual skills
    const tsSkill = await storage.getSkill('ts-import');
    assertNotNull(tsSkill);
    assertEqual(tsSkill!.name, 'fix-ts-import');
    assertTrue(tsSkill!.tags.includes('typescript'));

    // 4. Search skills
    const searchResults = await storage.searchSkills('TypeScript');
    assertTrue(searchResults.length >= 1);

    // 5. Filter skills by tag
    const tsSkills = await storage.listSkills({ tags: ['typescript'] });
    assertEqual(tsSkills.length, 2); // ts-import and react-hooks

    // 6. Filter skills by status
    const activeSkills = await storage.listSkills({ status: ['active'] });
    assertEqual(activeSkills.length, 3);

    // 7. Deprecate one
    await publisher.deprecateSkill('node-memory', 'Replaced by better approach');

    const afterDeprecation = await storage.listSkills({ status: ['active'] });
    assertEqual(afterDeprecation.length, 2);

    const deprecatedSkills = await storage.listSkills({ status: ['deprecated'] });
    assertEqual(deprecatedSkills.length, 1);
    assertEqual(deprecatedSkills[0].id, 'node-memory');
  });

  await test('concurrent publish operations do not conflict', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    // Create many playbooks
    const playbooks: Playbook[] = [];
    for (let i = 0; i < 10; i++) {
      playbooks.push(createTestPlaybook({
        id: `concurrent-${i}`,
        name: `concurrent-skill-${i}`,
      }) as Playbook);
    }

    // Publish all concurrently
    const results = await Promise.all(
      playbooks.map(pb => publisher.publishPlaybook(pb))
    );

    assertTrue(results.every(r => r.published));
    assertEqual(publisher.getPublishedCount(), 10);

    const allSkills = await storage.listSkills();
    assertEqual(allSkills.length, 10);
  });

  await test('published skills integrate with SkillBank', async () => {
    // Import SkillBank dynamically to test the full integration
    const { createSkillBank } = await import('../src/skill-bank.js');

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // Get the underlying storage to pass to publisher
    const storage = (skillBank as any).storage as MemoryStorageAdapter;
    const publisher = new SkillPublisher(storage);

    // Publish a playbook
    const playbook = createTestPlaybook();
    await publisher.publishPlaybook(playbook as Playbook);

    // Verify it's accessible through SkillBank
    const skill = await skillBank.getSkill('test-playbook-1');
    assertNotNull(skill);
    assertEqual(skill!.name, 'fix-ts-import-error');

    // Search via SkillBank
    const results = await skillBank.searchSkills('TypeScript import');
    assertTrue(results.length >= 1);

    // List via SkillBank
    const allSkills = await skillBank.listSkills();
    assertEqual(allSkills.length, 1);

    // Stats should reflect the published skill
    const stats = await skillBank.getStats();
    assertEqual(stats.totalSkills, 1);
  });

  await test('publish, update version, then retrieve latest', async () => {
    const storage = await createInitializedStorage();
    const publisher = new SkillPublisher(storage);

    // Publish v1
    const playbook = createTestPlaybook({
      id: 'evolving-skill',
      name: 'evolving-skill',
    });
    await publisher.publishPlaybook(playbook as Playbook);

    let skill = await storage.getSkill('evolving-skill');
    assertEqual(skill!.version, '1.2.0');

    // Evolve and publish v2
    (playbook as Playbook).evolution.version = '2.0.0';
    (playbook as Playbook).evolution.successCount = 20;
    (playbook as Playbook).confidence = 0.95;
    (playbook as Playbook).guidance.strategy = 'Improved strategy with better coverage';

    const updateResult = await publisher.publishPlaybook(playbook as Playbook);
    assertTrue(updateResult.published);
    assertTrue(updateResult.isUpdate);

    // Retrieve and verify update
    skill = await storage.getSkill('evolving-skill');
    assertEqual(skill!.version, '2.0.0');
    assertEqual(skill!.metrics.usageCount, 22); // 20 success + 2 failure
    assertEqual(skill!.metrics.averageConfidence, 0.95);
    assertContains(skill!.solution, 'Improved strategy');
  });

  // Print results
  const failures = printSummary();
  return failures;
}

describe('Publisher Integration', () => {
  it('passes all tests', { timeout: 30000 }, async () => {
    const result = await runTests();
    expect(result).toBe(0);
  });
});
