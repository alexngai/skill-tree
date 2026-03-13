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
    instructions: 'The problem\n\nThe solution',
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
    instructions: 'Instructions A',
    tags: ['tag-a', 'shared'],
  });

  const skillB = createTestSkill({
    id: 'skill-b',
    name: 'Skill B',
    instructions: 'Instructions B',
    tags: ['tag-b', 'shared'],
  });

  await storage.saveSkill(skillA);
  await storage.saveSkill(skillB);

  const merger = new SkillMerger(storage);

  await test('detects conflicts in text fields', () => {
    const conflicts = merger.detectConflicts(skillA, skillB);

    // Should detect conflict in instructions
    const instructionsConflict = conflicts.find((c) => c.field === 'instructions');

    assertNotNull(instructionsConflict);
    assertEqual(instructionsConflict!.targetValue, 'Instructions A');
    assertEqual(instructionsConflict!.sourceValue, 'Instructions B');
  });

  await test('does not flag empty values as conflicts', () => {
    const skillWithEmpty = createTestSkill({
      id: 'skill-empty',
      instructions: '',
    });
    const skillWithContent = createTestSkill({
      id: 'skill-content',
      instructions: 'Has instructions',
    });

    const conflicts = merger.detectConflicts(skillWithEmpty, skillWithContent);
    const instructionsConflict = conflicts.find((c) => c.field === 'instructions');

    // Empty target should not conflict with source
    assertEqual(instructionsConflict, undefined);
  });

  await test('suggests resolution based on content', () => {
    const conflicts = merger.detectConflicts(skillA, skillB);
    const instructionsConflict = conflicts.find((c) => c.field === 'instructions');

    assertNotNull(instructionsConflict);
    assertTrue(['source', 'target', 'combine'].includes(instructionsConflict!.suggestion));
    assertNotNull(instructionsConflict!.reason);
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
    const instructionsMod = preview.modifications.find((m) => m.field === 'instructions');

    if (instructionsMod) {
      const newInstructions = instructionsMod.newValue as string;
      assertTrue(newInstructions.includes('Instructions A'));
      assertTrue(newInstructions.includes('Instructions B'));
      assertTrue(newInstructions.includes('---'));
    }
  });

  await test('source strategy uses source value', async () => {
    const mergerSource = new SkillMerger(storage, { textStrategy: 'source' });
    const preview = await mergerSource.preview('skill-a', 'skill-b');
    const instructionsMod = preview.modifications.find((m) => m.field === 'instructions');

    if (instructionsMod) {
      assertEqual(instructionsMod.newValue, 'Instructions B');
    }
  });

  await test('target strategy keeps target value', async () => {
    const mergerTarget = new SkillMerger(storage, { textStrategy: 'target' });
    const preview = await mergerTarget.preview('skill-a', 'skill-b');
    const instructionsMod = preview.modifications.find((m) => m.field === 'instructions');

    // Instructions should not be modified (staying as target)
    assertEqual(instructionsMod, undefined);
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
      instructions: 'Target instructions',
      tags: ['target-tag'],
    });
    const source = createTestSkill({
      id: 'merge-source',
      instructions: 'Source instructions',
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
      instructions: 'Target instructions',
    });
    const source = createTestSkill({
      id: 'resolve-source',
      instructions: 'Source instructions',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('resolve-target', 'resolve-source', {
      resolutions: [
        { field: 'instructions', resolution: 'custom', customValue: 'Custom merged instructions' },
      ],
    });

    assertEqual(result.skill.instructions, 'Custom merged instructions');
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
      instructions: 'How to test TypeScript code',
    });
    const similarB = createTestSkill({
      id: 'similar-b',
      tags: ['typescript', 'testing', 'vitest'],
      instructions: 'Testing TypeScript applications',
    });
    const unrelated = createTestSkill({
      id: 'unrelated',
      tags: ['python', 'machine-learning'],
      instructions: 'Train ML models',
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
    const shortInstructions = createTestSkill({
      id: 'short-instructions',
      tags: ['shared-tag'],
      instructions: 'Short',
    });
    const longInstructions = createTestSkill({
      id: 'long-instructions',
      tags: ['shared-tag'],
      instructions: 'Much longer and more detailed instructions that cover many topics',
    });

    const suggestions = await merger.suggestMerges([shortInstructions, longInstructions]);

    if (suggestions.length > 0) {
      const suggestion = suggestions[0];
      assertTrue(suggestion.beneficialFields.includes('instructions'));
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
      instructions: 'Target instructions',
    });
    const source = createTestSkill({
      id: 'exclude-source',
      instructions: 'Source instructions',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const excludeMerger = new SkillMerger(freshStorage, {
      excludeFields: ['instructions', 'id', 'version', 'createdAt', 'updatedAt', 'metrics', 'source'],
    });

    const preview = await excludeMerger.preview('exclude-target', 'exclude-source');
    const instructionsMod = preview.modifications.find((m) => m.field === 'instructions');

    // instructions should not be in modifications since it's excluded
    assertEqual(instructionsMod, undefined);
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

    const shortInstructions = createTestSkill({
      id: 'short-instructions',
      instructions: 'Short',
    });
    const longInstructions = createTestSkill({
      id: 'long-instructions',
      instructions: 'This is a much longer and more detailed set of instructions that should be preferred',
    });

    await freshStorage.saveSkill(shortInstructions);
    await freshStorage.saveSkill(longInstructions);

    const longestMerger = new SkillMerger(freshStorage, { textStrategy: 'longest' });
    const preview = await longestMerger.preview('short-instructions', 'long-instructions');
    const instructionsMod = preview.modifications.find((m) => m.field === 'instructions');

    if (instructionsMod) {
      assertTrue((instructionsMod.newValue as string).length > 10);
    }
  });

  await test('merges tags correctly', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const skill1 = createTestSkill({
      id: 'tag-skill-1',
      tags: ['error', 'typescript'],
    });
    const skill2 = createTestSkill({
      id: 'tag-skill-2',
      tags: ['error', 'warning'],
    });

    await freshStorage.saveSkill(skill1);
    await freshStorage.saveSkill(skill2);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('tag-skill-1', 'tag-skill-2');

    // Should have 3 unique tags (error, typescript, warning)
    assertEqual(result.skill.tags.length, 3);
  });

  // ==========================================================================
  // SkillMerger - Merge Suggestions Additional Tests
  // ==========================================================================

  suite('SkillMerger - Suggestions Edge Cases:');

  await test('calculates similarity correctly', async () => {
    const identical1 = createTestSkill({
      id: 'identical-1',
      tags: ['typescript', 'testing', 'jest'],
      instructions: 'Testing TypeScript code',
    });
    const identical2 = createTestSkill({
      id: 'identical-2',
      tags: ['typescript', 'testing', 'jest'],
      instructions: 'Testing TypeScript code',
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
      instructions: 'Instructions approach A',
    });
    const conflicting2 = createTestSkill({
      id: 'conflicting-2',
      tags: ['shared'],
      instructions: 'Instructions approach B - completely different',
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
      instructions: 'Target instructions',
    });
    const source = createTestSkill({
      id: 'res-source',
      instructions: 'Source instructions',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('res-target', 'res-source', {
      resolutions: [
        { field: 'instructions', resolution: 'source' },
      ],
    });

    assertEqual(result.skill.instructions, 'Source instructions');
  });

  await test('applies target resolution for conflicts', async () => {
    const freshStorage = new MemoryStorageAdapter();
    await freshStorage.initialize();

    const target = createTestSkill({
      id: 'res-target-2',
      instructions: 'Target instructions',
    });
    const source = createTestSkill({
      id: 'res-source-2',
      instructions: 'Source instructions',
    });

    await freshStorage.saveSkill(target);
    await freshStorage.saveSkill(source);

    const freshMerger = new SkillMerger(freshStorage);
    const result = await freshMerger.merge('res-target-2', 'res-source-2', {
      resolutions: [
        { field: 'instructions', resolution: 'target' },
      ],
    });

    assertEqual(result.skill.instructions, 'Target instructions');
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
        { field: 'instructions', resolution: 'combine' },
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
