/**
 * Hooks and Activation System
 *
 * Provides lifecycle hooks for storage and skill events,
 * plus auto-activation triggers.
 */

// Types
export type {
  HookEvent,
  HookPriority,
  BaseHookContext,
  StorageHookContext,
  SessionHookContext,
  SkillHookContext,
  HookContext,
  HookResult,
  HookHandler,
  RegisteredHook,
  ActivationTrigger,
  ActivationConfig,
  ActivationState,
} from './types.js';

export { DEFAULT_ACTIVATION_CONFIG } from './types.js';

// Registry
export {
  HookRegistry,
  hookRegistry,
  type RegisterHookOptions,
  type HookExecutionResult,
} from './registry.js';

// Activation
export {
  ActivationManager,
  createActivationManager,
  type ActivationCheckResult,
  type ActivationCallback,
} from './activation.js';

// Built-in hooks
export {
  // Logging
  createLoggingHook,
  // Storage
  createBackupHook,
  createSaveValidationHook,
  // Metrics
  createMetricsHook,
  // Utilities
  combineHandlers,
  conditionalHook,
} from './builtin.js';
