import { describe, it, expect } from 'vitest';
/**
 * Tests for skill extraction
 */

import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertArrayLength, assertGreaterThan, printSummary } from './utils.js';
import { ManualExtractor, AutomaticExtractor, QualityGateEvaluator, DEFAULT_QUALITY_GATES } from '../src/extraction/index.js';
import type { Trajectory, Skill, LLMProvider } from '../src/types.js';

// Sample trajectory for testing
function createSampleTrajectory(options?: Partial<Trajectory>): Trajectory {
  return {
    sessionId: 'test-session-123',
    startedAt: new Date('2024-01-15T10:00:00Z'),
    endedAt: new Date('2024-01-15T10:05:00Z'),
    turns: [
      {
        index: 0,
        role: 'user',
        content: 'I\'m getting a TypeScript error: Cannot find module \'./utils\' when importing',
        timestamp: new Date('2024-01-15T10:00:00Z'),
      },
      {
        index: 1,
        role: 'assistant',
        content: 'This is a common issue with TypeScript ES modules. Let me investigate.',
        timestamp: new Date('2024-01-15T10:00:30Z'),
        toolCalls: [
          { name: 'Read', input: { file_path: 'src/index.ts' }, callId: 'call_1' },
        ],
      },
      {
        index: 2,
        role: 'assistant',
        content: 'I found the issue. The import is missing the .js extension.',
        timestamp: new Date('2024-01-15T10:01:00Z'),
        toolResults: [
          { callId: 'call_1', name: 'Read', output: 'import { helper } from \'./utils\'', success: true },
        ],
      },
      {
        index: 3,
        role: 'assistant',
        content: 'Note: When using ES modules with TypeScript, you need to add .js extensions to imports.',
        timestamp: new Date('2024-01-15T10:01:30Z'),
        toolCalls: [
          { name: 'Edit', input: { file_path: 'src/index.ts', old_string: './utils', new_string: './utils.js' }, callId: 'call_2' },
        ],
      },
      {
        index: 4,
        role: 'assistant',
        content: 'I\'ve fixed the import. The error should be resolved now.',
        timestamp: new Date('2024-01-15T10:02:00Z'),
        toolResults: [
          { callId: 'call_2', name: 'Edit', output: 'File edited successfully', success: true },
        ],
      },
    ],
    metadata: {
      agentType: 'claude-code',
      model: 'claude-3-opus',
      workingDirectory: '/home/user/project',
    },
    outcome: {
      success: true,
      filesModified: ['src/index.ts'],
    },
    ...options,
  };
}

// Minimal trajectory for edge cases
function createMinimalTrajectory(): Trajectory {
  return {
    sessionId: 'minimal-session',
    startedAt: new Date(),
    turns: [
      { index: 0, role: 'user', content: 'Hello' },
      { index: 1, role: 'assistant', content: 'Hi there!' },
    ],
    metadata: { agentType: 'test' },
  };
}

