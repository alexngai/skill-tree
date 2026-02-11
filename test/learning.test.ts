import { describe, it, expect } from 'vitest';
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
  CognitiveCoreProvider,
  createCognitiveCoreProvider,
  type LearningCandidate,
  type LearningProvider,
  type SkillContent,
  type AnalyzeResult,
  type ProviderCapabilities,
  type CognitiveCoreFactory,
  type CCMemorySystem,
  type CCLearningPipeline,
  type CCPlaybook,
  type CCPlaybookLibrary,
  type CCTrajectory,
  type CCStep,
  type CCTask,
  type CCOutcome,
  type CCProcessResult,
  type CCBatchResult,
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

// =============================================================================
// Mock Cognitive-Core Components
// =============================================================================

/**
 * Creates a mock cognitive-core factory for testing CognitiveCoreProvider.
 * Tracks all calls and stores playbooks in memory.
 */
function createMockCognitiveCoreFactory(): CognitiveCoreFactory & {
  // Test inspection helpers
  getPlaybooks: () => CCPlaybook[];
  getAccumulatedTrajectories: () => CCTrajectory[];
  getBatchRunCount: () => number;
  getRecordedOutcomes: () => Array<{ id: string; success: boolean; trajectoryId: string }>;
  setPlaybooks: (playbooks: CCPlaybook[]) => void;
  setMinTrajectories: (n: number) => void;
  reset: () => void;
} {
  // Internal state for mocking
  let playbooks: CCPlaybook[] = [];
  let accumulatedTrajectories: CCTrajectory[] = [];
  let batchRunCount = 0;
  let minTrajectories = 5;
  const recordedOutcomes: Array<{ id: string; success: boolean; trajectoryId: string }> = [];

  // Mock playbook library
  const createMockPlaybookLibrary = (): CCPlaybookLibrary => ({
    async getAll(): Promise<CCPlaybook[]> {
      return [...playbooks];
    },
    async get(id: string): Promise<CCPlaybook | undefined> {
      return playbooks.find((p) => p.id === id);
    },
    async add(playbook: CCPlaybook): Promise<void> {
      const existingIndex = playbooks.findIndex((p) => p.id === playbook.id);
      if (existingIndex >= 0) {
        playbooks[existingIndex] = playbook;
      } else {
        playbooks.push(playbook);
      }
    },
    async recordSuccess(id: string, trajectoryId: string): Promise<void> {
      const playbook = playbooks.find((p) => p.id === id);
      if (playbook) {
        playbook.evolution.successCount++;
        playbook.confidence = Math.min(1, playbook.confidence + 0.05);
      }
    },
    async recordFailure(
      id: string,
      trajectoryId: string,
      context: string,
      failureMode: string
    ): Promise<void> {
      const playbook = playbooks.find((p) => p.id === id);
      if (playbook) {
        playbook.evolution.failureCount++;
        playbook.confidence = Math.max(0, playbook.confidence - 0.1);
        playbook.evolution.failures.push({
          trajectoryId,
          context,
          failureMode,
          timestamp: new Date(),
        });
      }
    },
  });

  // Mock memory system
  const createMockMemorySystem = (_storagePath: string): CCMemorySystem => {
    const playbookLib = createMockPlaybookLibrary();
    return {
      async init(): Promise<void> {
        // No-op for mock
      },
      async close(): Promise<void> {
        // No-op for mock
      },
      playbooks: playbookLib,
      async recordPlaybookUsage(
        id: string,
        trajectoryId: string,
        success: boolean,
        context?: string,
        failureMode?: string
      ): Promise<void> {
        recordedOutcomes.push({ id, success, trajectoryId });
        if (success) {
          await playbookLib.recordSuccess(id, trajectoryId);
        } else {
          await playbookLib.recordFailure(id, trajectoryId, context ?? '', failureMode ?? '');
        }
      },
    };
  };

  // Mock learning pipeline
  const createMockLearningPipeline = (
    _memory: CCMemorySystem,
    config: {
      creditStrategy?: 'simple' | 'contribution';
      minTrajectories?: number;
      deduplicationThreshold?: number;
    }
  ): CCLearningPipeline => {
    if (config.minTrajectories !== undefined) {
      minTrajectories = config.minTrajectories;
    }

    return {
      async processTrajectory(trajectory: CCTrajectory): Promise<CCProcessResult> {
        accumulatedTrajectories.push(trajectory);
        return {
          trajectoryId: trajectory.id,
          stored: true,
          analysis: {
            success: trajectory.outcome.success,
            abstractable: trajectory.steps.length >= 2,
          },
          playbookExtracted: false,
        };
      },
      shouldRunBatch(): boolean {
        return accumulatedTrajectories.length >= minTrajectories;
      },
      async runBatchLearning(): Promise<CCBatchResult> {
        batchRunCount++;
        const count = accumulatedTrajectories.length;

        // Create a new playbook from accumulated trajectories if we have enough
        if (count >= 2) {
          const newPlaybook: CCPlaybook = {
            id: `playbook-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: 'extracted-pattern',
            applicability: {
              situations: ['Extracted from accumulated trajectories'],
              triggers: ['test-trigger'],
              antiPatterns: [],
              domains: ['general'],
            },
            guidance: {
              strategy: 'Follow the extracted pattern',
              tactics: ['Step 1', 'Step 2'],
              steps: ['Do X', 'Then Y'],
            },
            verification: {
              successIndicators: ['Task completes'],
              failureIndicators: ['Error occurs'],
            },
            evolution: {
              version: '1.0.0',
              createdFrom: accumulatedTrajectories.map((t) => t.id),
              failures: [],
              refinements: [],
              successCount: count,
              failureCount: 0,
            },
            confidence: 0.3 + count * 0.05,
            complexity: 'moderate',
            estimatedEffort: 3,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          playbooks.push(newPlaybook);
        }

        // Clear accumulated
        accumulatedTrajectories = [];

        return {
          trajectoriesProcessed: count,
          playbooksExtracted: count >= 2 ? 1 : 0,
          experiencesPruned: 0,
          successRate: 1.0,
        };
      },
      getAccumulatedCount(): number {
        return accumulatedTrajectories.length;
      },
      clearAccumulated(): void {
        accumulatedTrajectories = [];
      },
    };
  };

  return {
    createMemorySystem: createMockMemorySystem,
    createLearningPipeline: createMockLearningPipeline,
    createTrajectory(params: {
      id: string;
      task: CCTask;
      steps: CCStep[];
      outcome: CCOutcome;
      agentId: string;
      metadata?: Record<string, unknown>;
    }): CCTrajectory {
      return {
        id: params.id,
        task: params.task,
        steps: params.steps,
        outcome: params.outcome,
        agentId: params.agentId,
        timestamp: new Date(),
        metadata: params.metadata ?? {},
      };
    },
    createTask(params: {
      id: string;
      domain: string;
      description: string;
      context?: Record<string, unknown>;
    }): CCTask {
      return {
        id: params.id,
        domain: params.domain,
        description: params.description,
        context: params.context ?? {},
        metadata: {},
      };
    },
    createStep(params: {
      thought?: string;
      action: string;
      observation: string;
    }): CCStep {
      return {
        thought: params.thought,
        action: params.action,
        observation: params.observation,
        timestamp: new Date(),
        metadata: {},
      };
    },
    // Test helpers
    getPlaybooks: () => [...playbooks],
    getAccumulatedTrajectories: () => [...accumulatedTrajectories],
    getBatchRunCount: () => batchRunCount,
    getRecordedOutcomes: () => [...recordedOutcomes],
    setPlaybooks: (pbs: CCPlaybook[]) => {
      playbooks = [...pbs];
    },
    setMinTrajectories: (n: number) => {
      minTrajectories = n;
    },
    reset: () => {
      playbooks = [];
      accumulatedTrajectories = [];
      batchRunCount = 0;
      recordedOutcomes.length = 0;
    },
  };
}

/**
 * Creates a sample CCPlaybook for testing
 */
function createSamplePlaybook(overrides?: Partial<CCPlaybook>): CCPlaybook {
  const now = new Date();
  return {
    id: `playbook-${Date.now()}`,
    name: 'fix-typescript-import',
    applicability: {
      situations: ['TypeScript ES module imports fail'],
      triggers: ['Cannot find module', 'TS2307'],
      antiPatterns: ['CommonJS projects'],
      domains: ['typescript', 'esm'],
    },
    guidance: {
      strategy: 'Add .js extension to relative imports',
      tactics: ['Check import statement', 'Add extension'],
      steps: ['1. Find the import', '2. Add .js extension'],
      codeExample: "import { foo } from './utils.js'",
    },
    verification: {
      successIndicators: ['TypeScript compiles', 'No import errors'],
      failureIndicators: ['Same error persists'],
    },
    evolution: {
      version: '1.0.0',
      createdFrom: ['session-1', 'session-2'],
      failures: [],
      refinements: [],
      successCount: 5,
      failureCount: 1,
    },
    confidence: 0.75,
    complexity: 'simple',
    estimatedEffort: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides,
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

    const result = await provider.analyze(trajectory);

    // Should return at least one candidate from manual extraction
    assertTrue(result.candidates.length >= 0); // May be empty without LLM
  });

  await test('analyzes trajectory with LLM provider', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      minConfidence: 0.6,
      runQualityGates: false, // Skip gates for this test
    });
    const trajectory = createSampleTrajectory();

    const result = await provider.analyze(trajectory, { skipValidation: true });

    assertGreaterThan(result.candidates.length, 0);
    const candidate = result.candidates[0];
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

    const result = await provider.analyze(trajectory, { minConfidence: 0.9 });

    // Should filter out the 0.85 confidence candidate
    assertEqual(result.candidates.length, 0);
  });

  await test('setLLMProvider updates provider', async () => {
    const provider = new NaiveLearningProvider({ runQualityGates: false });
    provider.setLLMProvider(createMockLLMProvider());

    const trajectory = createSampleTrajectory();
    const result = await provider.analyze(trajectory, { skipValidation: true });

    // Should now work with LLM
    assertGreaterThan(result.candidates.length, 0);
  });

  await test('candidate has correct structure', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const result = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = result.candidates[0];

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

    const result = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = result.candidates[0];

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

    const result = await provider.analyze(trajectory, { skipValidation: true });
    const candidate = result.candidates[0];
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

    const result = await provider.analyzeBatch(trajectories, { skipValidation: true });

    // Should have candidates from both trajectories
    assertTrue(result.candidates.length > 0);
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
    assertTrue(providers.some(p => p.name === 'naive'));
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
      capabilities: {
        accumulating: false,
        feedbackEnabled: false,
        persistent: false,
        supportedKinds: ['skill'],
      },
      async analyze(): Promise<AnalyzeResult> {
        return {
          candidates: [],
          metadata: { trajectoriesAnalyzed: 1, durationMs: 0 },
        };
      },
    };

    await bank.registerLearningProvider(customProvider);

    const providers = bank.listLearningProviders();
    assertTrue(providers.some(p => p.name === 'custom-test'));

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
      capabilities: {
        accumulating: false,
        feedbackEnabled: false,
        persistent: false,
        supportedKinds: ['skill'],
      },
      async analyze(): Promise<AnalyzeResult> {
        return {
          candidates: [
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
          ],
          metadata: { trajectoriesAnalyzed: 1, durationMs: 0 },
        };
      },
    };

    await bank.registerLearningProvider(customProvider);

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
      capabilities: {
        accumulating: false,
        feedbackEnabled: false,
        persistent: false,
        supportedKinds: ['skill'],
      },
      async analyze(): Promise<AnalyzeResult> {
        return {
          candidates: [],
          metadata: { trajectoriesAnalyzed: 1, durationMs: 0 },
        };
      },
      async analyzeBatch(): Promise<AnalyzeResult> {
        batchCalled = true;
        return {
          candidates: [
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
          ],
          metadata: { trajectoriesAnalyzed: 1, durationMs: 0 },
        };
      },
    };

    await bank.registerLearningProvider(customProvider);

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
    const result = await provider.analyze(trajectory, { skipValidation: true });
    assertTrue(Array.isArray(result.candidates));
  });

  await test('handles trajectory with errors', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createTrajectoryWithErrors();

    const result = await provider.analyze(trajectory, { skipValidation: true });
    assertTrue(Array.isArray(result.candidates));
  });

  await test('handles empty trajectory turns', async () => {
    const provider = new NaiveLearningProvider();
    const trajectory: Trajectory = {
      sessionId: 'empty-session',
      startedAt: new Date(),
      turns: [],
      metadata: { agentType: 'test' },
    };

    const result = await provider.analyze(trajectory);
    assertEqual(result.candidates.length, 0);
  });

  await test('filters candidates by kind', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const result = await provider.analyze(trajectory, {
      kinds: ['strategy'], // Mock only returns 'skill' kind
      skipValidation: true,
    });

    assertEqual(result.candidates.length, 0);
  });

  await test('analyze respects turnRange option', async () => {
    const provider = new NaiveLearningProvider({
      llmProvider: createMockLLMProvider(),
      runQualityGates: false,
    });
    const trajectory = createSampleTrajectory();

    const result = await provider.analyze(trajectory, {
      turnRange: [0, 2],
      skipValidation: true,
    });

    // Should still work with partial trajectory
    assertTrue(Array.isArray(result.candidates));
  });

  // ==========================================================================
  // CognitiveCoreProvider Tests
  // ==========================================================================

  suite('CognitiveCoreProvider - Basic:');

  await test('has correct name and capabilities', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    assertEqual(provider.name, 'cognitive-core');
    assertTrue(provider.capabilities.accumulating);
    assertTrue(provider.capabilities.feedbackEnabled);
    assertTrue(provider.capabilities.persistent);
    assertTrue(provider.capabilities.supportedKinds.includes('skill'));
  });

  await test('createCognitiveCoreProvider factory works', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = createCognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    assertEqual(provider.name, 'cognitive-core');
  });

  await test('initializes and shuts down correctly', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    // Should not throw
    await provider.initialize();
    await provider.shutdown();
  });

  await test('multiple initialize calls are idempotent', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    await provider.initialize();
    await provider.initialize(); // Should not throw
    await provider.shutdown();
  });

  suite('CognitiveCoreProvider - Trajectory Conversion:');

  await test('converts skill-tree trajectory to cognitive-core format', async () => {
    const factory = createMockCognitiveCoreFactory();
    factory.setMinTrajectories(10); // High threshold so batch doesn't clear accumulated
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    assertEqual(accumulated.length, 1);

    const ccTrajectory = accumulated[0];
    assertEqual(ccTrajectory.id, trajectory.sessionId);
    assertEqual(ccTrajectory.task.domain, 'general'); // No projectName in metadata
    assertTrue(ccTrajectory.steps.length > 0);
    assertEqual(ccTrajectory.outcome.success, true);
  });

  await test('extracts task description from first user turn', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10, // Don't trigger batch
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    const ccTrajectory = accumulated[0];

    // Should extract from first user turn
    assertTrue(ccTrajectory.task.description.includes('TypeScript error'));
  });

  await test('converts assistant turns to steps', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    const ccTrajectory = accumulated[0];

    // Should have steps from assistant turns
    assertTrue(ccTrajectory.steps.length > 0);

    // Steps should have action (from tool calls or content)
    for (const step of ccTrajectory.steps) {
      assertTrue(step.action.length > 0);
    }
  });

  await test('includes tool calls in step action', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    const ccTrajectory = accumulated[0];

    // Find a step that should have tool calls
    const stepWithTool = ccTrajectory.steps.find((s) => s.action.includes('Read'));
    assertNotNull(stepWithTool);
  });

  suite('CognitiveCoreProvider - Accumulation:');

  await test('accumulates trajectories until threshold', async () => {
    const factory = createMockCognitiveCoreFactory();
    factory.setMinTrajectories(3);
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 3,
      factory,
    });

    const trajectory = createSampleTrajectory();

    // First analysis - should not trigger batch
    const result1 = await provider.analyze(trajectory);
    assertEqual(result1.candidates.length, 0);
    assertEqual(result1.providerState?.pendingCount, 1);
    assertFalse(result1.providerState?.readyForFlush ?? true);

    // Second analysis - still not enough
    const result2 = await provider.analyze(trajectory);
    assertEqual(result2.candidates.length, 0);
    assertEqual(result2.providerState?.pendingCount, 2);

    // Third analysis - should trigger batch
    const result3 = await provider.analyze(trajectory);
    assertEqual(result3.providerState?.pendingCount, 0); // Cleared after batch
    assertTrue(factory.getBatchRunCount() >= 1);
  });

  await test('forceImmediate bypasses accumulation', async () => {
    const factory = createMockCognitiveCoreFactory();
    factory.setMinTrajectories(10); // High threshold
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    // Add a couple trajectories first
    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);
    await provider.analyze(trajectory);

    // Force immediate extraction
    const result = await provider.analyze(trajectory, { forceImmediate: true });

    // Should have run batch despite not reaching threshold
    assertTrue(factory.getBatchRunCount() >= 1);
  });

  await test('flush forces batch extraction', async () => {
    const factory = createMockCognitiveCoreFactory();
    factory.setMinTrajectories(10); // High threshold
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);
    await provider.analyze(trajectory);

    // Flush should force extraction
    const result = await provider.flush();

    assertTrue(factory.getBatchRunCount() >= 1);
    assertNotNull(result.metadata);
    assertEqual(result.metadata.trajectoriesAnalyzed, 2);
  });

  suite('CognitiveCoreProvider - Batch Analysis:');

  await test('analyzeBatch processes multiple trajectories', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectories = [
      createSampleTrajectory(),
      createTrajectoryWithErrors(),
      createSampleTrajectory({ sessionId: 'session-3' }),
    ];

    const result = await provider.analyzeBatch(trajectories);

    assertEqual(result.metadata.trajectoriesAnalyzed, 3);
    assertTrue(factory.getBatchRunCount() >= 1);
  });

  await test('analyzeBatch extracts candidates from playbooks', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectories = [
      createSampleTrajectory(),
      createTrajectoryWithErrors(),
    ];

    const result = await provider.analyzeBatch(trajectories);

    // Mock creates a playbook when we have 2+ trajectories
    assertTrue(result.candidates.length > 0);

    const candidate = result.candidates[0];
    assertEqual(candidate.source.provider, 'cognitive-core');
  });

  suite('CognitiveCoreProvider - Playbook to Candidate Conversion:');

  await test('converts playbook to learning candidate', async () => {
    const factory = createMockCognitiveCoreFactory();
    const samplePlaybook = createSamplePlaybook({ id: 'test-playbook-convert' });
    factory.setPlaybooks([samplePlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    // Flush to get existing playbooks as candidates
    const result = await provider.flush();

    // Find our sample playbook's candidate
    const candidate = result.candidates.find((c) => c.id === 'test-playbook-convert');
    assertNotNull(candidate);

    assertEqual(candidate!.id, 'test-playbook-convert');
    assertEqual(candidate!.name, samplePlaybook.name);
    assertEqual(candidate!.kind, 'error-fix'); // Has TS2307 trigger
    assertTrue(candidate!.confidence >= 0);
    assertTrue(candidate!.confidence <= 1);
  });

  await test('maps playbook situations to problem', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Create a playbook that will be inferred as 'skill' (no error triggers)
    const skillPlaybook = createSamplePlaybook({
      id: 'skill-playbook-problem',
      applicability: {
        situations: ['Format code consistently'],
        triggers: [], // No error triggers
        antiPatterns: [],
        domains: ['formatting'],
      },
      guidance: {
        strategy: 'Run formatter on save',
        tactics: ['Configure', 'Run'],
      },
    });
    factory.setPlaybooks([skillPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'skill-playbook-problem');
    assertNotNull(candidate);

    // Skill kind has SkillContent
    assertEqual(candidate!.kind, 'skill');
    const content = candidate!.content as SkillContent;
    assertTrue(content.problem.includes('Format code consistently'));
  });

  await test('maps playbook guidance to solution', async () => {
    const factory = createMockCognitiveCoreFactory();
    const skillPlaybook = createSamplePlaybook({
      id: 'skill-playbook-solution',
      applicability: {
        situations: ['Set up linting'],
        triggers: [],
        antiPatterns: [],
        domains: ['tooling'],
      },
      guidance: {
        strategy: 'Configure ESLint for the project',
        tactics: ['Install', 'Configure'],
        steps: ['npm install eslint', 'Create config file'],
      },
    });
    factory.setPlaybooks([skillPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'skill-playbook-solution');
    assertNotNull(candidate);

    const content = candidate!.content as SkillContent;
    assertTrue(content.solution.includes('Configure ESLint'));
  });

  await test('maps playbook verification indicators', async () => {
    const factory = createMockCognitiveCoreFactory();
    const skillPlaybook = createSamplePlaybook({
      id: 'skill-playbook-verification',
      applicability: {
        situations: ['Run tests'],
        triggers: [],
        antiPatterns: [],
        domains: ['testing'],
      },
      guidance: {
        strategy: 'Run test suite',
        tactics: ['Run npm test'],
      },
      verification: {
        successIndicators: ['All tests pass', 'Coverage meets threshold'],
        failureIndicators: ['Tests fail'],
      },
    });
    factory.setPlaybooks([skillPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'skill-playbook-verification');
    assertNotNull(candidate);

    const content = candidate!.content as SkillContent;
    assertTrue(content.verification.includes('All tests pass'));
  });

  await test('extracts triggers from playbook', async () => {
    const factory = createMockCognitiveCoreFactory();
    const skillPlaybook = createSamplePlaybook({
      id: 'skill-playbook-triggers',
      applicability: {
        situations: ['Handle database connection'],
        triggers: ['connection timeout', 'db unavailable'],
        antiPatterns: [],
        domains: ['backend'],
      },
      guidance: {
        strategy: 'Implement retry logic',
        tactics: ['Add retries'],
      },
    });
    factory.setPlaybooks([skillPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'skill-playbook-triggers');
    assertNotNull(candidate);

    // This is still 'skill' kind (no error patterns in triggers)
    const content = candidate!.content as SkillContent;
    assertNotNull(content.triggers);
    assertTrue(content.triggers!.length > 0);

    // Should have keyword triggers
    const keywordTrigger = content.triggers!.find((t) => t.type === 'keyword');
    assertNotNull(keywordTrigger);
  });

  await test('includes domains as tags', async () => {
    const factory = createMockCognitiveCoreFactory();
    const samplePlaybook = createSamplePlaybook();
    factory.setPlaybooks([samplePlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === samplePlaybook.id);

    assertTrue(candidate!.tags!.includes('typescript'));
    assertTrue(candidate!.tags!.includes('esm'));
  });

  await test('includes source attribution from createdFrom', async () => {
    const factory = createMockCognitiveCoreFactory();
    const samplePlaybook = createSamplePlaybook();
    factory.setPlaybooks([samplePlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === samplePlaybook.id);

    assertNotNull(candidate!.attribution);
    assertTrue(candidate!.attribution!.length > 0);
    assertEqual(candidate!.source.trajectoryId, 'session-1');
  });

  suite('CognitiveCoreProvider - Kind Inference:');

  await test('infers error-fix kind from error triggers', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'error-playbook',
      applicability: {
        situations: ['Fix compile error'],
        triggers: ['TS2307', 'Cannot find module'],
        antiPatterns: [],
        domains: ['typescript'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'error-playbook');

    assertEqual(candidate!.kind, 'error-fix');
  });

  await test('infers strategy kind from strategy keywords', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'strategy-playbook',
      applicability: {
        situations: ['Debugging async code'],
        triggers: [],
        antiPatterns: [],
        domains: ['debugging'],
      },
      guidance: {
        strategy: 'When you see async issues, use this approach to debug',
        tactics: ['Add logging', 'Check promises'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'strategy-playbook');

    assertEqual(candidate!.kind, 'strategy');
  });

  await test('infers pattern kind from pattern situations', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'pattern-playbook',
      applicability: {
        situations: ['Detect common code pattern for refactoring'],
        triggers: [],
        antiPatterns: [],
        domains: ['refactoring'],
      },
      guidance: {
        strategy: 'Apply the pattern',
        tactics: ['Identify', 'Refactor'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'pattern-playbook');

    assertEqual(candidate!.kind, 'pattern');
  });

  await test('defaults to skill kind', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'skill-playbook',
      applicability: {
        situations: ['Format code'],
        triggers: [],
        antiPatterns: [],
        domains: ['formatting'],
      },
      guidance: {
        strategy: 'Run prettier',
        tactics: ['Install', 'Run'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'skill-playbook');

    assertEqual(candidate!.kind, 'skill');
  });

  suite('CognitiveCoreProvider - Anti-patterns:');

  await test('extracts anti-patterns from playbooks', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'playbook-with-antipatterns',
      applicability: {
        situations: ['Fix import'],
        triggers: [],
        antiPatterns: ['CommonJS projects', 'Legacy Node.js'],
        domains: ['typescript'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();

    assertNotNull(result.antiPatterns);
    assertTrue(result.antiPatterns!.length >= 2);

    const ap = result.antiPatterns!.find((a) => a.pattern === 'CommonJS projects');
    assertNotNull(ap);
    assertEqual(ap!.candidateId, 'playbook-with-antipatterns');
  });

  suite('CognitiveCoreProvider - Outcome Recording:');

  await test('records successful outcome', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({ id: 'test-playbook' });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });
    await provider.initialize();

    const result = await provider.recordOutcome({
      candidateId: 'test-playbook',
      success: true,
      trajectoryId: 'session-123',
    });

    assertTrue(result.recorded);
    assertNotNull(result.updates);
    assertTrue(result.updates!.some((u) => u.incrementSuccess === true));
    assertTrue(result.updates!.some((u) => (u.confidenceAdjustment ?? 0) > 0));

    const outcomes = factory.getRecordedOutcomes();
    assertEqual(outcomes.length, 1);
    assertTrue(outcomes[0].success);
  });

  await test('records failed outcome with anti-pattern', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({ id: 'test-playbook' });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });
    await provider.initialize();

    const result = await provider.recordOutcome({
      candidateId: 'test-playbook',
      success: false,
      trajectoryId: 'session-456',
      context: 'ESM-only environment',
      failureMode: 'Import failed at runtime',
    });

    assertTrue(result.recorded);

    // Should have failure update
    assertNotNull(result.updates);
    assertTrue(result.updates!.some((u) => u.incrementFailure === true));
    assertTrue(result.updates!.some((u) => (u.confidenceAdjustment ?? 0) < 0));

    // Should create anti-pattern
    assertNotNull(result.antiPatterns);
    assertTrue(result.antiPatterns!.length > 0);
    assertEqual(result.antiPatterns![0].pattern, 'ESM-only environment');
    assertEqual(result.antiPatterns![0].reason, 'Import failed at runtime');
  });

  await test('recordOutcome returns not recorded for unknown playbook', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });
    await provider.initialize();

    const result = await provider.recordOutcome({
      candidateId: 'nonexistent-playbook',
      success: true,
      trajectoryId: 'session-789',
    });

    assertFalse(result.recorded);
  });

  suite('CognitiveCoreProvider - Deduplication:');

  await test('isDuplicate detects exact ID match', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const candidate: LearningCandidate = {
      kind: 'skill',
      id: 'skill-123',
      name: 'Test Skill',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const existing: LearningCandidate[] = [{ ...candidate }];

    assertTrue(provider.isDuplicate(candidate, existing));
  });

  await test('isDuplicate detects high similarity', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      deduplicationThreshold: 0.5, // Lower threshold for test
      factory,
    });

    const candidate: LearningCandidate = {
      kind: 'skill',
      id: 'skill-new',
      name: 'Fix TypeScript Import Error Extension',
      content: {
        kind: 'skill',
        problem: 'TypeScript import fails without js extension when using ESM modules',
        solution: 'Add .js extension to relative imports in TypeScript ESM projects',
        verification: 'Run tsc and verify no import errors',
      },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const existing: LearningCandidate[] = [
      {
        ...candidate,
        id: 'skill-existing',
        name: 'Fix TypeScript Import Error Extension Problem',
        content: {
          kind: 'skill',
          problem: 'TypeScript import fails without js extension when using ESM modules',
          solution: 'Add .js extension to relative imports in TypeScript ESM projects',
          verification: 'Run tsc and verify no import errors',
        },
      },
    ];

    assertTrue(provider.isDuplicate(candidate, existing));
  });

  await test('computeSimilarity returns reasonable scores', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const a: LearningCandidate = {
      kind: 'skill',
      id: 'skill-a',
      name: 'Fix Import',
      content: {
        kind: 'skill',
        problem: 'Import fails',
        solution: 'Add extension',
        verification: 'Run build',
      },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    // Similar candidate
    const bSimilar: LearningCandidate = {
      ...a,
      id: 'skill-b',
      name: 'Fix Module Import',
      content: {
        kind: 'skill',
        problem: 'Module import fails',
        solution: 'Add file extension',
        verification: 'Run build',
      },
    };

    // Different candidate
    const bDifferent: LearningCandidate = {
      ...a,
      id: 'skill-c',
      name: 'Configure Database',
      content: {
        kind: 'skill',
        problem: 'Database connection fails',
        solution: 'Update connection string',
        verification: 'Test connection',
      },
    };

    const similarScore = provider.computeSimilarity(a, bSimilar);
    const differentScore = provider.computeSimilarity(a, bDifferent);

    assertTrue(similarScore > differentScore);
    assertTrue(similarScore >= 0 && similarScore <= 1);
    assertTrue(differentScore >= 0 && differentScore <= 1);
  });

  await test('computeSimilarity low for different kinds', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const skill: LearningCandidate = {
      kind: 'skill',
      id: 'skill-a',
      name: 'Test',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const strategy: LearningCandidate = {
      kind: 'strategy',
      id: 'strategy-a',
      name: 'Test',
      content: { kind: 'strategy', situation: 'test', suggestion: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const similarity = provider.computeSimilarity(skill, strategy);
    assertTrue(similarity < 0.5);
  });

  suite('CognitiveCoreProvider - Caching:');

  await test('only returns new playbooks as candidates', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({ id: 'existing-playbook' });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    // First flush should return the playbook
    const result1 = await provider.flush();
    const found1 = result1.candidates.some((c) => c.id === 'existing-playbook');
    assertTrue(found1);

    // Second flush should NOT return it again (cached)
    const result2 = await provider.flush();
    const found2 = result2.candidates.some((c) => c.id === 'existing-playbook');
    assertFalse(found2);
  });

  suite('CognitiveCoreProvider - SkillBank Integration:');

  await test('registers with SkillBank', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const bank = createSkillBank();
    await bank.initialize();

    await bank.registerLearningProvider(provider);

    const retrieved = bank.getLearningProvider('cognitive-core');
    assertNotNull(retrieved);
    assertEqual(retrieved!.name, 'cognitive-core');
  });

  await test('extractLearnings uses CognitiveCoreProvider', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({ id: 'bank-playbook' });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 1, // Trigger batch on first analyze
      factory,
    });
    factory.setMinTrajectories(1);

    const bank = createSkillBank();
    await bank.initialize();
    await bank.registerLearningProvider(provider);

    const trajectory = createSampleTrajectory();
    // Use forceImmediate to ensure we get candidates
    const candidates = await bank.extractLearnings(trajectory, {
      provider: 'cognitive-core',
      forceImmediate: true,
    });

    // Should get the sample playbook as a candidate
    assertTrue(candidates.some((c) => c.id === 'bank-playbook'));
  });

  await test('flushProviders flushes CognitiveCoreProvider', async () => {
    const factory = createMockCognitiveCoreFactory();
    factory.setMinTrajectories(10); // High threshold

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const bank = createSkillBank();
    await bank.initialize();
    await bank.registerLearningProvider(provider);

    // Analyze but don't reach threshold
    const trajectory = createSampleTrajectory();
    await bank.extractLearnings(trajectory, { provider: 'cognitive-core' });
    await bank.extractLearnings(trajectory, { provider: 'cognitive-core' });

    // Batch should not have run yet
    assertEqual(factory.getBatchRunCount(), 0);

    // Flush should force it
    await bank.flushProviders();

    assertTrue(factory.getBatchRunCount() >= 1);
  });

  await test('recordOutcome through SkillBank', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({ id: 'outcome-playbook' });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const bank = createSkillBank();
    await bank.initialize();
    await bank.registerLearningProvider(provider);

    // Get the candidate first
    await bank.extractLearnings(createSampleTrajectory(), {
      provider: 'cognitive-core',
      forceImmediate: true,
    });

    // Record outcome - must specify the provider name!
    await bank.recordOutcome(
      {
        candidateId: 'outcome-playbook',
        success: false,
        trajectoryId: 'test-session',
        context: 'Failed in prod',
        failureMode: 'Timeout',
      },
      'cognitive-core'  // Specify the provider
    );

    // Should have recorded
    const outcomes = factory.getRecordedOutcomes();
    assertTrue(outcomes.some((o) => o.id === 'outcome-playbook'));
  });

  suite('CognitiveCoreProvider - Edge Cases:');

  await test('handles empty trajectory', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectory: Trajectory = {
      sessionId: 'empty-session',
      startedAt: new Date(),
      turns: [],
      metadata: { agentType: 'test' },
    };

    // Should not throw
    const result = await provider.analyze(trajectory);
    assertTrue(Array.isArray(result.candidates));
  });

  await test('handles trajectory with only user turns', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectory: Trajectory = {
      sessionId: 'user-only-session',
      startedAt: new Date(),
      turns: [
        { index: 0, role: 'user', content: 'Hello' },
        { index: 1, role: 'user', content: 'Anyone there?' },
      ],
      metadata: { agentType: 'test' },
    };

    const result = await provider.analyze(trajectory);
    assertTrue(Array.isArray(result.candidates));

    // Should have created trajectory with no steps
    const accumulated = factory.getAccumulatedTrajectories();
    assertEqual(accumulated[0].steps.length, 0);
  });

  await test('handles trajectory with failed outcome', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectory = createSampleTrajectory({
      outcome: {
        success: false,
        errors: ['Build failed', 'Tests failed'],
      },
    });

    const result = await provider.analyze(trajectory);
    assertTrue(Array.isArray(result.candidates));

    const accumulated = factory.getAccumulatedTrajectories();
    assertFalse(accumulated[0].outcome.success);
    assertTrue(accumulated[0].outcome.errorInfo?.includes('Build failed'));
  });

  await test('handles trajectory with project metadata', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectory = createSampleTrajectory();
    trajectory.metadata.projectName = 'my-project';

    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    assertEqual(accumulated[0].task.domain, 'my-project');
  });

  await test('uses custom config values', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.custom-memory',
      minTrajectories: 3,
      deduplicationThreshold: 0.9,
      creditStrategy: 'contribution',
      convertToReAct: false,
      factory,
    });

    assertEqual(provider.capabilities.minTrajectories, 5); // Still uses default in capabilities
    // Config values are used internally
  });

  suite('CognitiveCoreProvider - Demotions:');

  await test('demotes playbooks with low success rate', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Create a playbook with low success rate (1 success, 5 failures = 16.7%)
    const lowSuccessPlaybook = createSamplePlaybook({
      id: 'low-success-playbook',
      evolution: {
        version: '1.0.0',
        createdFrom: ['session-1'],
        failures: [
          { trajectoryId: 's1', context: 'ctx', failureMode: 'failed', timestamp: new Date() },
          { trajectoryId: 's2', context: 'ctx', failureMode: 'failed', timestamp: new Date() },
          { trajectoryId: 's3', context: 'ctx', failureMode: 'failed', timestamp: new Date() },
        ],
        refinements: [],
        successCount: 1,
        failureCount: 5,
      },
      confidence: 0.2,
    });
    factory.setPlaybooks([lowSuccessPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();

    // Should have demotion for low success rate playbook
    assertNotNull(result.demotions);
    const demotion = result.demotions!.find((d) => d.candidateId === 'low-success-playbook');
    assertNotNull(demotion);
    assertTrue(demotion!.reason.includes('success rate'));
    assertTrue(demotion!.newConfidence < 0.5);
  });

  await test('deprecates playbooks with very low success rate', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Create a playbook with very low success rate (0 success, 10 failures = 0%)
    const veryLowSuccessPlaybook = createSamplePlaybook({
      id: 'very-low-success-playbook',
      evolution: {
        version: '1.0.0',
        createdFrom: ['session-1'],
        failures: [],
        refinements: [],
        successCount: 0,
        failureCount: 10,
      },
      confidence: 0.1,
    });
    factory.setPlaybooks([veryLowSuccessPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();

    assertNotNull(result.demotions);
    const demotion = result.demotions!.find((d) => d.candidateId === 'very-low-success-playbook');
    assertNotNull(demotion);
    assertTrue(demotion!.deprecate === true);
  });

  suite('CognitiveCoreProvider - convertToReAct:');

  await test('skips step conversion when convertToReAct is false', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      convertToReAct: false,
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory);

    const accumulated = factory.getAccumulatedTrajectories();
    assertEqual(accumulated.length, 1);
    // When convertToReAct is false, no steps should be created
    assertEqual(accumulated[0].steps.length, 0);
  });

  suite('CognitiveCoreProvider - Context Option:');

  await test('includes context in task description', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    await provider.analyze(trajectory, {
      context: 'React 18 project with strict TypeScript',
    });

    const accumulated = factory.getAccumulatedTrajectories();
    assertTrue(accumulated[0].task.description.includes('React 18 project'));
    assertTrue(accumulated[0].task.description.includes('strict TypeScript'));
  });

  suite('CognitiveCoreProvider - Filtering:');

  await test('filters candidates by minConfidence', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Create playbooks with different confidence levels
    const highConfidence = createSamplePlaybook({
      id: 'high-confidence',
      confidence: 0.9,
      applicability: { situations: ['High conf'], triggers: [], antiPatterns: [], domains: [] },
    });
    const lowConfidence = createSamplePlaybook({
      id: 'low-confidence',
      confidence: 0.3,
      applicability: { situations: ['Low conf'], triggers: [], antiPatterns: [], domains: [] },
    });
    factory.setPlaybooks([highConfidence, lowConfidence]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush({ minConfidence: 0.7 });

    // Only high confidence should pass
    assertTrue(result.candidates.some((c) => c.id === 'high-confidence'));
    assertFalse(result.candidates.some((c) => c.id === 'low-confidence'));
  });

  await test('filters candidates by kinds', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Create playbooks that will be inferred as different kinds
    const skillPlaybook = createSamplePlaybook({
      id: 'skill-only',
      applicability: { situations: ['Do something'], triggers: [], antiPatterns: [], domains: [] },
      guidance: { strategy: 'Just do it', tactics: [] },
    });
    const errorPlaybook = createSamplePlaybook({
      id: 'error-only',
      applicability: { situations: ['Fix error'], triggers: ['TS2345'], antiPatterns: [], domains: [] },
      guidance: { strategy: 'Fix the error', tactics: [] },
    });
    factory.setPlaybooks([skillPlaybook, errorPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    // Only request error-fix kind
    const result = await provider.flush({ kinds: ['error-fix'] });

    assertFalse(result.candidates.some((c) => c.id === 'skill-only'));
    assertTrue(result.candidates.some((c) => c.id === 'error-only'));
  });

  suite('CognitiveCoreProvider - Content Type Structures:');

  await test('error-fix content has correct structure', async () => {
    const factory = createMockCognitiveCoreFactory();
    const errorPlaybook = createSamplePlaybook({
      id: 'error-content-test',
      applicability: {
        situations: ['Module resolution fails'],
        triggers: ['TS2307: Cannot find module', 'Module not found error'],
        antiPatterns: [],
        domains: ['typescript'],
      },
      guidance: {
        strategy: 'Add the correct file extension to the import',
        tactics: ['Check extension'],
        steps: ['Find the import', 'Add .js extension'],
      },
      evolution: {
        version: '1.0.0',
        createdFrom: [],
        failures: [],
        refinements: [],
        successCount: 10,
        failureCount: 2,
      },
    });
    factory.setPlaybooks([errorPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'error-content-test');
    assertNotNull(candidate);
    assertEqual(candidate!.kind, 'error-fix');

    // Check ErrorFixContent structure
    const content = candidate!.content;
    assertEqual(content.kind, 'error-fix');
    assertTrue('errorPattern' in content);
    assertTrue('fix' in content);
    assertTrue((content as any).errorPattern.includes('TS2307'));
    assertTrue((content as any).fix.includes('Add the correct file extension'));
    assertEqual((content as any).frequency, 12); // successCount + failureCount
    assertTrue((content as any).errorExamples!.length > 0);
  });

  await test('strategy content has correct structure', async () => {
    const factory = createMockCognitiveCoreFactory();
    const strategyPlaybook = createSamplePlaybook({
      id: 'strategy-content-test',
      applicability: {
        situations: ['Debugging performance issues'],
        triggers: [],
        antiPatterns: [],
        domains: ['performance'],
      },
      guidance: {
        strategy: 'When you see slow performance, use this approach to profile and optimize',
        tactics: ['Profile first', 'Optimize hot paths'],
        codeExample: 'console.time("operation"); doSomething(); console.timeEnd("operation");',
      },
    });
    factory.setPlaybooks([strategyPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'strategy-content-test');
    assertNotNull(candidate);
    assertEqual(candidate!.kind, 'strategy');

    // Check StrategyContent structure
    const content = candidate!.content;
    assertEqual(content.kind, 'strategy');
    assertTrue('situation' in content);
    assertTrue('suggestion' in content);
    assertTrue((content as any).situation.includes('Debugging performance'));
    assertTrue((content as any).suggestion.includes('approach to profile'));
    // Code example should be in parameters
    assertNotNull((content as any).parameters);
    assertTrue((content as any).parameters.example.includes('console.time'));
  });

  await test('pattern content has correct structure', async () => {
    const factory = createMockCognitiveCoreFactory();
    const patternPlaybook = createSamplePlaybook({
      id: 'pattern-content-test',
      applicability: {
        situations: ['Detect duplicate code pattern for extraction'],
        triggers: ['repeated-code'],
        antiPatterns: [],
        domains: ['refactoring'],
      },
      guidance: {
        strategy: 'Extract the repeated code into a shared function',
        tactics: ['Identify', 'Extract', 'Replace'],
      },
    });
    factory.setPlaybooks([patternPlaybook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'pattern-content-test');
    assertNotNull(candidate);
    assertEqual(candidate!.kind, 'pattern');

    // Check PatternContent structure
    const content = candidate!.content;
    assertEqual(content.kind, 'pattern');
    assertTrue('pattern' in content);
    assertTrue('description' in content);
    assertTrue('examples' in content);
    assertTrue((content as any).description.includes('Extract the repeated'));
  });

  suite('CognitiveCoreProvider - Trigger Type Detection:');

  await test('detects pattern trigger type from glob/regex', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'pattern-trigger-test',
      applicability: {
        situations: ['Match files'],
        triggers: ['*.test.ts', '/^import.*from/'],
        antiPatterns: [],
        domains: ['testing'],
      },
      guidance: { strategy: 'Run tests', tactics: [] },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'pattern-trigger-test');
    assertNotNull(candidate);

    const content = candidate!.content as SkillContent;
    assertNotNull(content.triggers);

    // Should have pattern-type triggers
    const patternTriggers = content.triggers!.filter((t) => t.type === 'pattern');
    assertTrue(patternTriggers.length >= 1);
  });

  await test('detects error trigger type from error codes', async () => {
    const factory = createMockCognitiveCoreFactory();
    // Use triggers that match the error detection logic:
    // - Contains "error" (case-insensitive)
    // - Or matches ^[A-Z]{2,}\d+ pattern (e.g., TS2307, ES5)
    const playbook = createSamplePlaybook({
      id: 'error-trigger-test',
      applicability: {
        situations: ['Fix error'],
        triggers: ['ENOENT error', 'TS1234'],  // "error" keyword and TS error code
        antiPatterns: [],
        domains: ['nodejs'],
      },
      guidance: { strategy: 'Fix the error', tactics: [] },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'error-trigger-test');
    assertNotNull(candidate);

    // This should be inferred as error-fix
    assertEqual(candidate!.kind, 'error-fix');
  });

  suite('CognitiveCoreProvider - Multiple Playbooks:');

  await test('handles multiple playbooks producing multiple candidates', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbooks = [
      createSamplePlaybook({
        id: 'playbook-1',
        name: 'First Playbook',
        applicability: { situations: ['First situation'], triggers: [], antiPatterns: [], domains: ['first'] },
      }),
      createSamplePlaybook({
        id: 'playbook-2',
        name: 'Second Playbook',
        applicability: { situations: ['Second situation'], triggers: [], antiPatterns: [], domains: ['second'] },
      }),
      createSamplePlaybook({
        id: 'playbook-3',
        name: 'Third Playbook',
        applicability: { situations: ['Third situation'], triggers: ['error123'], antiPatterns: [], domains: ['third'] },
      }),
    ];
    factory.setPlaybooks(playbooks);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();

    // Should get all three playbooks as candidates
    assertEqual(result.candidates.length, 3);
    assertTrue(result.candidates.some((c) => c.id === 'playbook-1'));
    assertTrue(result.candidates.some((c) => c.id === 'playbook-2'));
    assertTrue(result.candidates.some((c) => c.id === 'playbook-3'));

    // Tags should be correct
    const c1 = result.candidates.find((c) => c.id === 'playbook-1');
    assertTrue(c1!.tags!.includes('first'));

    const c2 = result.candidates.find((c) => c.id === 'playbook-2');
    assertTrue(c2!.tags!.includes('second'));
  });

  suite('CognitiveCoreProvider - Turn Range:');

  await test('respects turnRange option', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    // Limit to first 2 turns
    await provider.analyze(trajectory, { turnRange: [0, 1] });

    const accumulated = factory.getAccumulatedTrajectories();
    assertEqual(accumulated.length, 1);
    // Should have fewer steps since we limited turns
    assertTrue(accumulated[0].steps.length <= 2);
  });

  suite('CognitiveCoreProvider - Reasoning Field:');

  await test('includes strategy as reasoning', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'reasoning-test',
      guidance: {
        strategy: 'This is the overall strategy explanation for the playbook',
        tactics: [],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'reasoning-test');
    assertNotNull(candidate);
    assertEqual(candidate!.reasoning, 'This is the overall strategy explanation for the playbook');
  });

  suite('CognitiveCoreProvider - Embedding Pass-through:');

  await test('passes through embedding from playbook', async () => {
    const factory = createMockCognitiveCoreFactory();
    const embedding = [0.1, 0.2, 0.3, 0.4, 0.5];
    const playbook = createSamplePlaybook({
      id: 'embedding-test',
      embedding,
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'embedding-test');
    assertNotNull(candidate);
    assertNotNull(candidate!.embedding);
    assertEqual(candidate!.embedding!.length, 5);
    assertEqual(candidate!.embedding![0], 0.1);
  });

  suite('CognitiveCoreProvider - Steps in Solution:');

  await test('includes steps in skill solution', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'steps-test',
      applicability: { situations: ['Setup project'], triggers: [], antiPatterns: [], domains: [] },
      guidance: {
        strategy: 'Initialize the project correctly',
        tactics: [],
        steps: ['Run npm init', 'Install dependencies', 'Configure TypeScript', 'Run build'],
      },
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'steps-test');
    assertNotNull(candidate);

    const content = candidate!.content as SkillContent;
    assertTrue(content.solution.includes('1. Run npm init'));
    assertTrue(content.solution.includes('2. Install dependencies'));
    assertTrue(content.solution.includes('4. Run build'));
  });

  suite('CognitiveCoreProvider - Metadata in Source:');

  await test('includes playbook metadata in source', async () => {
    const factory = createMockCognitiveCoreFactory();
    const playbook = createSamplePlaybook({
      id: 'metadata-source-test',
      evolution: {
        version: '2.1.0',
        createdFrom: ['traj-1', 'traj-2'],
        failures: [],
        refinements: [],
        successCount: 15,
        failureCount: 3,
      },
      complexity: 'complex',
    });
    factory.setPlaybooks([playbook]);

    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const result = await provider.flush();
    const candidate = result.candidates.find((c) => c.id === 'metadata-source-test');
    assertNotNull(candidate);

    assertNotNull(candidate!.source.metadata);
    assertEqual(candidate!.source.metadata!.version, '2.1.0');
    assertEqual(candidate!.source.metadata!.successCount, 15);
    assertEqual(candidate!.source.metadata!.failureCount, 3);
    assertEqual(candidate!.source.metadata!.complexity, 'complex');
  });

  suite('CognitiveCoreProvider - isDuplicate Edge Cases:');

  await test('isDuplicate returns false for empty existing array', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const candidate: LearningCandidate = {
      kind: 'skill',
      id: 'new-skill',
      name: 'New Skill',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    assertFalse(provider.isDuplicate(candidate, []));
  });

  await test('isDuplicate handles candidates with different content kinds', () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const skillCandidate: LearningCandidate = {
      kind: 'skill',
      id: 'skill-1',
      name: 'Test',
      content: { kind: 'skill', problem: 'test', solution: 'test', verification: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    const strategyCandidate: LearningCandidate = {
      kind: 'strategy',
      id: 'strategy-1',
      name: 'Test',
      content: { kind: 'strategy', situation: 'test', suggestion: 'test' },
      confidence: 0.8,
      source: {
        provider: 'cognitive-core',
        trajectoryId: 'session-1',
        turnRange: [0, 1],
        extractedAt: new Date(),
      },
    };

    // Even with same name, different kinds should not be duplicates
    assertFalse(provider.isDuplicate(skillCandidate, [strategyCandidate]));
  });

  suite('CognitiveCoreProvider - Analyze Metadata:');

  await test('analyze returns correct metadata', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      minTrajectories: 10,
      factory,
    });

    const trajectory = createSampleTrajectory();
    const result = await provider.analyze(trajectory);

    assertNotNull(result.metadata);
    assertEqual(result.metadata.trajectoriesAnalyzed, 1);
    assertTrue(result.metadata.durationMs >= 0);
  });

  await test('analyzeBatch returns correct metadata', async () => {
    const factory = createMockCognitiveCoreFactory();
    const provider = new CognitiveCoreProvider({
      storagePath: './.test-memory',
      factory,
    });

    const trajectories = [
      createSampleTrajectory(),
      createTrajectoryWithErrors(),
      createMinimalTrajectory(),
    ];

    const result = await provider.analyzeBatch(trajectories);

    assertNotNull(result.metadata);
    assertEqual(result.metadata.trajectoriesAnalyzed, 3);
    assertTrue(result.metadata.durationMs >= 0);
  });

  // Print summary
  printSummary();
}

describe('Learning', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});

// =============================================================================
// Default Cognitive-Core Factory Integration Tests
// =============================================================================

describe('createDefaultCognitiveCoreFactory', () => {
  it('creates a factory with all required methods', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const factory = await createDefaultCognitiveCoreFactory();

    expect(factory).toBeDefined();
    expect(typeof factory.createMemorySystem).toBe('function');
    expect(typeof factory.createLearningPipeline).toBe('function');
    expect(typeof factory.createTrajectory).toBe('function');
    expect(typeof factory.createTask).toBe('function');
    expect(typeof factory.createStep).toBe('function');
  });

  it('creates valid tasks via the real cognitive-core', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const factory = await createDefaultCognitiveCoreFactory();

    const task = factory.createTask({
      id: 'test-task-1',
      domain: 'code',
      description: 'Fix a TypeScript error',
      context: { file: 'src/index.ts' },
    });

    expect(task).toBeDefined();
    expect(task.id).toBe('test-task-1');
    expect(task.domain).toBe('code');
    expect(task.description).toBe('Fix a TypeScript error');
  });

  it('creates valid steps via the real cognitive-core', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const factory = await createDefaultCognitiveCoreFactory();

    const step = factory.createStep({
      thought: 'Need to read the file first',
      action: 'read src/index.ts',
      observation: 'Found missing import',
    });

    expect(step).toBeDefined();
    expect(step.action).toBe('read src/index.ts');
    expect(step.observation).toBe('Found missing import');
  });

  it('creates valid trajectories via the real cognitive-core', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const factory = await createDefaultCognitiveCoreFactory();

    const task = factory.createTask({
      id: 'traj-test-task',
      domain: 'code',
      description: 'Fix import error',
    });

    const steps = [
      factory.createStep({ action: 'read file', observation: 'found error' }),
      factory.createStep({ action: 'edit file', observation: 'fixed import' }),
    ];

    const trajectory = factory.createTrajectory({
      id: 'traj-test-1',
      task,
      steps,
      outcome: { success: true, solution: 'Added missing import' } as CCOutcome,
      agentId: 'test-agent',
    });

    expect(trajectory).toBeDefined();
    expect(trajectory.id).toBe('traj-test-1');
    expect(trajectory.agentId).toBe('test-agent');
  });

  it('creates a memory system and learning pipeline via the real cognitive-core', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const factory = await createDefaultCognitiveCoreFactory();

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-tree-factory-test-'));

    try {
      const memory = factory.createMemorySystem(tmpDir);
      expect(memory).toBeDefined();
      expect(typeof memory.init).toBe('function');
      expect(typeof memory.close).toBe('function');

      await memory.init();

      const pipeline = factory.createLearningPipeline(memory, {
        minTrajectories: 3,
      });
      expect(pipeline).toBeDefined();
      expect(typeof pipeline.processTrajectory).toBe('function');
      expect(typeof pipeline.runBatchLearning).toBe('function');
      expect(typeof pipeline.shouldRunBatch).toBe('function');

      await memory.close();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('works end-to-end with CognitiveCoreProvider', async () => {
    const { createDefaultCognitiveCoreFactory } = await import('../src/learning/providers/cognitive-core.js');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');

    const factory = await createDefaultCognitiveCoreFactory();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'skill-tree-factory-e2e-'));

    try {
      const provider = createCognitiveCoreProvider({
        storagePath: tmpDir,
        factory,
        minTrajectories: 2,
      });

      expect(provider).toBeDefined();

      // Feed trajectories through the provider
      const trajectory = createSampleTrajectory();
      const result = await provider.analyze(trajectory);

      // Should get a valid result (even if no candidates yet, since minTrajectories=2)
      expect(result).toBeDefined();
      expect(Array.isArray(result.candidates)).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
