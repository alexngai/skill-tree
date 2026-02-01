/**
 * Hooks and Activation System
 *
 * Provides lifecycle hooks for skill extraction, quality gates, and storage,
 * plus auto-activation triggers for automatic skill extraction.
 */

// Types
export type {
  HookEvent,
  HookPriority,
  BaseHookContext,
  ExtractionHookContext,
  QualityHookContext,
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
  // Extraction
  createExtractionValidationHook,
  createExtractionEnrichmentHook,
  // Quality
  createQualityLoggingHook,
  createQualityBypassHook,
  // Storage
  createBackupHook,
  createSaveValidationHook,
  // Metrics
  createMetricsHook,
  // Utilities
  combineHandlers,
  conditionalHook,
} from './builtin.js';