async function runTests() {
  // ==========================================================================
  // QualityGateEvaluator Tests
  // ==========================================================================

  suite('QualityGateEvaluator:');

  await test('uses default gates', () => {
    const evaluator = new QualityGateEvaluator();
    const gates = evaluator.getGates();

    assertTrue(gates.length > 0);
    assertTrue(gates.some(g => g.name === 'reusability'));
    assertTrue(gates.some(g => g.name === 'non-trivial'));
    assertTrue(gates.some(g => g.name === 'specific-triggers'));
  });

  await test('accepts custom gates', () => {
    const customGates = [
      { name: 'custom-gate', type: 'custom' as const, description: 'A custom gate', required: true },
    ];
    const evaluator = new QualityGateEvaluator(customGates);
    const gates = evaluator.getGates();

    assertArrayLength(gates, 1);
    assertEqual(gates[0].name, 'custom-gate');
  });

  await test('evaluates skill with passing gates', async () => {
    const evaluator = new QualityGateEvaluator();
    const trajectory = createSampleTrajectory();

    const skill: Partial<Skill> = {
      description: 'Fix TypeScript ES module import errors',
      problem: 'When using ES modules with TypeScript, imports fail without .js extension',
      solution: '1. Add .js extension to all relative imports',
      triggerConditions: [
        { type: 'error', value: 'Cannot find module', description: 'Module not found error' },
      ],
    };

    const result = await evaluator.evaluate(skill, trajectory, [0, 4]);

    assertTrue(result.results.length > 0);
    // Each result should have required fields
    for (const gateResult of result.results) {
      assertNotNull(gateResult.gateName);
      assertTrue(typeof gateResult.passed === 'boolean');
      assertTrue(gateResult.score >= 0 && gateResult.score <= 1);
      assertNotNull(gateResult.explanation);
    }
  });

  await test('adds and removes gates', () => {
    const evaluator = new QualityGateEvaluator([]);

    evaluator.addGate({
      name: 'test-gate',
      type: 'custom',
      description: 'Test gate',
      required: false,
    });

    assertArrayLength(evaluator.getGates(), 1);

    assertTrue(evaluator.removeGate('test-gate'));
    assertArrayLength(evaluator.getGates(), 0);

    assertFalse(evaluator.removeGate('non-existent'));
  });

  await test('reusability gate checks for generic patterns', async () => {
    const evaluator = new QualityGateEvaluator(DEFAULT_QUALITY_GATES.filter(g => g.name === 'reusability'));
    const trajectory = createSampleTrajectory();

    // Skill with generic patterns (should score higher)
    const genericSkill: Partial<Skill> = {
      description: 'Fix common TypeScript error patterns',
      problem: 'When you encounter this error, it typically means...',
      triggerConditions: [{ type: 'error', value: 'Cannot find module' }],
    };

    const result = await evaluator.evaluate(genericSkill, trajectory, [0, 4]);
    const reusabilityResult = result.results.find(r => r.gateName === 'reusability');

    assertNotNull(reusabilityResult);
    assertGreaterThan(reusabilityResult!.score, 0);
  });

  await test('non-trivial gate checks for discovery patterns', async () => {
    const evaluator = new QualityGateEvaluator(DEFAULT_QUALITY_GATES.filter(g => g.name === 'non-trivial'));
    const trajectory = createSampleTrajectory();

    const skill: Partial<Skill> = {
      problem: 'A subtle issue that was discovered through investigation',
      solution: 'The workaround involves a non-obvious trick...',
    };

    const result = await evaluator.evaluate(skill, trajectory, [0, 4]);
    const nonTrivialResult = result.results.find(r => r.gateName === 'non-trivial');

    assertNotNull(nonTrivialResult);
    // Should get some score for having "subtle", "discovered", "workaround", "trick"
    assertGreaterThan(nonTrivialResult!.score, 0);
  });

  await test('specific-triggers gate requires trigger conditions', async () => {
    const evaluator = new QualityGateEvaluator(DEFAULT_QUALITY_GATES.filter(g => g.name === 'specific-triggers'));
    const trajectory = createSampleTrajectory();

    // Skill without triggers
    const noTriggersSkill: Partial<Skill> = {
      triggerConditions: [],
    };

    const result1 = await evaluator.evaluate(noTriggersSkill, trajectory, [0, 4]);
    assertFalse(result1.passed);

    // Skill with specific triggers
    const withTriggersSkill: Partial<Skill> = {
      triggerConditions: [
        { type: 'error', value: 'Cannot find module "./something"', description: 'Module resolution error' },
      ],
    };

    const result2 = await evaluator.evaluate(withTriggersSkill, trajectory, [0, 4]);
    const triggersResult = result2.results.find(r => r.gateName === 'specific-triggers');
    assertNotNull(triggersResult);
    assertGreaterThan(triggersResult!.score, 0);
  });

  // ==========================================================================
  // ManualExtractor Tests
  // ==========================================================================

  suite('ManualExtractor:');

  await test('extracts skill from trajectory', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, {
      suggestedName: 'typescript-esm-import-fix',
      skipValidation: true,
    });

    assertArrayLength(results, 1);
    assertTrue(results[0].success);
    assertNotNull(results[0].skill);

    const skill = results[0].skill!;
    assertEqual(skill.name, 'typescript-esm-import-fix');
    assertEqual(skill.version, '1.0.0');
    assertNotNull(skill.problem);
    assertNotNull(skill.solution);
  });

  await test('generates skill ID from name', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, {
      suggestedName: 'My Complex Skill Name!',
      skipValidation: true,
    });

    assertNotNull(results[0].skill);
    assertEqual(results[0].skill!.id, 'my-complex-skill-name');
  });

  await test('extracts problem from first user turn', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertTrue(results[0].skill!.problem.includes('TypeScript error'));
  });

  await test('builds solution from assistant turns', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertTrue(results[0].skill!.solution.length > 0);
    // Should include tool actions
    assertTrue(results[0].skill!.solution.includes('Edit file') || results[0].skill!.solution.includes('Read file'));
  });

  await test('infers trigger conditions from errors', async () => {
    const extractor = new ManualExtractor();
    const trajectoryWithError = createSampleTrajectory();
    trajectoryWithError.turns[0].content = 'Error: Cannot find module "./utils"';

    const results = await extractor.extract(trajectoryWithError, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertTrue(results[0].skill!.triggerConditions.length > 0);
  });

  await test('extracts with turn range', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, {
      turnRange: [0, 2],
      skipValidation: true,
    });

    assertNotNull(results[0].skill);
    assertEqual(results[0].sourceTrajectory.turnRange, [0, 2]);
  });

  await test('applies quality gates when not skipped', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, {
      suggestedName: 'test-skill',
      skipValidation: false,
    });

    assertArrayLength(results, 1);
    assertTrue(results[0].gateResults.length > 0);
  });

  await test('infers tags from content', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertTrue(results[0].skill!.tags.includes('typescript'));
  });

  await test('extracts notes from warnings', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();
    trajectory.turns[3].content = 'Note: When using ES modules with TypeScript, always add .js extensions.';

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertNotNull(results[0].skill!.notes);
    assertTrue(results[0].skill!.notes!.includes('Note:'));
  });

  await test('creates example from trajectory', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertTrue(results[0].skill!.examples.length > 0);
    assertEqual(results[0].skill!.examples[0].scenario, 'Original extraction context');
  });

  await test('sets correct source metadata', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertNotNull(results[0].skill);
    assertNotNull(results[0].skill!.source);
    assertEqual(results[0].skill!.source!.type, 'extracted');
    assertEqual(results[0].skill!.source!.sessionId, 'test-session-123');
  });

  await test('handles minimal trajectory', async () => {
    const extractor = new ManualExtractor();
    const trajectory = createMinimalTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertArrayLength(results, 1);
    assertTrue(results[0].success);
    assertNotNull(results[0].skill);
  });

  // ==========================================================================
  // AutomaticExtractor Tests
  // ==========================================================================

  suite('AutomaticExtractor:');

  await test('fails without LLM provider', async () => {
    const extractor = new AutomaticExtractor();
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory);

    assertArrayLength(results, 1);
    assertFalse(results[0].success);
    assertTrue(results[0].failureReason!.includes('No LLM provider'));
  });

  await test('extracts with mock LLM provider', async () => {
    const mockProvider: LLMProvider = {
      name: 'mock',
      async complete() {
        return JSON.stringify({
          candidates: [
            {
              name: 'auto-extracted-skill',
              description: 'Automatically extracted skill',
              problem: 'Test problem',
              solution: 'Test solution',
              triggerConditions: [{ type: 'error', value: 'Test error' }],
              verification: 'Test verification',
              turnRange: [0, 4],
              confidence: 0.85,
              reasoning: 'High confidence match',
            },
          ],
        });
      },
      async completeStructured<T>() {
        return {
          candidates: [
            {
              name: 'auto-extracted-skill',
              description: 'Automatically extracted skill',
              problem: 'Test problem',
              solution: 'Test solution',
              triggerConditions: [{ type: 'error', value: 'Test error' }],
              verification: 'Test verification',
              turnRange: [0, 4],
              confidence: 0.85,
              reasoning: 'High confidence match',
            },
          ],
        } as T;
      },
    };

    const extractor = new AutomaticExtractor({ llmProvider: mockProvider });
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertTrue(results.length > 0);
    assertTrue(results[0].success);
    assertNotNull(results[0].skill);
    assertEqual(results[0].skill!.name, 'auto-extracted-skill');
    assertEqual(results[0].confidence, 0.85);
  });

  await test('respects minimum confidence threshold', async () => {
    const mockProvider: LLMProvider = {
      name: 'mock',
      async complete() { return '{}'; },
      async completeStructured<T>() {
        return {
          candidates: [
            {
              name: 'low-confidence-skill',
              description: 'Low confidence',
              problem: 'Problem',
              solution: 'Solution',
              triggerConditions: [],
              verification: 'Verify',
              turnRange: [0, 1],
              confidence: 0.3, // Below default threshold
              reasoning: 'Low confidence',
            },
          ],
        } as T;
      },
    };

    const extractor = new AutomaticExtractor({
      llmProvider: mockProvider,
      minConfidence: 0.6,
    });
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory, { skipValidation: true });

    assertTrue(results.length > 0);
    assertFalse(results[0].success);
    assertTrue(results[0].failureReason!.includes('Confidence'));
  });

  await test('setLLMProvider updates provider', async () => {
    const extractor = new AutomaticExtractor();
    const trajectory = createSampleTrajectory();

    // Initially fails
    let results = await extractor.extract(trajectory);
    assertFalse(results[0].success);

    // Set provider
    extractor.setLLMProvider({
      name: 'new-provider',
      async complete() { return '{"candidates":[]}'; },
      async completeStructured<T>() { return { candidates: [] } as T; },
    });

    // Now doesn't fail due to missing provider (fails due to no candidates instead)
    results = await extractor.extract(trajectory);
    assertTrue(results[0].failureReason?.includes('No extractable skills') || results.length === 1);
  });

  await test('handles empty candidates', async () => {
    const mockProvider: LLMProvider = {
      name: 'mock',
      async complete() { return '{"candidates":[]}'; },
      async completeStructured<T>() { return { candidates: [] } as T; },
    };

    const extractor = new AutomaticExtractor({ llmProvider: mockProvider });
    const trajectory = createSampleTrajectory();

    const results = await extractor.extract(trajectory);

    assertArrayLength(results, 1);
    assertFalse(results[0].success);
    assertTrue(results[0].failureReason!.includes('No extractable skills'));
  });

  return printSummary();
}

describe('Extraction', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
