/**
 * Types for the hooks and activation system
 */

import type { Skill, Trajectory, ExtractionResult, QualityGateResult } from '../types.js';

// =============================================================================
// Hook Event Types
// =============================================================================

/**
 * Events that can trigger hooks
 */
export type HookEvent =
  // Extraction lifecycle
  | 'extraction:before'
  | 'extraction:after'
  | 'extraction:error'
  // Quality gate events
  | 'quality:before'
  | 'quality:after'
  | 'quality:failed'
  // Storage lifecycle
  | 'storage:before-save'
  | 'storage:after-save'
  | 'storage:before-delete'
  | 'storage:after-delete'
  // Session lifecycle
  | 'session:start'
  | 'session:end'
  | 'session:message'
  // Skill lifecycle
  | 'skill:activated'
  | 'skill:matched'
  | 'skill:applied'
  | 'skill:feedback';

/**
 * Priority levels for hook execution
 */
export type HookPriority = 'high' | 'normal' | 'low';

// =============================================================================
// Hook Context Types
// =============================================================================

/**
 * Base context shared by all hooks
 */
export interface BaseHookContext {
  /** Unique ID for this hook invocation */
  invocationId: string;
  /** Timestamp when the hook was triggered */
  timestamp: Date;
  /** Additional metadata */
  metadata?: Record<string, unknown>;
}

/**
 * Context for extraction hooks
 */
export interface ExtractionHookContext extends BaseHookContext {
  event: 'extraction:before' | 'extraction:after' | 'extraction:error';
  trajectory: Trajectory;
  /** Available after extraction:after */
  result?: ExtractionResult;
  /** Available when extraction:error */
  error?: Error;
}

/**
 * Context for quality gate hooks
 */
export interface QualityHookContext extends BaseHookContext {
  event: 'quality:before' | 'quality:after' | 'quality:failed';
  skill: Skill;
  /** Available after quality:after or quality:failed */
  results?: QualityGateResult[];
  /** Whether all gates passed (after quality:after) */
  passed?: boolean;
}

/**
 * Context for storage hooks
 */
export interface StorageHookContext extends BaseHookContext {
  event: 'storage:before-save' | 'storage:after-save' | 'storage:before-delete' | 'storage:after-delete';
  skill: Skill;
  /** Operation type */
  operation: 'save' | 'delete';
  /** Whether the operation was successful */
  success?: boolean;
}

/**
 * Context for session hooks
 */
export interface SessionHookContext extends BaseHookContext {
  event: 'session:start' | 'session:end' | 'session:message';
  sessionId: string;
  /** Available on session:end */
  trajectory?: Trajectory;
  /** Message content (on session:message) */
  message?: {
    role: 'user' | 'assistant';
    content: string;
  };
}

/**
 * Context for skill activation hooks
 */
export interface SkillHookContext extends BaseHookContext {
  event: 'skill:activated' | 'skill:matched' | 'skill:applied' | 'skill:feedback';
  skill: Skill;
  /** Match score (on skill:matched) */
  matchScore?: number;
  /** Application result (on skill:applied) */
  applicationResult?: {
    success: boolean;
    output?: string;
  };
  /** Feedback data (on skill:feedback) */
  feedback?: {
    type: 'positive' | 'negative' | 'neutral';
    comment?: string;
  };
}

/**
 * Union of all hook contexts
 */
export type HookContext =
  | ExtractionHookContext
  | QualityHookContext
  | StorageHookContext
  | SessionHookContext
  | SkillHookContext;

// =============================================================================
// Hook Handler Types
// =============================================================================

/**
 * Result from a hook handler
 */
export interface HookResult {
  /** Whether to continue processing (false to abort) */
  continue: boolean;
  /** Modified data (for before hooks that can transform data) */
  modified?: unknown;
  /** Message explaining the result */
  message?: string;
  /** Error if the hook failed */
  error?: Error;
}

/**
 * Hook handler function
 */
export type HookHandler<T extends HookContext = HookContext> = (
  context: T
) => Promise<HookResult> | HookResult;

/**
 * Registered hook definition
 */
export interface RegisteredHook {
  /** Unique hook ID */
  id: string;
  /** Hook name for display */
  name: string;
  /** Events this hook listens to */
  events: HookEvent[];
  /** Handler function */
  handler: HookHandler;
  /** Execution priority */
  priority: HookPriority;
  /** Whether the hook is enabled */
  enabled: boolean;
  /** Optional filter to control when hook runs */
  filter?: (context: HookContext) => boolean;
}

// =============================================================================
// Activation Types
// =============================================================================

/**
 * Activation trigger types
 */
export type ActivationTrigger =
  | 'manual' // User explicitly triggered
  | 'session-end' // Triggered when session ends
  | 'threshold' // Triggered when certain thresholds are met
  | 'scheduled' // Triggered on a schedule
  | 'pattern-match'; // Triggered when patterns are detected

/**
 * Configuration for auto-activation
 */
export interface ActivationConfig {
  /** Enable auto-extraction on session end */
  autoExtractOnSessionEnd: boolean;
  /** Minimum session length (turns) before auto-extract */
  minSessionLength: number;
  /** Minimum confidence threshold for auto-extraction */
  minConfidence: number;
  /** Patterns that trigger extraction */
  triggerPatterns: string[];
  /** Cooldown between activations (ms) */
  activationCooldown: number;
  /** Maximum extractions per session */
  maxExtractionsPerSession: number;
}

/**
 * Default activation configuration
 */
export const DEFAULT_ACTIVATION_CONFIG: ActivationConfig = {
  autoExtractOnSessionEnd: false,
  minSessionLength: 3,
  minConfidence: 0.7,
  triggerPatterns: [
    'fixed the issue',
    'solved the problem',
    'that worked',
    'successfully',
  ],
  activationCooldown: 60000, // 1 minute
  maxExtractionsPerSession: 5,
};

/**
 * Activation state tracking
 */
export interface ActivationState {
  /** Last activation timestamp */
  lastActivation?: Date;
  /** Number of activations this session */
  sessionActivations: number;
  /** Current session ID */
  currentSessionId?: string;
  /** Pending extractions */
  pendingExtractions: Trajectory[];
}
