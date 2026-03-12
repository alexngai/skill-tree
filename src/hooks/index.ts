/**
 * Hooks System
 *
 * Provides lifecycle hooks for storage and skill CRUD events.
 *
 * Session lifecycle tracking → sessionlog
 * Skill runtime hooks (matched/applied/feedback) → cognitive-core
 */

// Types
export type {
  HookEvent,
  HookPriority,
  BaseHookContext,
  StorageHookContext,
  SkillCrudHookContext,
  HookContext,
  HookResult,
  HookHandler,
  RegisteredHook,
} from './types.js';

// Registry
export {
  HookRegistry,
  hookRegistry,
  type RegisterHookOptions,
  type HookExecutionResult,
} from './registry.js';

// Built-in hooks
export {
  // Logging
  createLoggingHook,
  // Storage
  createBackupHook,
  createSaveValidationHook,
  // Utilities
  combineHandlers,
  conditionalHook,
} from './builtin.js';
