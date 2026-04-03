/**
 * Built-in hooks for common use cases
 *
 * Runtime metrics hooks (matched/applied/feedback) have moved to cognitive-core
 * which handles skill usage tracking via sessionlog integration.
 */

import type {
  HookHandler,
  HookResult,
  StorageHookContext,
} from './types.js';
import type { RegisterHookOptions } from './registry.js';

// =============================================================================
// Logging Hooks
// =============================================================================

/**
 * Creates a logging hook that logs all events
 */
export function createLoggingHook(
  logger: (message: string, context?: Record<string, unknown>) => void = console.log
): RegisterHookOptions {
  return {
    name: 'logging-hook',
    events: [
      'storage:before-save',
      'storage:after-save',
      'skill:created',
      'skill:updated',
      'skill:deleted',
    ],
    priority: 'low',
    handler: async (context): Promise<HookResult> => {
      logger(`[Hook] ${context.event}`, {
        invocationId: context.invocationId,
        timestamp: context.timestamp,
      });
      return { continue: true };
    },
  };
}

// =============================================================================
// Storage Hooks
// =============================================================================

/**
 * Creates a hook that backs up skills before save
 */
export function createBackupHook(
  backupFn: (skill: unknown) => Promise<void>
): RegisterHookOptions {
  const handler: HookHandler<StorageHookContext> = async (context) => {
    if (context.event !== 'storage:before-save') {
      return { continue: true };
    }

    try {
      await backupFn(context.skill);
      return { continue: true };
    } catch (error) {
      return {
        continue: true, // Don't block save on backup failure
        error: error instanceof Error ? error : new Error(String(error)),
        message: 'Backup failed but continuing with save',
      };
    }
  };

  return {
    name: 'backup-hook',
    events: ['storage:before-save'],
    priority: 'high',
    handler: handler as HookHandler,
  };
}

/**
 * Creates a hook that validates skills before save
 */
export function createSaveValidationHook(options: {
  requiredFields?: (keyof any)[];
  maxDescriptionLength?: number;
  requireTriggers?: boolean;
}): RegisterHookOptions {
  const handler: HookHandler<StorageHookContext> = async (context) => {
    if (context.event !== 'storage:before-save') {
      return { continue: true };
    }

    const skill = context.skill;
    const errors: string[] = [];

    // Check required fields
    if (options.requiredFields) {
      for (const field of options.requiredFields) {
        if (!(skill as unknown as Record<string, unknown>)[field as string]) {
          errors.push(`Missing required field: ${String(field)}`);
        }
      }
    }

    // Check description length
    if (
      options.maxDescriptionLength &&
      skill.description &&
      skill.description.length > options.maxDescriptionLength
    ) {
      errors.push(
        `Description too long: ${skill.description.length} > ${options.maxDescriptionLength}`
      );
    }

    // Check instructions requirement
    if (options.requireTriggers && (!skill.instructions || skill.instructions.trim() === '')) {
      errors.push('Skill must have instructions');
    }

    if (errors.length > 0) {
      return {
        continue: false,
        message: errors.join('; '),
      };
    }

    return { continue: true };
  };

  return {
    name: 'save-validation',
    events: ['storage:before-save'],
    priority: 'high',
    handler: handler as HookHandler,
  };
}

// =============================================================================
// Composite Hook Utilities
// =============================================================================

/**
 * Combines multiple hook handlers into one
 */
export function combineHandlers(
  ...handlers: HookHandler[]
): HookHandler {
  return async (context) => {
    for (const handler of handlers) {
      const result = await handler(context);
      if (!result.continue) {
        return result;
      }
    }
    return { continue: true };
  };
}

/**
 * Creates a conditional hook that only runs when filter passes
 */
export function conditionalHook(
  filter: (context: any) => boolean,
  handler: HookHandler
): HookHandler {
  return async (context) => {
    if (!filter(context)) {
      return { continue: true };
    }
    return handler(context);
  };
}
