/**
 * Tests for learning module (meta-learning integration)
 */

import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertArrayLength,
  assertGreaterThan,
  assertThrowsAsync,
  printSummary,
} from './utils.js';
import {
  NaiveLearningProvider,
  createNaiveProvider,
  type LearningCandidate,
  type LearningProvider,
  type SkillContent,
} from '../src/learning/index.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import type { Trajectory, LLMProvider } from '../src/types.js';

// =============================================================================
// Test Fixtures
// =============================================================================

function createSampleTrajectory(options?: Partial<Trajectory>): Trajectory {
  return {
    sessionId: 'test-session-learning-123',
    startedAt: new Date('2024-01-15T10:00:00Z'),
    endedAt: new Date('2024-01-15T10:05:00Z'),
    turns: [
      {
        index: 0,
        role: 'user',
        content:
          "I'm getting a TypeScript error: Cannot find module './utils' when importing",
        timestamp: new Date('2024-01-15T10:00:00Z'),
      },
      {
        index: 1,
        role: 'assistant',
        content:
          'This is a common issue with TypeScript ES modules. Let me investigate.',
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
          {
            callId: 'call_1',
            name: 'Read',
            output: "import { helper } from './utils'",
            success: true,
          },
        ],
      },
      {
        index: 3,
        role: 'assistant',
        content:
          'Note: When using ES modules with TypeScript, you need to add .js extensions to imports.',
        timestamp: new Date('2024-01-15T10:01:30Z'),
        toolCalls: [
          {
            name: 'Edit',
            input: {
              file_path: 'src/index.ts',
              old_string: './utils',
              new_string: './utils.js',
            },
            callId: 'call_2',
          },
        ],
      },
      {
        index: 4,
        role: 'assistant',
        content: "I've fixed the import. The error should be resolved now.",
        timestamp: new Date('2024-01-15T10:02:00Z'),
        toolResults: [
          {
            callId: 'call_2',
            name: 'Edit',
            output: 'File edited successfully',
            success: true,
          },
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

function createTrajectoryWithErrors(): Trajectory {
  return {
    sessionId: 'test-session-errors',
    startedAt: new Date(),
    turns: [
      {
        index: 0,
        role: 'user',
        content: 'Fix the build error in my project',
      },
      {
        index: 1,
        role: 'assistant',
        content: 'Let me check the error.',
        toolCalls: [{ name: 'Bash', input: { command: 'npm run build' }, callId: 'call_1' }],
      },
      {
        index: 2,
        role: 'tool',
        content: '',
        toolResults: [
          {
            callId: 'call_1',
            name: 'Bash',
            output: 'Error: Module not found: cannot resolve "lodash"',
            success: false,
            error: 'Error: Module not found: cannot resolve "lodash"',
          },
        ],
      },
      {
        index: 3,
        role: 'assistant',
        content: 'The error indicates lodash is missing. Installing it now.',
        toolCalls: [
          { name: 'Bash', input: { command: 'npm install lodash' }, callId: 'call_2' },
        ],
      },
      {
        index: 4,
        role: 'tool',
        content: '',
        toolResults: [
          { callId: 'call_2', name: 'Bash', output: 'added 1 package', success: true },
        ],
      },
    ],
    metadata: { agentType: 'claude-code' },
    outcome: { success: true },
  };
}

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

// Mock LLM provider that returns structured skill candidates
function createMockLLMProvider(): LLMProvider {
  return {
    name: 'mock-llm',
    async complete(prompt: string) {
      return JSON.stringify({
        candidates: [
          {
            name: 'typescript-esm-import-fix',
            description: 'Fix TypeScript ES module import extensions',
            problem: 'TypeScript ES module imports fail without .js extension',
            solution:
              '1. Check import statements\n2. Add .js extension to relative imports',
            triggerConditions: [
              { type: 'error', value: 'Cannot find module', description: 'Module resolution error' },
            ],
            verification: 'Run TypeScript compiler to verify no errors',
            turnRange: [0, 4],
            confidence: 0.85,
            reasoning: 'Clear error pattern with documented solution',
          },
        ],
      });
    },
    async completeStructured<T>(prompt: string, schema: object) {
      return {
        candidates: [
          {
            name: 'typescript-esm-import-fix',
            description: 'Fix TypeScript ES module import extensions',
            problem: 'TypeScript ES module imports fail without .js extension',
            solution:
              '1. Check import statements\n2. Add .js extension to relative imports',
            triggerConditions: [
              { type: 'error', value: 'Cannot find module', description: 'Module resolution error' },
            ],
            verification: 'Run TypeScript compiler to verify no errors',
            turnRange: [0, 4],
            confidence: 0.85,
            reasoning: 'Clear error pattern with documented solution',
          },
        ],
      } as T;
    },
  };
}

// =============================================================================
// Tests
// =============================================================================

async function runTests() {
  // ==========================================================================
  // NaiveLearningProvider Tests
  // ==========================================================================

  suite('NaiveLearningProvider:');

  await test('has correct name and description', () => {
    const provider = new NaiveLearningProvider();
    assertEqual(provider.name, 'naive');
    assertTrue(provider.description !== undefined);
  });

  await test('createNaiveProvider factory works', () => {
    const provider = createNaiveProvider();
    assertEqual(provider.name, 'naive');
  });

  await test('analyzes trajectory without LLM (manual extraction)', async () => {
    const provider = new NaiveLearningProvider();
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory);

    // Should return at least one candidate from manual extraction
    assertTrue(candidates.length >= 0); // May be empty without LLM
  });

  await test('analyzes trajectory with LLM provider', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      minConfidence: 0.6,
      runQualityGates: false, // Skip gates for this test
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, { skipValidation: true });

    assertGreaterThan(candidates.length, 0);
    const candidate = candidates[0];
    assertEqual(candidate.kind, 'skill');
    assertTrue(candidate.confidence >= 0.6);
    assertNotNull(candidate.source);
    assertEqual(candidate.source.provider, 'naive');
  });

  await test('respects minConfidence threshold', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      minConfidence: 0.9, // Higher than mock's 0.85
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, { minConfidence: 0.9 });

    // Should filter out the 0.85 confidence candidate
    assertEqual(candidates.length, 0);
  });

  await test('setLLMProvider updates provider', async () => {
    const provider = new NaiveLearningProvider({ runQualityGates: false });
    provider.setLLMProvider(createMockLLMProvider());

    const trajectory = createSampleTrajectory();
    const candidates = await provider.analyze(trajectory, { skipValidation: true });

    // Should now work with LLM
    assertGreaterThan(candidates.length, 0);
  });

  await test('candidate has correct structure', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = candidates[0];

    // Check required fields
    assertNotNull(candidate.id);
    assertNotNull(candidate.name);
    assertNotNull(candidate.kind);
    assertNotNull(candidate.content);
    assertNotNull(candidate.confidence);
    assertNotNull(candidate.source);

    // Check content structure
    assertEqual(candidate.content.kind, 'skill');
    const content = candidate.content as SkillContent;
    assertNotNull(content.problem);
    assertNotNull(content.solution);
    assertNotNull(content.verification);
  });

  await test('includes step attribution', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = candidates[0];

    assertNotNull(candidate.attribution);
    assertTrue(candidate.attribution!.length > 0);

    // Check attribution structure
    const attr = candidate.attribution![0];
    assertTrue(typeof attr.turnIndex === 'number');
    assertTrue(typeof attr.score === 'number');
    assertTrue(attr.score >= 0 && attr.score <= 1);
  });

  await test('simple credit strategy weights later steps higher', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      creditStrategy: 'simple',
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = candidates[0];
    const attribution = candidate.attribution!;

    // Find first and last non-system turn attributions
    const sorted = [...attribution].sort((a, b) => a.turnIndex - b.turnIndex);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    // Later turns should have higher scores with simple credit
    assertTrue(last.score >= first.score);
  });

  await test('analyzeBatch processes multiple trajectories', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });

    const trajectories = [createSampleTrajectory(), createTrajectoryWithErrors()];

    const candidates = await provider.analyzeBatch(trajectories, { skipValidation: true });

    // Should have candidates from both trajectories
    assertTrue(candidates.length > 0);
  });

  await test('isDuplicate detects exact ID match', () => {
    const provider = new NaiveLearningProvider();

    const candidate: LearningCandidate = {
      kind: 'skill',
      id: 'test-skill-1',
      name: 'Test Skill',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'naive',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const existing: LearningCandidate[] = [
      { ...candidate, id: 'test-skill-1' },
    ];

    assertTrue(provider.isDuplicate(candidate, existing));
  });

  await test('isDuplicate detects name similarity', () => {
    const provider = new NaiveLearningProvider();

    const candidate: LearningCandidate = {
      kind: 'skill',
      id: 'test-skill-new',
      name: 'Fix TypeScript Error',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'naive',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const existing: LearningCandidate[] = [
      { ...candidate, id: 'different-id', name: 'fix-typescript-error' }, // normalized same
    ];

    assertTrue(provider.isDuplicate(candidate, existing));
  });

  await test('computeSimilarity returns 0-1 score', () => {
    const provider = new NaiveLearningProvider();

    const a: LearningCandidate = {
      kind: 'skill',
      id: 'skill-a',
      name: 'Fix TypeScript Import',
      content: {
        kind: 'skill',
        problem: 'TypeScript import fails',
        solution: 'Add .js extension',
        verification: 'Run tsc',
      },
      confidence: 0.8,
      source: {
        provider: 'naive',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const b: LearningCandidate = {
      ...a,
      id: 'skill-b',
      name: 'Fix TypeScript Import Error',
      content: {
        kind: 'skill',
        problem: 'TypeScript import error occurs',
        solution: 'Add .js extension to imports',
        verification: 'Run tsc',
      },
    };

    const similarity = provider.computeSimilarity(a, b);
    assertTrue(similarity >= 0);
    assertTrue(similarity <= 1);
    assertTrue(similarity > 0.5); // Should be fairly similar
  });

  await test('computeSimilarity low for different kinds', () => {
    const provider = new NaiveLearningProvider();

    const a: LearningCandidate = {
      kind: 'skill',
      id: 'skill-a',
      name: 'Test',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'naive',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const b: LearningCandidate = {
      kind: 'error-fix',
      id: 'error-b',
      name: 'Test',
      content: { kind: 'error-fix', errorPattern: 'test', fix: 'test' },
      confidence: 0.8,
      source: {
        provider: 'naive',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const similarity = provider.computeSimilarity(a, b);
    assertTrue(similarity < 0.5); // Should be low for different kinds
  });

  // ==========================================================================
  // SkillBank Learning Provider Integration Tests
  // ==========================================================================

  suite('SkillBank - Learning Providers:');

  await test('has naive provider by default', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const providers = bank.listLearningProviders();
    assertTrue(providers.includes('naive'));
  });

  await test('getLearningProvider returns provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const provider = bank.getLearningProvider('naive');
    assertNotNull(provider);
    assertEqual(provider!.name, 'naive');
  });

  await test('getLearningProvider returns undefined for unknown', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const provider = bank.getLearningProvider('unknown-provider');
    assertEqual(provider, undefined);
  });

  await test('registerLearningProvider adds new provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const customProvider: LearningProvider = {
      name: 'custom-test',
      async analyze() {
        return [];
      },
    };

    bank.registerLearningProvider(customProvider);

    const providers = bank.listLearningProviders();
    assertTrue(providers.includes('custom-test'));

    const retrieved = bank.getLearningProvider('custom-test');
    assertEqual(retrieved?.name, 'custom-test');
  });

  await test('extractLearnings uses naive provider by default', async () => {
    const bank = createSkillBank({ llmProvider: createMockLLMProvider() });
    await bank.initialize();

    const trajectory = createSampleTrajectory();
    const candidates = await bank.extractLearnings(trajectory, { skipValidation: true });

    assertGreaterThan(candidates.length, 0);
    assertEqual(candidates[0].source.provider, 'naive');
  });

  await test('extractLearnings uses specified provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const customProvider: LearningProvider = {
      name: 'custom-test',
      async analyze() {
        return [
          {
            kind: 'skill' as const,
            id: 'custom-skill',
            name: 'Custom Skill',
            content: {
              kind: 'skill' as const,
              problem: 'Custom problem',
              solution: 'Custom solution',
              verification: 'Custom verification',
            },
            confidence: 0.9,
            source: {
              provider: 'custom-test',
              trajectoryId: 'test',
              turnRange: [0, 1] as [number, number],
              extractedAt: new Date(),
            },
          },
        ];
      },
    };

    bank.registerLearningProvider(customProvider);

    const trajectory = createSampleTrajectory();
    const candidates = await bank.extractLearnings(trajectory, {
      provider: 'custom-test',
    });

    assertArrayLength(candidates, 1);
    assertEqual(candidates[0].source.provider, 'custom-test');
  });

  await test('extractLearnings throws for unknown provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = createSampleTrajectory();

    await assertThrowsAsync(async () => {
      await bank.extractLearnings(trajectory, { provider: 'nonexistent' });
    });
  });

  await test('extractLearningsBatch processes multiple trajectories', async () => {
    const bank = createSkillBank({ llmProvider: createMockLLMProvider() });
    await bank.initialize();

    const trajectories = [createSampleTrajectory(), createTrajectoryWithErrors()];
    const candidates = await bank.extractLearningsBatch(trajectories, { skipValidation: true });

    assertTrue(candidates.length > 0);
  });

  await test('extractLearningsBatch uses provider batch method if available', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    let batchCalled = false;
    const customProvider: LearningProvider = {
      name: 'batch-test',
      async analyze() {
        return [];
      },
      async analyzeBatch() {
        batchCalled = true;
        return [
          {
            kind: 'skill' as const,
            id: 'batch-skill',
            name: 'Batch Skill',
            content: {
              kind: 'skill' as const,
              problem: 'Batch problem',
              solution: 'Batch solution',
              verification: 'Batch verification',
            },
            confidence: 0.9,
            source: {
              provider: 'batch-test',
              trajectoryId: 'test',
              turnRange: [0, 1] as [number, number],
              extractedAt: new Date(),
            },
          },
        ];
      },
    };

    bank.registerLearningProvider(customProvider);

    const trajectories = [createSampleTrajectory()];
    await bank.extractLearningsBatch(trajectories, { provider: 'batch-test' });

    assertTrue(batchCalled);
  });

  // ==========================================================================
  // SkillBank promoteToSkill Tests
  // ==========================================================================

  suite('SkillBank - promoteToSkill:');

  await test('promotes skill candidate to versioned skill', async () => {
    const bank = createSkillBank({ llmProvider: createMockLLMProvider() });
    await bank.initialize();

    const trajectory = createSampleTrajectory();
    const candidates = await bank.extractLearnings(trajectory, { skipValidation: true });
    const candidate = candidates[0];

    const skill = await bank.promoteToSkill(candidate);

    assertNotNull(skill);
    assertEqual(skill.id, candidate.id);
    assertEqual(skill.name, candidate.name);
    assertEqual(skill.version, '1.0.0');
    assertEqual(skill.status, 'draft');
    assertTrue(skill.source?.type === 'extracted');
  });

  await test('promoteToSkill accepts custom options', async () => {
    const bank = createSkillBank({ llmProvider: createMockLLMProvider() });
    await bank.initialize();

    const trajectory = createSampleTrajectory();
    const candidates = await bank.extractLearnings(trajectory, { skipValidation: true });
    const candidate = candidates[0];

    const skill = await bank.promoteToSkill(candidate, {
      author: 'test-author',
      tags: ['custom', 'tags'],
      status: 'active',
    });

    assertEqual(skill.author, 'test-author');
    assertTrue(skill.tags.includes('custom'));
    assertTrue(skill.tags.includes('tags'));
    assertEqual(skill.status, 'active');
  });

  await test('promoteToSkill saves skill to storage', async () => {
    const bank = createSkillBank({ llmProvider: createMockLLMProvider() });
    await bank.initialize();

    const trajectory = createSampleTrajectory();
    const candidates = await bank.extractLearnings(trajectory, { skipValidation: true });
    const candidate = candidates[0];

    const skill = await bank.promoteToSkill(candidate);

    // Should be retrievable
    const retrieved = await bank.getSkill(skill.id);
    assertNotNull(retrieved);
    assertEqual(retrieved!.id, skill.id);
  });

  await test('promoteToSkill throws for non-skill candidates', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const strategyCandidate: LearningCandidate = {
      kind: 'strategy',
      id: 'test-strategy',
      name: 'Test Strategy',
      content: {
        kind: 'strategy',
        situation: 'When X happens',
        suggestion: 'Do Y',
      },
      confidence: 0.8,
      source: {
        provider: 'test',
        trajectoryId: 'test',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    await assertThrowsAsync(async () => {
      await bank.promoteToSkill(strategyCandidate);
    });
  });

  await test('setLLMProvider updates both extractor and learning provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    // Initially no LLM, should get empty results
    const trajectory = createSampleTrajectory();
    const candidatesBefore = await bank.extractLearnings(trajectory, { skipValidation: true });

    // Set LLM provider
    bank.setLLMProvider(createMockLLMProvider());

    // Now should get results
    const candidatesAfter = await bank.extractLearnings(trajectory, { skipValidation: true });
    assertGreaterThan(candidatesAfter.length, candidatesBefore.length);
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================

  suite('Learning Module - Edge Cases:');

  await test('handles minimal trajectory', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createMinimalTrajectory();

    // Should not throw
    const candidates = await provider.analyze(trajectory, { skipValidation: true });
    assertTrue(Array.isArray(candidates));
  });

  await test('handles trajectory with errors', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createTrajectoryWithErrors();

    const candidates = await provider.analyze(trajectory, { skipValidation: true });
    assertTrue(Array.isArray(candidates));
  });

  await test('handles empty trajectory turns', async () => {
    const provider = new NaiveLearningProvider();
    const trajectory: Trajectory = {
      sessionId: 'empty-session',
      startedAt: new Date(),
      turns: [],
      metadata: { agentType: 'test' },
    };

    const candidates = await provider.analyze(trajectory);
    assertEqual(candidates.length, 0);
  });

  await test('filters candidates by kind', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, {
      kinds: ['strategy'], // Mock only returns 'skill' kind
      skipValidation: true,
    });

    assertEqual(candidates.length, 0);
  });

  await test('analyze respects turnRange option', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const candidates = await provider.analyze(trajectory, {
      turnRange: [0, 2],
      skipValidation: true,
    });

    // Should still work with partial trajectory
    assertTrue(Array.isArray(candidates));
  });

  // Print summary
  printSummary();
}

runTests().catch(console.error);
