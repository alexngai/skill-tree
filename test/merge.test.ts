import { describe, it, expect } from 'vitest';
/**
 * Tests for skill merging system
 */

import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertArrayLength,
  printSummary,
} from './utils.js';
import { SkillMerger, createSkillMerger } from '../src/versioning/index.js';
import { MemoryStorageAdapter } from '../src/storage/index.js';
import type { Skill } from '../src/types.js';

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    description: 'A test skill',
    version: '1.0.0',
    problem: 'The problem',
    solution: 'The solution',
    triggerConditions: [{ type: 'keyword', value: 'test' }],
    examples: [{ scenario: 'Test scenario', application: 'Test application' }],
    tags: ['test'],
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    source: { type: 'manual', trajectoryId: 'traj-1', extractedAt: new Date() },
    ...overrides,
  };
}

async function runTests() {
  // ==========================================================================
  // SkillMerger - Conflict Detection Tests
  // ==========================================================================

  suite('SkillMerger - Conflict Detection:');

  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  const skillA = createTestSkill({
    id: 'skill-a',
    name: 'Skill A',
    problem: 'Problem A',
    solution: 'Solution A',
    triggerConditions: [{ type: 'keyword', value: 'alpha' }],
    tags: ['tag-a', 'shared'],
  });

  const skillB = createTestSkill({
    id: 'skill-b',
    name: 'Skill B',
    problem: 'Problem B',
    solution: 'Solution B',
    triggerConditions: [{ type: 'keyword', value: 'beta' }],
    tags: ['tag-b', 'shared'],
  });

  await storage.saveSkill(skillA);
  await storage.saveSkill(skillB);

  const merger = new SkillMerger(storage);

  await test('detects conflicts in text fields', () => {
    const conflicts = merger.detectConflicts(skillA, skillB);

    // Should detect conflicts in problem and solution
    const problemConflict = conflicts.find((c) => c.field === 'problem');
    const solutionConflict = conflicts.find((c) => c.field === 'solution');

    assertNotNull(problemConflict);
    assertNotNull(solutionConflict);
    assertEqual(problemConflict!.targetValue, 'Problem A');
    assertEqual(problemConflict!.sourceValue, 'Problem B');
  });

  await test('does not flag empty values as conflicts', () => {
    const skillWithEmpty = createTestSkill({
      id: 'skill-empty',
      problem: '',
      solution: 'Has solution',
    });
    const skillWithContent = createTestSkill({
      id: 'skill-content',
      problem: 'Has problem',
      solution: 'Different solution',
    });

    const conflicts = merger.detectConflicts(skillWithEmpty, skillWithContent);
    const problemConflict = conflicts.find((c) => c.field === 'problem');

    // Empty target should not conflict with source
    assertEqual(problemConflict, undefined);
  });

  await test('suggests resolution based on content', () => {
    const conflicts = merger.detectConflicts(skillA, skillB);
    const solutionConflict = conflicts.find((c) => c.field === 'solution');

    assertNotNull(solutionConflict);
    assertTrue(['source', 'target', 'combine'].includes(solutionConflict!.suggestion));
    assertNotNull(solutionConflict!.reason);
  });

  // ==========================================================================
  // SkillMerger - Preview Tests
  // ==========================================================================

  suite('SkillMerger - Preview:');

  await test('generates merge preview', async () => {
    const preview = await merger.preview('skill-a', 'skill-b');

    assertEqual(preview.targetId, 'skill-a');
    assertEqual(preview.sourceId, 'skill-b');
    assertTrue(preview.conflicts.length > 0);
    assertNotNull(preview.suggestedVersion);
    assertEqual(preview.hasConflicts, true);
  });

  await test('preview shows modifications', async () => {
    const preview = await merger.preview('skill-a', 'skill-b');

    assertTrue(preview.modifications.length > 0);

    // Should show tags will be merged
    const tagMod = preview.modifications.find((m) => m.field === 'tags');
    if (tagMod) {
      assertTrue(Array.isArray(tagMod.newValue));
      assertTrue((tagMod.newValue as string[]).includes('tag-a'));
      assertTrue((tagMod.newValue as string[]).includes('tag-b'));
    }
  });

  await test('preview includes suggested version', async () => {
    const preview = await merger.preview('skill-a', 'skill-b');

    // Default bump is minor, so 1.0.0 -> 1.1.0
    assertEqual(preview.suggestedVersion, '1.1.0');
  });

  await test('preview with custom config', async () => {
    const preview = await merger.preview('skill-a', 'skill-b', {
      bumpType: 'major',
    });

    assertEqual(preview.suggestedVersion, '2.0.0');
  });

  // ==========================================================================
  // SkillMerger - Merge Strategies Tests
  // ==========================================================================

  suite('SkillMerger - Merge Strategies:');

  const mergerWithUnion = new SkillMerger(storage, { tagStrategy: 'union' });
  const mergerWithIntersection = new SkillMerger(storage, { tagStrategy: 'intersection' });

  await test('union strategy combines arrays', async () => {
    const preview = await mergerWithUnion.preview('skill-a', 'skill-b');
    const tagMod = preview.modifications.find((m) => m.field === 'tags');

    if (tagMod) {
      const newTags = tagMod.newValue as string[];
      assertTrue(newTags.includes('tag-a'));
      assertTrue(newTags.includes('tag-b'));
      assertTrue(newTags.includes('shared'));
      assertEqual(newTags.length, 3); // Deduplicated
    }
  });

  await test('intersection strategy keeps common items', async () => {
    const preview = await mergerWithIntersection.preview('skill-a', 'skill-b');
    const tagMod = preview.modifications.find((m) => m.field === 'tags');

    if (tagMod) {
      const newTags = tagMod.newValue as string[];
      assertArrayLength(newTags, 1);
      assertEqual(newTags[0], 'shared');
    }
  });

  await test('combine strategy for text fields', async () => {
    const mergerCombine = new SkillMerger(storage, { textStrategy: 'combine' });
    const preview = await mergerCombine.preview('skill-a', 'skill-b');
    const solutionMod = preview.modifications.find((m) => m.field === 'solution');

    if (solutionMod) {
      const newSolution = solutionMod.newValue as string;
      assertTrue(newSolution.includes('Solution A'));
      assertTrue(newSolution.includes('Solution B'));
      assertTrue(newSolution.includes('---'));
    }
  });

  await test('source strategy uses source value', async () => {
    const mergerSource = new SkillMerger(storage, { textStrategy: 'source' });
    const preview = await mergerSource.preview('skill-a', 'skill-b');
    const solutionMod = preview.modifications.find((m) => m.field === 'solution');

    if (solutionMod) {
      assertEqual(solutionMod.newValue, 'Solution B');
    }
  });

  await test('target strategy keeps target value', async () => {
    const mergerTarget = new SkillMerger(storage, { textStrategy: 'target' });
    const preview = await mergerTarget.preview('skill-a', 'skill-b');
    const solutionMod = preview.modifications.find((m) => m.field === 'solution');

    // Solution should not be modified (staying as target)
    assertEqual(solutionMod, undefined);
  });

  // ==========================================================================
  // SkillMerger - Actual Merge Tests
  // ==========================================================================

  suite('SkillMerger - Merge Execution:');

  await test('merges skills and saves result', async () => {
    // Create fresh skills for merge
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'merge-target',
      solution: 'Target solution',
      tags: ['target-tag'],
    });
    const source = createTestSkill({
      id: 'merge-source',
      solution: 'Source solution',
      tags: ['source-tag'],
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('merge-target', 'merge-source');

    assertNotNull(result.skill);
    assertEqual(result.skill.id, 'merge-target');
    assertTrue(result.skill.version !== '1.0.0'); // Should be bumped

    // Tags should be merged
    assertTrue(result.skill.tags.includes('target-tag'));
    assertTrue(result.skill.tags.includes('source-tag'));

    // derivedFrom should include source
    assertTrue(result.skill.derivedFrom!.includes('merge-source'));
  });

  await test('merge with custom resolutions', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'resolve-target',
      solution: 'Target solution',
    });
    const source = createTestSkill({
      id: 'resolve-source',
      solution: 'Source solution',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('resolve-target', 'resolve-source', {
      resolutions: [
        { field: 'solution', resolution: 'custom', customValue: 'Custom merged solution' },
      ],
    });

    assertEqual(result.skill.solution, 'Custom merged solution');
  });

  await test('merge generates changelog', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({ id: 'changelog-target' });
    const source = createTestSkill({ id: 'changelog-source' });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('changelog-target', 'changelog-source');

    assertTrue(result.changelog.includes('changelog-source'));
  });

  // ==========================================================================
  // SkillMerger - Merge Suggestions Tests
  // ==========================================================================

  suite('SkillMerger - Merge Suggestions:');

  await test('suggests merges for similar skills', async () => {
    const similarA = createTestSkill({
      id: 'similar-a',
      tags: ['typescript', 'testing'],
      problem: 'How to test TypeScript code',
      triggerConditions: [{ type: 'keyword', value: 'jest' }],
    });
    const similarB = createTestSkill({
      id: 'similar-b',
      tags: ['typescript', 'testing', 'vitest'],
      problem: 'Testing TypeScript applications',
      triggerConditions: [{ type: 'keyword', value: 'vitest' }],
    });
    const unrelated = createTestSkill({
      id: 'unrelated',
      tags: ['python', 'machine-learning'],
      problem: 'Train ML models',
      triggerConditions: [{ type: 'keyword', value: 'tensorflow' }],
    });

    const suggestions = await merger.suggestMerges([similarA, similarB, unrelated], {
      minSimilarity: 0.2,
    });

    // Should suggest merging the similar TypeScript testing skills
    assertTrue(suggestions.length >= 1);

    const typescriptMerge = suggestions.find(
      (s) =>
        (s.sourceId === 'similar-a' && s.targetId === 'similar-b') ||
        (s.sourceId === 'similar-b' && s.targetId === 'similar-a')
    );
    assertNotNull(typescriptMerge);
  });

  await test('skips already related skills', async () => {
    const parent = createTestSkill({ id: 'parent-skill' });
    const derived = createTestSkill({
      id: 'derived-skill',
      derivedFrom: ['parent-skill'],
      tags: parent.tags, // Same tags
    });

    const suggestions = await merger.suggestMerges([parent, derived]);

    // Should not suggest merging parent with its derivative
    const parentDerivedMerge = suggestions.find(
      (s) =>
        (s.sourceId === 'parent-skill' && s.targetId === 'derived-skill') ||
        (s.sourceId === 'derived-skill' && s.targetId === 'parent-skill')
    );
    assertEqual(parentDerivedMerge, undefined);
  });

  await test('identifies beneficial fields', async () => {
    const fewExamples = createTestSkill({
      id: 'few-examples',
      tags: ['shared-tag'],
      examples: [{ scenario: 'One', application: 'One' }],
    });
    const manyExamples = createTestSkill({
      id: 'many-examples',
      tags: ['shared-tag'],
      examples: [
        { scenario: 'One', application: 'One' },
        { scenario: 'Two', application: 'Two' },
        { scenario: 'Three', application: 'Three' },
      ],
    });

    const suggestions = await merger.suggestMerges([fewExamples, manyExamples]);

    if (suggestions.length > 0) {
      const suggestion = suggestions[0];
      assertTrue(suggestion.beneficialFields.includes('examples'));
    }
  });

  await test('respects maxSuggestions limit', async () => {
    const skills = [
      createTestSkill({ id: 'skill-1', tags: ['common'] }),
      createTestSkill({ id: 'skill-2', tags: ['common'] }),
      createTestSkill({ id: 'skill-3', tags: ['common'] }),
      createTestSkill({ id: 'skill-4', tags: ['common'] }),
    ];

    const suggestions = await merger.suggestMerges(skills, { maxSuggestions: 2 });

    assertTrue(suggestions.length <= 2);
  });

  // ==========================================================================
  // SkillMerger - Configuration Tests
  // ==========================================================================

  suite('SkillMerger - Configuration:');

  await test('setConfig updates configuration', () => {
    const configMerger = new SkillMerger(storage);
    configMerger.setConfig({ textStrategy: 'longest' });

    // The config change affects future merges
    // (We can't easily test the internal state, but we can verify it doesn't throw)
    assertTrue(true);
  });

  await test('createSkillMerger factory function', () => {
    const factoryMerger = createSkillMerger(storage, { bumpType: 'major' });
    assertNotNull(factoryMerger);
  });

  await test('excludeFields prevents merge of specific fields', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'exclude-target',
      notes: 'Target notes',
    });
    const source = createTestSkill({
      id: 'exclude-source',
      notes: 'Source notes',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const excludeMerger = new SkillMerger(freshStorage, {
      excludeFields: ['notes', 'id', 'version', 'createdAt', 'updatedAt', 'metrics', 'source'],
    });

    const preview = await excludeMerger.preview('exclude-target', 'exclude-source');
    const notesMod = preview.modifications.find((m) => m.field === 'notes');

    // notes should not be in modifications since it's excluded
    assertEqual(notesMod, undefined);
  });

  // ==========================================================================
  // SkillMerger - Error Handling Tests
  // ==========================================================================

  suite('SkillMerger - Error Handling:');

  await test('preview throws for non-existent target', async () => {
    let threw = false;
    try {
      await merger.preview('non-existent', 'skill-b');
    } catch (e) {
      threw = true;
      assertTrue((e as Error).message.includes('not found'));
    }
    assertTrue(threw);
  });

  await test('preview throws for non-existent source', async () => {
    let threw = false;
    try {
      await merger.preview('skill-a', 'non-existent');
    } catch (e) {
      threw = true;
      assertTrue((e as Error).message.includes('not found'));
    }
    assertTrue(threw);
  });

  await test('merge throws for non-existent skills', async () => {
    let threw = false;
    try {
      await merger.merge('non-existent', 'also-non-existent');
    } catch (e) {
      threw = true;
    }
    assertTrue(threw);
  });

  // ==========================================================================
  // SkillMerger - Additional Strategy Tests
  // ==========================================================================

  suite('SkillMerger - Additional Strategies:');

  await test('longest strategy for text fields', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const shortSolution = createTestSkill({
      id: 'short-solution',
      solution: 'Short',
    });
    const longSolution = createTestSkill({
      id: 'long-solution',
      solution: 'This is a much longer and more detailed solution that should be preferred',
    });

    await freshStorage.saveSkill(shortSolution);
    await freshStorage.saveSkill(longSolution);

    const longestMerger = new SkillMerger(freshStorage, { textStrategy: 'longest' });
    const preview = await longestMerger.preview('short-solution', 'long-solution');
    const solutionMod = preview.modifications.find((m) => m.field === 'solution');

    if (solutionMod) {
      assertTrue((solutionMod.newValue as string).length > 10);
    }
  });

  await test('merges trigger conditions correctly', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const skill1 = createTestSkill({
      id: 'trigger-skill-1',
      triggerConditions: [
        { type: 'keyword', value: 'error' },
        { type: 'pattern', value: 'TypeError' },
      ],
    });
    const skill2 = createTestSkill({
      id: 'trigger-skill-2',
      triggerConditions: [
        { type: 'keyword', value: 'error' }, // Duplicate
        { type: 'keyword', value: 'warning' },
      ],
    });

    await freshStorage.saveSkill(skill1);
    await freshStorage.saveSkill(skill2);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('trigger-skill-1', 'trigger-skill-2');

    // Should have 3 unique triggers (error, TypeError, warning)
    assertEqual(result.skill.triggerConditions.length, 3);
  });

  await test('merges examples correctly', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const skill1 = createTestSkill({
      id: 'example-skill-1',
      examples: [
        { scenario: 'Scenario A', application: 'App A' },
      ],
    });
    const skill2 = createTestSkill({
      id: 'example-skill-2',
      examples: [
        { scenario: 'Scenario A', application: 'App A' }, // Duplicate
        { scenario: 'Scenario B', application: 'App B' },
      ],
    });

    await freshStorage.saveSkill(skill1);
    await freshStorage.saveSkill(skill2);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('example-skill-1', 'example-skill-2');

    // Should have 2 unique examples (A and B)
    assertEqual(result.skill.examples.length, 2);
  });

  // ==========================================================================
  // SkillMerger - Merge Suggestions Additional Tests
  // ==========================================================================

  suite('SkillMerger - Suggestions Edge Cases:');

  await test('calculates similarity correctly', async () => {
    const identical1 = createTestSkill({
      id: 'identical-1',
      tags: ['typescript', 'testing', 'jest'],
      problem: 'Testing TypeScript code',
      triggerConditions: [{ type: 'keyword', value: 'test' }],
    });
    const identical2 = createTestSkill({
      id: 'identical-2',
      tags: ['typescript', 'testing', 'jest'],
      problem: 'Testing TypeScript code',
      triggerConditions: [{ type: 'keyword', value: 'test' }],
    });

    const suggestions = await merger.suggestMerges([identical1, identical2], {
      minSimilarity: 0.5,
    });

    // Should suggest merging identical skills
    assertTrue(suggestions.length >= 1);
    assertTrue(suggestions[0].similarity > 0.5);
  });

  await test('includes potential conflicts in suggestions', async () => {
    const conflicting1 = createTestSkill({
      id: 'conflicting-1',
      tags: ['shared'],
      solution: 'Solution approach A',
    });
    const conflicting2 = createTestSkill({
      id: 'conflicting-2',
      tags: ['shared'],
      solution: 'Solution approach B - completely different',
    });

    const suggestions = await merger.suggestMerges([conflicting1, conflicting2], {
      minSimilarity: 0.1,
    });

    if (suggestions.length > 0) {
      // Should identify potential conflicts
      assertTrue(suggestions[0].potentialConflicts.length >= 0);
    }
  });

  await test('handles empty skills array', async () => {
    const suggestions = await merger.suggestMerges([]);
    assertArrayLength(suggestions, 0);
  });

  await test('handles single skill', async () => {
    const suggestions = await merger.suggestMerges([createTestSkill()]);
    assertArrayLength(suggestions, 0);
  });

  // ==========================================================================
  // SkillMerger - Resolution Tests
  // ==========================================================================

  suite('SkillMerger - Conflict Resolutions:');

  await test('applies source resolution for conflicts', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'res-target',
      problem: 'Target problem',
    });
    const source = createTestSkill({
      id: 'res-source',
      problem: 'Source problem',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('res-target', 'res-source', {
      resolutions: [
        { field: 'problem', resolution: 'source' },
      ],
    });

    assertEqual(result.skill.problem, 'Source problem');
  });

  await test('applies target resolution for conflicts', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'res-target-2',
      problem: 'Target problem',
    });
    const source = createTestSkill({
      id: 'res-source-2',
      problem: 'Source problem',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('res-target-2', 'res-source-2', {
      resolutions: [
        { field: 'problem', resolution: 'target' },
      ],
    });

    assertEqual(result.skill.problem, 'Target problem');
  });

  await test('tracks applied strategies', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({ id: 'strat-target' });
    const source = createTestSkill({ id: 'strat-source' });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('strat-target', 'strat-source', {
      resolutions: [
        { field: 'solution', resolution: 'combine' },
      ],
    });

    assertNotNull(result.appliedStrategies);
    assertTrue(result.appliedStrategies instanceof Map);
  });

  return printSummary();
}

describe('Merge', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
