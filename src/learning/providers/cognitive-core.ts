/**
 * Cognitive Core Learning Provider
 *
 * Adapts cognitive-core's learning pipeline and playbook system
 * to skill-tree's LearningProvider interface.
 *
 * Features:
 * - Accumulating provider with batch extraction
 * - Outcome feedback for playbook refinement
 * - Persistent state via cognitive-core's MemorySystem
 * - Cross-trajectory pattern detection
 *
 * This provider uses dependency injection - consumers provide the
 * cognitive-core components rather than importing them directly.
 *
 * @packageDocumentation
 */

import type { Trajectory as SkillTreeTrajectory, Turn } from '../../types.js';
import type {
  LearningProvider,
  LearningCandidate,
  LearningContent,
  AnalyzeOptions,
  AnalyzeResult,
  OutcomeFeedback,
  OutcomeResult,
  ProviderCapabilities,
  LearningKind,
  SkillContent,
  StrategyContent,
  PatternContent,
  ErrorFixContent,
  TriggerSpec,
  StepAttribution,
  CandidateUpdate,
  CandidateDemotion,
  AntiPattern,
  CognitiveCoreProviderConfig,
} from '../types.js';

// =============================================================================
// COGNITIVE-CORE TYPE INTERFACES
// These mirror the types from cognitive-core but are defined here to avoid
// direct imports. Consumers provide implementations that match these interfaces.
// =============================================================================

/**
 * Cognitive-core Step type
 */
export interface CCStep {
  thought?: string;
  action: string;
  observation: string;
  timestamp?: Date;
  metadata?: Record<string, unknown>;
  attributionScore?: number;
}

/**
 * Cognitive-core Task type
 */
