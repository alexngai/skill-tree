/**
 * Types for the hooks system
 *
 * Session lifecycle tracking belongs to sessionlog.
 * Skill runtime hooks (matched/applied/feedback) belong to cognitive-core.
 * skill-tree hooks cover storage and CRUD lifecycle only.
 */

import type { Skill } from '../types.js';

// =============================================================================
// Hook Event Types
// =============================================================================

/**
 * Events that can trigger hooks
 */
export type HookEvent =
  // Storage lifecycle
  | 'storage:before-save'
  | 'storage:after-save'
  | 'storage:before-delete'
  | 'storage:after-delete'
  // Skill CRUD lifecycle (creation/modification)
  | 'skill:created'
  | 'skill:updated'
  | 'skill:deprecated'
  | 'skill:deleted';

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
 * Union of all hook contexts
 */
export type HookContext =
  | StorageHookContext
  | SkillCrudHookContext;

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
