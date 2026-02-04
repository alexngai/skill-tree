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
 * Status of a learning candidate in its lifecycle
 */
export type CandidateStatus = 'pending' | 'promoted' | 'rejected';

/**
 * A candidate piece of knowledge extracted from trajectories.
 * skill-tree owns this interface; providers convert their output to it.
 */
export interface LearningCandidate {
  /** What kind of knowledge is this */
  kind: LearningKind;

  /** Unique identifier (provider-generated, used as skill.id in SkillBank) */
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

  // Persistence fields (added for storage)

  /** When the candidate was created */
  createdAt?: Date;

  /** When the candidate was last updated */
  updatedAt?: Date;

  /** Current status in the lifecycle */
  status?: CandidateStatus;

  /** If promoted, the ID of the skill it became */
  promotedToSkillId?: string;

  /** If rejected, the reason */
  rejectionReason?: string;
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
// PROVIDER CAPABILITIES
// =============================================================================

/**
 * Declares what a learning provider can do.
 * Used by SkillBank to determine how to interact with the provider.
 */
export interface ProviderCapabilities {
  /** Provider accumulates trajectories for batch processing */
  accumulating: boolean;

  /** Provider accepts outcome feedback for refinement */
  feedbackEnabled: boolean;

  /** Provider manages its own persistent state */
  persistent: boolean;

  /** Minimum trajectories before meaningful extraction (if accumulating) */
  minTrajectories?: number;

  /** Kinds of learning this provider extracts */
  supportedKinds: LearningKind[];
}

// =============================================================================
// PROVIDER INTERFACE
// =============================================================================

/**
 * Interface for learning providers.
 *
 * Providers analyze trajectories and produce learning candidates.
 * Each provider manages its own internal state and persistence.
 * Candidate IDs are provider-generated and used consistently in SkillBank.
 *
 * skill-tree includes a naive provider out of the box.
 * External engines like cognitive-core can implement this interface.
 */
export interface LearningProvider {
  /** Provider name for identification */
  readonly name: string;

  /** Provider description */
  readonly description?: string;

  /** Provider capabilities */
  readonly capabilities: ProviderCapabilities;

  /**
   * Analyze a trajectory and extract learning candidates.
   *
   * For accumulating providers, may return empty candidates until
   * internal thresholds are met or flush() is called.
   *
   * Provider handles its own trajectory format conversion internally.
   */
  analyze(
    trajectory: Trajectory,
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult>;

  /**
   * Analyze multiple trajectories together.
   * Enables cross-trajectory pattern detection.
   */
  analyzeBatch?(
    trajectories: Trajectory[],
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult>;

  /**
   * Force extraction from accumulated trajectories.
   * Only meaningful for accumulating providers.
   */
  flush?(): Promise<AnalyzeResult>;

  /**
   * Record outcome when a candidate is applied.
   * Provider updates its internal state and returns updates for SkillBank.
   */
  recordOutcome?(feedback: OutcomeFeedback): Promise<OutcomeResult>;

  /**
   * Initialize provider (load persisted state, etc.)
   */
  initialize?(): Promise<void>;

  /**
   * Shutdown cleanly (persist state, release resources)
   */
  shutdown?(): Promise<void>;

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

// =============================================================================
// ANALYZE OPTIONS & RESULTS
// =============================================================================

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
  /** Force immediate extraction (skip accumulation for accumulating providers) */
  forceImmediate?: boolean;
}

/**
 * Result of analyzing trajectory(ies)
 */
export interface AnalyzeResult {
  /** Newly extracted candidates */
  candidates: LearningCandidate[];

  /** Updates to existing candidates */
  updates?: CandidateUpdate[];

  /** Candidates to demote */
  demotions?: CandidateDemotion[];

  /** Anti-patterns discovered */
  antiPatterns?: AntiPattern[];

  /** Provider state after analysis */
  providerState?: {
    pendingCount: number;
    readyForFlush: boolean;
  };

  /** Analysis metadata */
  metadata: {
    trajectoriesAnalyzed: number;
    durationMs: number;
  };
}

// =============================================================================
// OUTCOME FEEDBACK & RESULTS
// =============================================================================

/**
 * Feedback about a candidate's outcome when applied
 */
export interface OutcomeFeedback {
  /** Which candidate was applied (provider-generated ID) */
  candidateId: string;

  /** Did it work? */
  success: boolean;

  /** Trajectory where it was applied */
  trajectoryId: string;

  /** Context that might explain success/failure */
  context?: string;

  /** How it failed (if !success) */
  failureMode?: string;

  /** User signal if available */
  userSignal?: 'positive' | 'negative' | 'neutral';
}

/**
 * Result of recording an outcome
 */
export interface OutcomeResult {
  /** Whether outcome was recorded by provider */
  recorded: boolean;

  /** Updates to apply to stored skills */
  updates?: CandidateUpdate[];

  /** New anti-patterns discovered */
  antiPatterns?: AntiPattern[];
}

// =============================================================================
// CANDIDATE UPDATES & DEMOTIONS
// =============================================================================

/**
 * Update to an existing candidate/skill
 */
export interface CandidateUpdate {
  /** Candidate ID (provider-generated, used as skill.id in SkillBank) */
  candidateId: string;

  /** New trigger to add */
  addTrigger?: TriggerSpec;

  /** Context-specific refinement */
  refinement?: {
    context: string;
    addition: string;
    source: 'success' | 'failure' | 'manual';
  };

  /** Confidence adjustment (-1 to +1) */
  confidenceAdjustment?: number;

  /** Increment success counter */
  incrementSuccess?: boolean;

  /** Increment failure counter */
  incrementFailure?: boolean;
}

/**
 * Demotion of an existing candidate/skill
 */
export interface CandidateDemotion {
  candidateId: string;
  reason: string;
  newConfidence: number;
  deprecate?: boolean;
}

// =============================================================================
// ANTI-PATTERNS
// =============================================================================

/**
 * Anti-pattern: context where a candidate should NOT be used.
 * Stored as separate metadata in SkillBank.
 */
export interface AntiPattern {
  /** Unique ID (provider-generated) */
  id: string;

  /** Which candidate this applies to */
  candidateId: string;

  /** Pattern/context where candidate should NOT be used */
  pattern: string;

  /** Why it doesn't work in this context */
  reason: string;

  /** Trajectory where this was discovered */
  discoveredFrom: string;

  /** When discovered */
  createdAt: Date;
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
 * Configuration for cognitive-core provider
 */
export interface CognitiveCoreProviderConfig {
  /** Base path for cognitive-core's persistent storage */
  storagePath?: string;
  /** Minimum trajectories before batch extraction */
  minTrajectories?: number;
  /** Similarity threshold for playbook deduplication */
  deduplicationThreshold?: number;
  /** Credit assignment strategy */
  creditStrategy?: 'simple' | 'contribution' | 'llm';
  /** Whether to convert trajectories to ReAct format */
  convertToReAct?: boolean;
}

// =============================================================================
// LEGACY RESULT TYPES (for backward compatibility)
// =============================================================================

/**
 * Result of a learning analysis operation (legacy format)
 * @deprecated Use AnalyzeResult instead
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
