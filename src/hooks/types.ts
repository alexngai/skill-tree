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
  // Skill runtime lifecycle (usage/matching)
  | 'skill:activated'
  | 'skill:matched'
  | 'skill:applied'
  | 'skill:feedback'
  // Skill CRUD lifecycle (creation/modification)
  | 'skill:created'
  | 'skill:updated'
  | 'skill:deprecated'
  | 'skill:deleted'
  // Validation lifecycle
  | 'validation:before'
  | 'validation:after'
  | 'validation:failed'
  // Composition lifecycle
  | 'composition:suggested'
  | 'composition:approved'
  | 'composition:created';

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
 * Context for skill runtime hooks (activation/matching/usage)
 */
export interface SkillRuntimeHookContext extends BaseHookContext {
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
 * Context for skill CRUD hooks (create/update/deprecate/delete)
 */
export interface SkillCrudHookContext extends BaseHookContext {
  event: 'skill:created' | 'skill:updated' | 'skill:deprecated' | 'skill:deleted';
  skill: Skill;
  /** Previous version (on skill:updated) */
  previousVersion?: string;
  /** Deprecation reason (on skill:deprecated) */
  deprecationReason?: string;
}

/**
 * Context for validation hooks
 */
export interface ValidationHookContext extends BaseHookContext {
  event: 'validation:before' | 'validation:after' | 'validation:failed';
  skill: Skill;
  /** Validation result (on validation:after or validation:failed) */
  result?: {
    passed: boolean;
    testsPassed: number;
    testsFailed: number;
    errors: string[];
  };
}

/**
 * Composition suggestion
 */
export interface CompositionSuggestion {
  skillIds: string[];
  mode: 'sequential' | 'conditional' | 'parallel';
  reason: string;
  confidence: number;
}

/**
 * Context for composition hooks
 */
export interface CompositionHookContext extends BaseHookContext {
  event: 'composition:suggested' | 'composition:approved' | 'composition:created';
  /** The skill that triggered the suggestion (on composition:suggested) */
  triggerSkill?: Skill;
  /** Suggested compositions (on composition:suggested) */
  suggestions?: CompositionSuggestion[];
  /** The approved suggestion (on composition:approved) */
  approvedSuggestion?: CompositionSuggestion;
  /** The created compound skill (on composition:created) */
  compoundSkill?: Skill;
}

/**
 * Union of all hook contexts
 */
export type HookContext =
  | ExtractionHookContext
  | QualityHookContext
  | StorageHookContext
  | SessionHookContext
  | SkillRuntimeHookContext
  | SkillCrudHookContext
  | ValidationHookContext
  | CompositionHookContext;

/**
 * Legacy alias for backward compatibility
 * @deprecated Use SkillRuntimeHookContext instead
 */
export type SkillHookContext = SkillRuntimeHookContext;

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
  /** Current agent ID */
  currentAgentId?: string;
  /** Agent metadata */
  agentMetadata?: Record<string, unknown>;
  /** Pending extractions */
  pendingExtractions: Trajectory[];
}

/**
 * Configuration for starting a session
 */
export interface SessionConfig {
  /** Optional session ID (auto-generated if not provided) */
  sessionId?: string;
  /** Agent ID that owns this session */
  agentId: string;
  /** Human-readable agent name */
  agentName?: string;
  /** Additional agent metadata */
  agentMetadata?: Record<string, unknown>;
}
