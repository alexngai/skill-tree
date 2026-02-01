/**
 * Built-in hooks for common use cases
 */

import type {
  HookHandler,
  HookResult,
  ExtractionHookContext,
  QualityHookContext,
  StorageHookContext,
  SkillHookContext,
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
      'extraction:before',
      'extraction:after',
      'extraction:error',
      'quality:before',
      'quality:after',
      'quality:failed',
      'storage:before-save',
      'storage:after-save',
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
// Extraction Hooks
// =============================================================================

/**
 * Creates a hook that validates trajectory before extraction
 */
export function createExtractionValidationHook(options: {
  minTurns?: number;
  requireToolUse?: boolean;
  requireSuccess?: boolean;
}): RegisterHookOptions {
  const { minTurns = 2, requireToolUse = false, requireSuccess = false } = options;

  const handler: HookHandler<ExtractionHookContext> = async (context) => {
    if (context.event !== 'extraction:before') {
      return { continue: true };
    }

    const trajectory = context.trajectory;

    // Check minimum turns
    if (trajectory.turns.length < minTurns) {
      return {
        continue: false,
        message: `Trajectory too short: ${trajectory.turns.length} < ${minTurns} turns`,
      };
    }

    // Check tool use requirement
    if (requireToolUse) {
      const hasToolUse = trajectory.turns.some(
        (t) => t.toolCalls && t.toolCalls.length > 0
      );
      if (!hasToolUse) {
        return {
          continue: false,
          message: 'Trajectory has no tool usage',
        };
      }
    }

    // Check success requirement
    if (requireSuccess) {
      if (!trajectory.outcome?.success) {
        return {
          continue: false,
          message: 'Trajectory did not end successfully',
        };
      }
    }

    return { continue: true };
  };

  return {
    name: 'extraction-validation',
    events: ['extraction:before'],
    priority: 'high',
    handler: handler as HookHandler,
  };
}

/**
 * Creates a hook that enriches extracted skills with additional metadata
 */
export function createExtractionEnrichmentHook(options: {
  addTimestamp?: boolean;
  addSessionInfo?: boolean;
  customMetadata?: Record<string, unknown>;
}): RegisterHookOptions {
  const handler: HookHandler<ExtractionHookContext> = async (context) => {
    if (context.event !== 'extraction:after' || !context.result?.skill) {
      return { continue: true };
    }

    const skill = context.result.skill;
    const enriched = { ...skill };

    if (options.addTimestamp) {
      enriched.createdAt = new Date();
    }

    if (options.addSessionInfo && context.trajectory.sessionId) {
      if (enriched.source) {
        enriched.source = {
          ...enriched.source,
          sessionId: context.trajectory.sessionId,
        };
      } else {
        enriched.source = {
          type: 'extracted',
          sessionId: context.trajectory.sessionId,
          importedAt: new Date(),
        };
      }
    }

    if (options.customMetadata) {
      // Store in a custom field or notes
      const metadataStr = Object.entries(options.customMetadata)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      enriched.notes = enriched.notes
        ? `${enriched.notes}\n\nMetadata: ${metadataStr}`
        : `Metadata: ${metadataStr}`;
    }

    return {
      continue: true,
      modified: { ...context.result, skill: enriched },
    };
  };

  return {
    name: 'extraction-enrichment',
    events: ['extraction:after'],
    priority: 'normal',
    handler: handler as HookHandler,
  };
}

// =============================================================================
// Quality Gate Hooks
// =============================================================================

/**
 * Creates a hook that logs quality gate failures
 */
export function createQualityLoggingHook(
  onFail?: (skillId: string, failedGates: string[]) => void
): RegisterHookOptions {
  const handler: HookHandler<QualityHookContext> = async (context) => {
    if (context.event !== 'quality:failed' || !context.results) {
      return { continue: true };
    }

    const failedGates = context.results
      .filter((r) => !r.passed)
      .map((r) => r.gateName);

    if (onFail) {
      onFail(context.skill.id, failedGates);
    }

    return { continue: true };
  };

  return {
    name: 'quality-logging',
    events: ['quality:failed'],
    priority: 'low',
    handler: handler as HookHandler,
  };
}

/**
 * Creates a hook that allows quality gate bypass for certain conditions
 */
export function createQualityBypassHook(options: {
  bypassFor?: string[]; // Skill IDs to bypass
  bypassTags?: string[]; // Tags that allow bypass
  bypassGates?: string[]; // Gate names to skip
}): RegisterHookOptions {
  const handler: HookHandler<QualityHookContext> = async (context) => {
    if (context.event !== 'quality:before') {
      return { continue: true };
    }

    const skill = context.skill;

    // Check if skill ID is in bypass list
    if (options.bypassFor?.includes(skill.id)) {
      return {
        continue: true,
        message: `Quality gates bypassed for skill: ${skill.id}`,
        modified: { skipGates: true },
      };
    }

    // Check if skill has bypass tags
    if (options.bypassTags) {
      const hasbypassTag = skill.tags.some((t) => options.bypassTags!.includes(t));
      if (hasbypassTag) {
        return {
          continue: true,
          message: 'Quality gates bypassed due to tags',
          modified: { skipGates: true },
        };
      }
    }

    return { continue: true };
  };

  return {
    name: 'quality-bypass',
    events: ['quality:before'],
    priority: 'high',
    handler: handler as HookHandler,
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

    // Check triggers requirement
    if (options.requireTriggers && skill.triggerConditions.length === 0) {
      errors.push('Skill must have at least one trigger condition');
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
// Skill Lifecycle Hooks
// =============================================================================

/**
 * Creates a hook that tracks skill usage metrics
 */
export function createMetricsHook(
  updateMetrics: (
    skillId: string,
    event: 'matched' | 'applied' | 'feedback',
    data?: unknown
  ) => Promise<void>
): RegisterHookOptions {
  const handler: HookHandler<SkillHookContext> = async (context) => {
    try {
      switch (context.event) {
        case 'skill:matched':
          await updateMetrics(context.skill.id, 'matched', {
            score: context.matchScore,
          });
          break;
        case 'skill:applied':
          await updateMetrics(context.skill.id, 'applied', context.applicationResult);
          break;
        case 'skill:feedback':
          await updateMetrics(context.skill.id, 'feedback', context.feedback);
          break;
      }
    } catch (error) {
      // Don't fail on metrics error
      console.error('Metrics update failed:', error);
    }

    return { continue: true };
  };

  return {
    name: 'metrics-hook',
    events: ['skill:matched', 'skill:applied', 'skill:feedback'],
    priority: 'low',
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
