/**
 * Hook Registry for managing and executing hooks
 */

import { randomUUID } from 'crypto';
import type {
  HookEvent,
  HookHandler,
  HookPriority,
  HookContext,
  HookResult,
  RegisteredHook,
} from './types.js';

/**
 * Options for registering a hook
 */
export interface RegisterHookOptions {
  /** Hook name for display */
  name: string;
  /** Events to listen for */
  events: HookEvent | HookEvent[];
  /** Handler function */
  handler: HookHandler;
  /** Execution priority (default: 'normal') */
  priority?: HookPriority;
  /** Whether the hook is enabled (default: true) */
  enabled?: boolean;
  /** Optional filter function */
  filter?: (context: HookContext) => boolean;
}

/**
 * Result of executing hooks for an event
 */
export interface HookExecutionResult {
  /** Event that was triggered */
  event: HookEvent;
  /** Number of hooks executed */
  executedCount: number;
  /** Number of hooks that passed */
  passedCount: number;
  /** Whether all hooks passed */
  allPassed: boolean;
  /** Whether execution was aborted */
  aborted: boolean;
  /** Results from each hook */
  results: Array<{
    hookId: string;
    hookName: string;
    result: HookResult;
    duration: number;
  }>;
  /** Total execution time (ms) */
  totalDuration: number;
}

/**
 * Priority order for hook execution
 */
const PRIORITY_ORDER: Record<HookPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

/**
 * Registry for managing hooks
 */
export class HookRegistry {
  private hooks: Map<string, RegisteredHook> = new Map();
  private eventIndex: Map<HookEvent, Set<string>> = new Map();

  /**
   * Register a new hook
   */
  register(options: RegisterHookOptions): string {
    const id = randomUUID();
    const events = Array.isArray(options.events) ? options.events : [options.events];

    const hook: RegisteredHook = {
      id,
      name: options.name,
      events,
      handler: options.handler,
      priority: options.priority || 'normal',
      enabled: options.enabled !== false,
      filter: options.filter,
    };

    this.hooks.set(id, hook);

    // Update event index
    for (const event of events) {
      if (!this.eventIndex.has(event)) {
        this.eventIndex.set(event, new Set());
      }
      this.eventIndex.get(event)!.add(id);
    }

    return id;
  }

  /**
   * Unregister a hook
   */
  unregister(hookId: string): boolean {
    const hook = this.hooks.get(hookId);
    if (!hook) return false;

    // Remove from event index
    for (const event of hook.events) {
      this.eventIndex.get(event)?.delete(hookId);
    }

    this.hooks.delete(hookId);
    return true;
  }

  /**
   * Enable a hook
   */
  enable(hookId: string): boolean {
    const hook = this.hooks.get(hookId);
    if (!hook) return false;
    hook.enabled = true;
    return true;
  }

  /**
   * Disable a hook
   */
  disable(hookId: string): boolean {
    const hook = this.hooks.get(hookId);
    if (!hook) return false;
    hook.enabled = false;
    return true;
  }

  /**
   * Get a hook by ID
   */
  get(hookId: string): RegisteredHook | undefined {
    return this.hooks.get(hookId);
  }

  /**
   * List all registered hooks
   */
  list(): RegisteredHook[] {
    return Array.from(this.hooks.values());
  }

  /**
   * List hooks for a specific event
   */
  listForEvent(event: HookEvent): RegisteredHook[] {
    const hookIds = this.eventIndex.get(event);
    if (!hookIds) return [];

    return Array.from(hookIds)
      .map((id) => this.hooks.get(id)!)
      .filter((hook) => hook.enabled)
      .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
  }

  /**
   * Execute hooks for an event
   */
  async execute(
    event: HookEvent,
    context: Omit<HookContext, 'invocationId' | 'timestamp'>
  ): Promise<HookExecutionResult> {
    const startTime = Date.now();
    const hooks = this.listForEvent(event);
    const results: HookExecutionResult['results'] = [];

    let aborted = false;

    // Build full context
    const fullContext: HookContext = {
      ...context,
      invocationId: randomUUID(),
      timestamp: new Date(),
    } as HookContext;

    for (const hook of hooks) {
      if (aborted) break;

      // Check filter
      if (hook.filter && !hook.filter(fullContext)) {
        continue;
      }

      const hookStart = Date.now();
      let result: HookResult;

      try {
        result = await hook.handler(fullContext);
      } catch (error) {
        result = {
          continue: true,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }

      const duration = Date.now() - hookStart;
      results.push({
        hookId: hook.id,
        hookName: hook.name,
        result,
        duration,
      });

      if (!result.continue) {
        aborted = true;
      }
    }

    const totalDuration = Date.now() - startTime;
    const passedCount = results.filter((r) => r.result.continue && !r.result.error).length;

    return {
      event,
      executedCount: results.length,
      passedCount,
      allPassed: passedCount === results.length,
      aborted,
      results,
      totalDuration,
    };
  }

  /**
   * Execute hooks and allow modification of data (for 'before' hooks)
   */
  async executeWithTransform<T>(
    event: HookEvent,
    context: Omit<HookContext, 'invocationId' | 'timestamp'>,
    data: T
  ): Promise<{ result: HookExecutionResult; data: T }> {
    const executionResult = await this.execute(event, context);
    let transformedData = data;

    // Apply modifications from hooks in order
    for (const hookResult of executionResult.results) {
      if (hookResult.result.modified !== undefined) {
        transformedData = hookResult.result.modified as T;
      }
    }

    return { result: executionResult, data: transformedData };
  }

  /**
   * Clear all hooks
   */
  clear(): void {
    this.hooks.clear();
    this.eventIndex.clear();
  }

  /**
   * Get statistics about registered hooks
   */
  stats(): {
    totalHooks: number;
    enabledHooks: number;
    hooksByEvent: Record<string, number>;
    hooksByPriority: Record<HookPriority, number>;
  } {
    const hooks = Array.from(this.hooks.values());
    const hooksByEvent: Record<string, number> = {};
    const hooksByPriority: Record<HookPriority, number> = {
      high: 0,
      normal: 0,
      low: 0,
    };

    for (const hook of hooks) {
      hooksByPriority[hook.priority]++;
      for (const event of hook.events) {
        hooksByEvent[event] = (hooksByEvent[event] || 0) + 1;
      }
    }

    return {
      totalHooks: hooks.length,
      enabledHooks: hooks.filter((h) => h.enabled).length,
      hooksByEvent,
      hooksByPriority,
    };
  }
}

/**
 * Global hook registry instance
 */
export const hookRegistry = new HookRegistry();
