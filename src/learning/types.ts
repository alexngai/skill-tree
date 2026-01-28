/**
 * Learning types for skill-tree
 *
 * This module defines skill-tree's internal interface for learning candidates.
 * External learning engines (like cognitive-core) adapt their output to these types.
 *
 * @packageDocumentation
 */

import type { Trajectory } from '../types.js';

// =============================================================================
// LEARNING CANDIDATE TYPES
// =============================================================================

/**
 * The kind of knowledge represented by a learning candidate
 */
export type LearningKind = 'skill' | 'strategy' | 'pattern' | 'error-fix';

/**
 * A candidate piece of knowledge extracted from trajectories.
 * skill-tree owns this interface; providers convert their output to it.
 */
export interface LearningCandidate {
  /** What kind of knowledge is this */
  kind: LearningKind;

  /** Unique identifier for deduplication */
  id: string;

  /** Human-readable name */
  name: string;

  /** Core content - structure varies by kind */
  content: LearningContent;

  /** How confident are we in this extraction (0-1) */
  confidence: number;

  /** Which steps contributed to this learning */
  attribution?: StepAttribution[];

  /** Where this came from */
  source: LearningSource;

  /** Optional embedding for similarity search/deduplication */
  embedding?: number[];

  /** Optional tags inferred during extraction */
  tags?: string[];

  /** Optional reasoning explaining why this was extracted */
  reasoning?: string;
}

/**
 * Content structure for different learning kinds
 */
export type LearningContent =
  | SkillContent
  | StrategyContent
  | PatternContent
  | ErrorFixContent;

export interface SkillContent {
  kind: 'skill';
  /** What problem does this skill solve */
  problem: string;
  /** Step-by-step solution */
  solution: string;
  /** How to verify it worked */
  verification: string;
  /** Trigger conditions for when to apply */
  triggers?: TriggerSpec[];
  /** Example usage */
  examples?: ExampleSpec[];
}

export interface StrategyContent {
  kind: 'strategy';
  /** When to apply this strategy (situation description) */
  situation: string;
  /** What to do (suggestion/approach) */
  suggestion: string;
  /** Optional parameters that can be tuned */
  parameters?: Record<string, unknown>;
}

export interface PatternContent {
  kind: 'pattern';
  /** The pattern (regex or description) */
  pattern: string;
  /** What this pattern represents */
  description: string;
  /** Concrete examples of this pattern */
  examples: string[];
}

export interface ErrorFixContent {
  kind: 'error-fix';
  /** Error pattern to match (regex or keywords) */
  errorPattern: string;
  /** How to fix this error */
  fix: string;
  /** How often this error has been seen */
  frequency?: number;
  /** Example error messages */
  errorExamples?: string[];
}

/**
 * Trigger specification for skills
 */
export interface TriggerSpec {
  type: 'error' | 'pattern' | 'context' | 'keyword' | 'custom';
  value: string;
  description?: string;
}

/**
 * Example specification for skills
 */
export interface ExampleSpec {
  scenario: string;
  before: string;
  after: string;
}

// =============================================================================
// ATTRIBUTION TYPES
// =============================================================================

/**
 * Attribution of learning to specific trajectory steps.
 * Used by credit assignment strategies.
 */
export interface StepAttribution {
  /** Turn index in the trajectory */
  turnIndex: number;
  /** Attribution score (0-1), how much this step contributed */
  score: number;
  /** Optional explanation of why this step matters */
  reasoning?: string;
}

// =============================================================================
// SOURCE TRACKING
// =============================================================================

/**
 * Tracks where a learning candidate came from
 */
export interface LearningSource {
  /** Which provider extracted this */
  provider: string;
  /** Trajectory it was extracted from */
  trajectoryId: string;
  /** Turn range within the trajectory */
  turnRange: [number, number];
  /** When extraction happened */
  extractedAt: Date;
  /** Additional provider-specific metadata */
  metadata?: Record<string, unknown>;
}

// =============================================================================
// PROVIDER INTERFACE
// =============================================================================

/**
 * Interface for learning providers.
 * Providers analyze trajectories and produce learning candidates.
 *
 * skill-tree includes a naive provider out of the box.
 * External engines like cognitive-core can implement this interface
 * or provide an adapter.
 */
export interface LearningProvider {
  /** Provider name for identification */
  readonly name: string;

  /** Provider description */
  readonly description?: string;

  /**
   * Analyze a trajectory and extract learning candidates
   */
  analyze(
    trajectory: Trajectory,
    options?: AnalyzeOptions
  ): Promise<LearningCandidate[]>;

  /**
   * Batch analysis for cross-trajectory patterns (optional).
   * Providers that support this can find patterns that span multiple sessions.
   */
  analyzeBatch?(
    trajectories: Trajectory[],
    options?: AnalyzeOptions
  ): Promise<LearningCandidate[]>;

  /**
   * Check if a candidate is a duplicate of existing candidates (optional).
   * Used for deduplication during extraction.
   */
  isDuplicate?(
    candidate: LearningCandidate,
    existing: LearningCandidate[]
  ): boolean;

  /**
   * Compute similarity between two candidates (optional).
   * Returns 0-1 similarity score.
   */
  computeSimilarity?(a: LearningCandidate, b: LearningCandidate): number;
}

/**
 * Options for analyze operations
 */
export interface AnalyzeOptions {
  /** Specific turn range to analyze */
  turnRange?: [number, number];
  /** Minimum confidence threshold */
  minConfidence?: number;
  /** Kinds of learning to extract */
  kinds?: LearningKind[];
  /** Additional context to consider */
  context?: string;
  /** Skip validation/quality gates */
  skipValidation?: boolean;
}

// =============================================================================
// PROVIDER CONFIGURATION
// =============================================================================

/**
 * Configuration for the naive learning provider
 */
export interface NaiveProviderConfig {
  /** LLM provider for automatic extraction (optional) */
  llmProvider?: import('../types.js').LLMProvider;
  /** Minimum confidence for extraction */
  minConfidence?: number;
  /** Whether to run quality gates */
  runQualityGates?: boolean;
  /** Credit assignment strategy */
  creditStrategy?: 'simple' | 'uniform' | 'llm';
}

/**
 * Configuration for cognitive-core provider (future)
 */
export interface CognitiveCoreProviderConfig {
  /** Path to cognitive-core pipeline or instance */
  pipeline?: unknown;
  /** Whether to use batch learning */
  useBatchLearning?: boolean;
  /** Embedding provider for deduplication */
  embeddingProvider?: unknown;
}

// =============================================================================
// RESULT TYPES
// =============================================================================

/**
 * Result of a learning analysis operation
 */
export interface AnalysisResult {
  /** Candidates that passed all checks */
  candidates: LearningCandidate[];
  /** Candidates that were rejected (with reasons) */
  rejected: RejectedCandidate[];
  /** Provider that performed the analysis */
  provider: string;
  /** How long analysis took (ms) */
  durationMs: number;
  /** Trajectories analyzed */
  trajectoriesAnalyzed: number;
}

/**
 * A candidate that was rejected during analysis
 */
export interface RejectedCandidate {
  /** The rejected candidate */
  candidate: Partial<LearningCandidate>;
  /** Why it was rejected */
  reason: string;
  /** Which check failed */
  failedCheck?: string;
  /** Score if applicable */
  score?: number;
}