export interface CCTask {
  id: string;
  domain: string;
  description: string;
  context?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

/**
 * Cognitive-core Outcome type
 */
export interface CCOutcome {
  success: boolean;
  partialScore?: number;
  solution?: unknown;
  errorInfo?: string;
}

/**
 * Cognitive-core Trajectory type
 */
export interface CCTrajectory {
  id: string;
  task: CCTask;
  steps: CCStep[];
  outcome: CCOutcome;
  agentId: string;
  timestamp?: Date;
  metadata?: Record<string, unknown>;
}

/**
 * Cognitive-core Playbook type
 */
export interface CCPlaybook {
  id: string;
  name: string;
  applicability: {
    situations: string[];
    triggers: string[];
    antiPatterns: string[];
    domains: string[];
  };
  guidance: {
    strategy: string;
    tactics: string[];
    steps?: string[];
    codeExample?: string;
  };
  verification: {
    successIndicators: string[];
    failureIndicators: string[];
    rollbackStrategy?: string;
  };
  evolution: {
    version: string;
    createdFrom: string[];
    failures: Array<{
      trajectoryId: string;
      context: string;
      failureMode: string;
      timestamp: Date;
    }>;
    refinements: Array<{
      context: string;
      addition: string;
      source: 'failure' | 'success' | 'manual';
      addedAt: Date;
    }>;
    successCount: number;
    failureCount: number;
    lastUsed?: Date;
  };
  confidence: number;
  complexity: 'simple' | 'moderate' | 'complex';
  estimatedEffort: number;
  embedding?: number[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Process result from LearningPipeline
 */
export interface CCProcessResult {
  trajectoryId: string;
  stored: boolean;
  analysis: {
    success: boolean;
    abstractable: boolean;
  };
  playbookExtracted: boolean;
}

/**
 * Batch result from LearningPipeline
 */
export interface CCBatchResult {
  trajectoriesProcessed: number;
  playbooksExtracted: number;
  experiencesPruned: number;
  successRate: number;
}

/**
 * Interface for cognitive-core's LearningPipeline
 */
export interface CCLearningPipeline {
  processTrajectory(trajectory: CCTrajectory): Promise<CCProcessResult>;
  shouldRunBatch(): boolean;
  runBatchLearning(): Promise<CCBatchResult>;
  getAccumulatedCount(): number;
  clearAccumulated(): void;
}

/**
 * Interface for cognitive-core's PlaybookLibrary
 */
export interface CCPlaybookLibrary {
  getAll(): Promise<CCPlaybook[]>;
  get(id: string): Promise<CCPlaybook | undefined>;
  add(playbook: CCPlaybook): Promise<void>;
  recordSuccess(id: string, trajectoryId: string): Promise<void>;
  recordFailure(id: string, trajectoryId: string, context: string, failureMode: string): Promise<void>;
}

/**
 * Interface for cognitive-core's MemorySystem (subset we need)
 */
export interface CCMemorySystem {
  init(): Promise<void>;
  close(): Promise<void>;
  playbooks: CCPlaybookLibrary;
  recordPlaybookUsage(
    id: string,
    trajectoryId: string,
    success: boolean,
    context?: string,
    failureMode?: string
  ): Promise<void>;
}

/**
 * Factory interface for creating cognitive-core components
 */
export interface CognitiveCoreFactory {
  createMemorySystem(storagePath: string): CCMemorySystem;
  createLearningPipeline(
    memory: CCMemorySystem,
    config: {
      creditStrategy?: 'simple' | 'contribution';
      minTrajectories?: number;
      deduplicationThreshold?: number;
    }
  ): CCLearningPipeline;
  createTrajectory(params: {
    id: string;
    task: CCTask;
    steps: CCStep[];
    outcome: CCOutcome;
    agentId: string;
    metadata?: Record<string, unknown>;
  }): CCTrajectory;
  createTask(params: {
    id: string;
    domain: string;
    description: string;
    context?: Record<string, unknown>;
  }): CCTask;
  createStep(params: {
    thought?: string;
    action: string;
    observation: string;
  }): CCStep;
}

/**
 * Extended config that includes the factory
 */
export interface CognitiveCoreProviderOptions extends CognitiveCoreProviderConfig {
  factory: CognitiveCoreFactory;
}

/**
 * Cognitive Core learning provider using cognitive-core's learning pipeline.
 *
 * This is an accumulating provider that batches trajectories before extraction.
 * It uses cognitive-core's MemorySystem for persistence and PlaybookLibrary
 * for storing/matching learned patterns.
 *
 * Usage:
 * ```typescript
 * import { createMemorySystem, createLearningPipeline, createTrajectory, createTask, createStep } from 'cognitive-core';
 *
 * const provider = new CognitiveCoreProvider({
 *   storagePath: './.memory',
 *   factory: {
 *     createMemorySystem,
 *     createLearningPipeline,
 *     createTrajectory,
 *     createTask,
 *     createStep,
 *   },
 * });
 * ```
 */
export class CognitiveCoreProvider implements LearningProvider {
  readonly name = 'cognitive-core';
  readonly description =
    'Advanced learning using cognitive-core with batch extraction and feedback';

  readonly capabilities: ProviderCapabilities = {
    accumulating: true,
    feedbackEnabled: true,
    persistent: true,
    minTrajectories: 5,
    supportedKinds: ['skill', 'strategy', 'pattern', 'error-fix'] as LearningKind[],
  };

  private memory: CCMemorySystem;
  private pipeline: CCLearningPipeline;
  private factory: CognitiveCoreFactory;
  private config: Required<Omit<CognitiveCoreProviderConfig, 'factory'>>;
  private initialized = false;

  // ID mapping: playbook.id <-> candidate.id
  // For cognitive-core, we use playbook.id as the candidate.id directly
  private playbookIdCache = new Map<string, boolean>();

  constructor(options: CognitiveCoreProviderOptions) {
    this.factory = options.factory;
    this.config = {
      storagePath: options.storagePath ?? './.cognitive-core',
      minTrajectories: options.minTrajectories ?? 5,
      deduplicationThreshold: options.deduplicationThreshold ?? 0.85,
      creditStrategy: options.creditStrategy ?? 'simple',
      convertToReAct: options.convertToReAct ?? true,
    };

    this.memory = this.factory.createMemorySystem(this.config.storagePath);
    this.pipeline = this.factory.createLearningPipeline(this.memory, {
      creditStrategy: this.config.creditStrategy as 'simple' | 'contribution',
      minTrajectories: this.config.minTrajectories,
      deduplicationThreshold: this.config.deduplicationThreshold,
    });
  }

  /**
   * Initialize the provider (load persisted state)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.memory.init();
    this.initialized = true;
  }

  /**
   * Shutdown cleanly (persist state, release resources)
   */
  async shutdown(): Promise<void> {
    await this.memory.close();
    this.initialized = false;
  }

  /**
   * Analyze a trajectory and accumulate for batch learning.
   * Returns empty candidates until flush() or batch threshold.
   */
  async analyze(
    trajectory: SkillTreeTrajectory,
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult> {
    await this.initialize();
    const startTime = Date.now();

    // Convert skill-tree trajectory to cognitive-core format
    const ccTrajectory = this.convertTrajectory(trajectory, options);

    // Process through learning pipeline (accumulates internally)
    await this.pipeline.processTrajectory(ccTrajectory);

    // Check if batch learning should run automatically
    let candidates: LearningCandidate[] = [];
    let updates: CandidateUpdate[] = [];
    let demotions: CandidateDemotion[] = [];
    let antiPatterns: AntiPattern[] = [];

    if (options?.forceImmediate || this.pipeline.shouldRunBatch()) {
      const batchResult = await this.runBatchExtraction(options);
      candidates = batchResult.candidates;
      updates = batchResult.updates ?? [];
      demotions = batchResult.demotions ?? [];
      antiPatterns = batchResult.antiPatterns ?? [];
    }

    return {
      candidates,
      updates: updates.length > 0 ? updates : undefined,
      demotions: demotions.length > 0 ? demotions : undefined,
      antiPatterns: antiPatterns.length > 0 ? antiPatterns : undefined,
      providerState: {
        pendingCount: this.pipeline.getAccumulatedCount(),
        readyForFlush: this.pipeline.shouldRunBatch(),
      },
      metadata: {
        trajectoriesAnalyzed: 1,
        durationMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Analyze multiple trajectories together.
   * Enables better cross-trajectory pattern detection.
   */
  async analyzeBatch(
    trajectories: SkillTreeTrajectory[],
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult> {
    await this.initialize();
    const startTime = Date.now();

    // Process all trajectories
    for (const trajectory of trajectories) {
      const ccTrajectory = this.convertTrajectory(trajectory, options);
      await this.pipeline.processTrajectory(ccTrajectory);
    }

    // Force batch learning after batch analysis
    const batchResult = await this.runBatchExtraction(options);

    return {
      candidates: batchResult.candidates,
      updates: batchResult.updates,
      demotions: batchResult.demotions,
      antiPatterns: batchResult.antiPatterns,
      providerState: {
        pendingCount: this.pipeline.getAccumulatedCount(),
        readyForFlush: this.pipeline.shouldRunBatch(),
      },
      metadata: {
        trajectoriesAnalyzed: trajectories.length,
        durationMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Force extraction from accumulated trajectories.
   */
  async flush(options?: AnalyzeOptions): Promise<AnalyzeResult> {
    await this.initialize();
    const startTime = Date.now();
    const pendingCount = this.pipeline.getAccumulatedCount();

    const batchResult = await this.runBatchExtraction(options);

    return {
      ...batchResult,
      metadata: {
        trajectoriesAnalyzed: pendingCount,
        durationMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Record outcome when a candidate/playbook is applied.
   * Updates playbook confidence and may generate refinements.
   */
  async recordOutcome(feedback: OutcomeFeedback): Promise<OutcomeResult> {
    await this.initialize();

    const playbookId = feedback.candidateId;
    const playbook = await this.memory.playbooks.get(playbookId);

    if (!playbook) {
      return { recorded: false };
    }

    // Record success/failure in the playbook library
    await this.memory.recordPlaybookUsage(
      playbookId,
      feedback.trajectoryId,
      feedback.success,
      feedback.context,
      feedback.failureMode
    );

    const updates: CandidateUpdate[] = [];
    const antiPatterns: AntiPattern[] = [];

    if (feedback.success) {
      // Increment success counter
      updates.push({
        candidateId: playbookId,
        incrementSuccess: true,
        confidenceAdjustment: 0.05, // Slight boost on success
      });
    } else {
      // Record failure and potentially create anti-pattern
      updates.push({
        candidateId: playbookId,
        incrementFailure: true,
        confidenceAdjustment: -0.1, // Decrease confidence on failure
      });

      // Create anti-pattern from failure context
      if (feedback.context || feedback.failureMode) {
        antiPatterns.push({
          id: `anti-${playbookId}-${Date.now()}`,
          candidateId: playbookId,
          pattern: feedback.context ?? 'Unknown context',
          reason: feedback.failureMode ?? 'Unknown failure mode',
          discoveredFrom: feedback.trajectoryId,
          createdAt: new Date(),
        });
      }
    }

    return {
      recorded: true,
      updates: updates.length > 0 ? updates : undefined,
      antiPatterns: antiPatterns.length > 0 ? antiPatterns : undefined,
    };
  }

  /**
   * Check if a candidate is a duplicate based on playbook similarity
   */
  isDuplicate(
    candidate: LearningCandidate,
    existing: LearningCandidate[]
  ): boolean {
    // Check for exact ID match
    if (existing.some((e) => e.id === candidate.id)) {
      return true;
    }

    // Check for high name/content similarity
    for (const e of existing) {
      const similarity = this.computeSimilarity(candidate, e);
      if (similarity > this.config.deduplicationThreshold) {
        return true;
      }
    }

    return false;
  }

  /**
   * Compute similarity between two candidates
   */
  computeSimilarity(a: LearningCandidate, b: LearningCandidate): number {
    // Different kinds = low similarity
    if (a.kind !== b.kind) return 0.1;

    // Compare names using Jaccard similarity
    const nameA = this.tokenize(a.name);
    const nameB = this.tokenize(b.name);
    const nameSimilarity = this.jaccardSimilarity(nameA, nameB);

    // Compare content
    let contentSimilarity = 0;
    if (a.content.kind === 'skill' && b.content.kind === 'skill') {
      const aWords = this.tokenize(a.content.problem + ' ' + a.content.solution);
      const bWords = this.tokenize(b.content.problem + ' ' + b.content.solution);
      contentSimilarity = this.jaccardSimilarity(aWords, bWords);
    }

    // Weighted average
    return nameSimilarity * 0.3 + contentSimilarity * 0.7;
  }

  // ==========================================================================
  // Private Methods
  // ==========================================================================

  /**
   * Run batch extraction and convert results to LearningCandidates
   */
  private async runBatchExtraction(
    options?: AnalyzeOptions
  ): Promise<Omit<AnalyzeResult, 'metadata'>> {
    await this.pipeline.runBatchLearning();

    // Get all current playbooks to find new/updated ones
    const allPlaybooks = await this.memory.playbooks.getAll();
    const candidates: LearningCandidate[] = [];
    const updates: CandidateUpdate[] = [];
    const demotions: CandidateDemotion[] = [];
    const antiPatterns: AntiPattern[] = [];

    const minConfidence = options?.minConfidence ?? 0;
    const requestedKinds = options?.kinds;

    for (const playbook of allPlaybooks) {
      // Check if this is a new playbook we haven't seen
      if (!this.playbookIdCache.has(playbook.id)) {
        const candidate = this.playbookToCandidate(playbook);

        // Filter by minConfidence
        if (candidate.confidence < minConfidence) {
          continue;
        }

        // Filter by requested kinds
        if (requestedKinds && !requestedKinds.includes(candidate.kind)) {
          continue;
        }

        candidates.push(candidate);
        this.playbookIdCache.set(playbook.id, true);
      }

      // Check for demotions (low success rate playbooks)
      const successRate =
        playbook.evolution.successCount + playbook.evolution.failureCount > 0
          ? playbook.evolution.successCount /
            (playbook.evolution.successCount + playbook.evolution.failureCount)
          : 1;

      if (
        successRate < 0.3 &&
        playbook.evolution.successCount + playbook.evolution.failureCount >= 3
      ) {
        demotions.push({
          candidateId: playbook.id,
          reason: `Low success rate: ${Math.round(successRate * 100)}%`,
          newConfidence: successRate,
          deprecate: successRate < 0.1,
        });
      }

      // Extract anti-patterns from playbook
      for (const antiPattern of playbook.applicability.antiPatterns) {
        antiPatterns.push({
          id: `anti-${playbook.id}-${antiPattern.slice(0, 10)}`,
          candidateId: playbook.id,
          pattern: antiPattern,
          reason: 'Learned from playbook applicability',
          discoveredFrom: playbook.evolution.createdFrom[0] ?? 'unknown',
          createdAt: playbook.createdAt,
        });
      }
    }

    return {
      candidates,
      updates: updates.length > 0 ? updates : undefined,
      demotions: demotions.length > 0 ? demotions : undefined,
      antiPatterns: antiPatterns.length > 0 ? antiPatterns : undefined,
      providerState: {
        pendingCount: this.pipeline.getAccumulatedCount(),
        readyForFlush: this.pipeline.shouldRunBatch(),
      },
    };
  }

  /**
   * Convert a skill-tree Trajectory to cognitive-core Trajectory format
   */
  private convertTrajectory(
    trajectory: SkillTreeTrajectory,
    options?: AnalyzeOptions
  ): CCTrajectory {
    // Extract task from first user turn
    const firstUserTurn = trajectory.turns.find((t) => t.role === 'user');
    let taskDescription = firstUserTurn?.content ?? 'Unknown task';

    // Add context if provided
    if (options?.context) {
      taskDescription = `${taskDescription}\n\nContext: ${options.context}`;
    }

    const task = this.factory.createTask({
      id: trajectory.sessionId,
      domain: trajectory.metadata.projectName ?? 'general',
      description: taskDescription,
      context: trajectory.metadata.custom ?? {},
    });

    // Determine turn range to process
    const [startTurn, endTurn] = options?.turnRange ?? [0, trajectory.turns.length - 1];
    const turnsToProcess = trajectory.turns.slice(startTurn, endTurn + 1);

    // Convert turns to steps (only if convertToReAct is enabled)
    const steps: CCStep[] = [];

    if (this.config.convertToReAct) {
      for (let i = 0; i < turnsToProcess.length; i++) {
        const turn = turnsToProcess[i];

        if (turn.role === 'assistant') {
          // Assistant turns become steps
          const step = this.turnToStep(turn, turnsToProcess, i);
          if (step) {
            steps.push(step);
          }
        }
      }
    }

    // Determine outcome
    const outcome: CCOutcome = {
      success: trajectory.outcome?.success ?? false,
      partialScore: trajectory.outcome?.success ? 1.0 : 0.0,
      solution: trajectory.outcome?.summary ?? '',
      errorInfo: trajectory.outcome?.errors?.join('; '),
    };

    return this.factory.createTrajectory({
      id: trajectory.sessionId,
      task,
      steps,
      outcome,
      agentId: trajectory.metadata.agentType ?? 'skill-tree',
      metadata: trajectory.metadata.custom ?? {},
    });
  }

  /**
   * Convert an assistant turn to a cognitive-core Step
   */
  private turnToStep(
    turn: Turn,
    allTurns: Turn[],
    turnIndex: number
  ): CCStep | null {
    // Get observation from next tool result or user feedback
    let observation = '';
    const nextTurn = allTurns[turnIndex + 1];

    if (nextTurn?.role === 'tool' && nextTurn.toolResults?.length) {
      observation = nextTurn.toolResults.map((r) => r.output).join('\n');
    } else if (nextTurn?.role === 'user') {
      observation = nextTurn.content.slice(0, 500); // Truncate long user messages
    }

    // Determine action from tool calls or content
    let action = '';
    if (turn.toolCalls?.length) {
      action = turn.toolCalls.map((tc) => `${tc.name}(${JSON.stringify(tc.input).slice(0, 200)})`).join('; ');
    } else {
      action = turn.content.slice(0, 300);
    }

    // Use content as thought if there are tool calls
    const thought = turn.toolCalls?.length ? turn.content.slice(0, 500) : undefined;

    return this.factory.createStep({
      thought,
      action,
      observation,
    });
  }

  /**
   * Convert a cognitive-core Playbook to a LearningCandidate
   */
  private playbookToCandidate(playbook: CCPlaybook): LearningCandidate {
    const kind = this.inferKind(playbook);
    const content = this.createContentForKind(kind, playbook);

    const attribution: StepAttribution[] = playbook.evolution.createdFrom.map(
      (trajectoryId, i) => ({
        turnIndex: i,
        score: 1 / Math.max(1, playbook.evolution.createdFrom.length),
        reasoning: `Derived from trajectory ${trajectoryId}`,
      })
    );

    return {
      kind,
      id: playbook.id,
      name: playbook.name,
      content,
      confidence: playbook.confidence,
      attribution,
      source: {
        provider: this.name,
        trajectoryId: playbook.evolution.createdFrom[0] ?? 'unknown',
        turnRange: [0, 0], // Playbooks don't track specific turn ranges
        extractedAt: playbook.createdAt,
        metadata: {
          version: playbook.evolution.version,
          successCount: playbook.evolution.successCount,
          failureCount: playbook.evolution.failureCount,
          complexity: playbook.complexity,
        },
      },
      embedding: playbook.embedding, // Pass through embedding if present
      tags: playbook.applicability.domains,
      reasoning: playbook.guidance.strategy,
    };
  }

  /**
   * Create appropriate content type for the inferred kind
   */
  private createContentForKind(kind: LearningKind, playbook: CCPlaybook): LearningContent {
    switch (kind) {
      case 'strategy':
        return {
          kind: 'strategy',
          situation: playbook.applicability.situations.join('. '),
          suggestion: playbook.guidance.strategy,
          parameters: playbook.guidance.codeExample
            ? { example: playbook.guidance.codeExample }
            : undefined,
        } as StrategyContent;

      case 'pattern':
        return {
          kind: 'pattern',
          pattern: playbook.applicability.triggers[0] ?? playbook.name,
          description: playbook.guidance.strategy,
          examples: playbook.applicability.situations,
        } as PatternContent;

      case 'error-fix':
        return {
          kind: 'error-fix',
          errorPattern: playbook.applicability.triggers.join(' | '),
          fix: playbook.guidance.strategy +
            (playbook.guidance.steps?.length
              ? '\n\nSteps:\n' + playbook.guidance.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
              : ''),
          frequency: playbook.evolution.successCount + playbook.evolution.failureCount,
          errorExamples: playbook.applicability.triggers,
        } as ErrorFixContent;

      case 'skill':
      default:
        return {
          kind: 'skill',
          problem: playbook.applicability.situations.join('. '),
          solution: playbook.guidance.strategy +
            (playbook.guidance.steps?.length
              ? '\n\nSteps:\n' + playbook.guidance.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
              : ''),
          verification: playbook.verification.successIndicators.join('. '),
          triggers: this.extractTriggers(playbook),
          examples: [], // Playbooks don't have direct examples
        } as SkillContent;
    }
  }

  /**
   * Infer the kind of learning from a playbook
   */
  private inferKind(playbook: CCPlaybook): LearningKind {
    // Check for error-fix patterns
    const hasErrorTriggers = playbook.applicability.triggers.some(
      (t) => t.toLowerCase().includes('error') || /^[A-Z]{2,}\d+/.test(t)
    );
    if (hasErrorTriggers) {
      return 'error-fix';
    }

    // Check for strategy-like content
    const strategy = playbook.guidance.strategy.toLowerCase();
    if (
      strategy.includes('approach') ||
      strategy.includes('strategy') ||
      strategy.includes('when you see')
    ) {
      return 'strategy';
    }

    // Check for pattern-like content
    if (playbook.applicability.situations.some((s) => s.includes('pattern'))) {
      return 'pattern';
    }

    return 'skill';
  }

  /**
   * Extract triggers from playbook applicability
   */
  private extractTriggers(playbook: CCPlaybook): TriggerSpec[] {
    const triggers: TriggerSpec[] = [];

    // Add situation-based triggers
    for (const situation of playbook.applicability.situations) {
      triggers.push({
        type: 'context',
        value: situation,
        description: 'Situation trigger',
      });
    }

    // Add explicit triggers
    for (const trigger of playbook.applicability.triggers) {
      // Detect trigger type
      let type: TriggerSpec['type'] = 'keyword';
      if (trigger.toLowerCase().includes('error') || /^[A-Z]{2,}\d+/.test(trigger)) {
        type = 'error';
      } else if (trigger.startsWith('/') || trigger.includes('*')) {
        type = 'pattern';
      }

      triggers.push({
        type,
        value: trigger,
        description: 'Explicit trigger',
      });
    }

    return triggers;
  }

  /**
   * Tokenize text into words
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 2);
  }

  /**
   * Compute Jaccard similarity between two arrays
   */
  private jaccardSimilarity(a: string[], b: string[]): number {
    const setA = new Set(a);
    const setB = new Set(b);
    const intersection = new Set([...setA].filter((x) => setB.has(x)));
    const union = new Set([...setA, ...setB]);
    return union.size === 0 ? 0 : intersection.size / union.size;
  }
}

/**
 * Create a cognitive-core learning provider with the given configuration.
 * Requires a factory that provides cognitive-core components.
 */
export function createCognitiveCoreProvider(
  options: CognitiveCoreProviderOptions
): CognitiveCoreProvider {
  return new CognitiveCoreProvider(options);
}

/**
 * Create the default CognitiveCoreFactory using real cognitive-core imports.
 *
 * This eliminates the need for consumers to wire up the factory manually.
 * The DI interface is still available for custom implementations.
 *
 * Uses dynamic `import()` since cognitive-core is ESM-only.
 *
 * @example
 * ```typescript
 * const factory = await createDefaultCognitiveCoreFactory();
 * const provider = createCognitiveCoreProvider({
 *   storagePath: './.memory',
 *   factory,
 * });
 * ```
 */
export async function createDefaultCognitiveCoreFactory(): Promise<CognitiveCoreFactory> {
  const cc = await import('cognitive-core');

  return {
    createMemorySystem(storagePath: string): CCMemorySystem {
      return cc.createMemorySystem(storagePath) as unknown as CCMemorySystem;
    },
    createLearningPipeline(
      memory: CCMemorySystem,
      config: {
        creditStrategy?: 'simple' | 'contribution';
        minTrajectories?: number;
        deduplicationThreshold?: number;
      }
    ): CCLearningPipeline {
      return cc.createLearningPipeline(
        memory as unknown as Parameters<typeof cc.createLearningPipeline>[0],
        config as unknown as Parameters<typeof cc.createLearningPipeline>[1]
      ) as unknown as CCLearningPipeline;
    },
    createTrajectory(params: {
      id: string;
      task: CCTask;
      steps: CCStep[];
      outcome: CCOutcome;
      agentId: string;
      metadata?: Record<string, unknown>;
    }): CCTrajectory {
      return cc.createTrajectory(params as Parameters<typeof cc.createTrajectory>[0]) as unknown as CCTrajectory;
    },
    createTask(params: {
      id: string;
      domain: string;
      description: string;
      context?: Record<string, unknown>;
    }): CCTask {
      return cc.createTask(params) as unknown as CCTask;
    },
    createStep(params: {
      thought?: string;
      action: string;
      observation: string;
    }): CCStep {
      return cc.createStep(params) as unknown as CCStep;
    },
  };
}
