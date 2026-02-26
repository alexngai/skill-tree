/**
 * SyncManager - Orchestrates sync within SkillBank
 *
 * Bridges GitSyncAdapter with SkillBank's hook system to enable
 * automatic change tracking and configurable push/pull behavior.
 */

import { GitSyncAdapter } from './git-sync-adapter.js';
import type {
  SyncConfig,
  SyncResult,
  SyncStatus,
  FetchResult,
  PullOptions,
  PushOptions,
  SkillConflict,
  ConflictResolution,
} from './types.js';
import type { HookRegistry } from '../hooks/registry.js';
import type { StorageHookContext } from '../hooks/types.js';

/**
 * Options for creating a SyncManager
 */
export interface SyncManagerOptions {
  /** Path to the git repository (same as filesystem storage basePath) */
  repoPath: string;

  /** Full sync configuration */
  config: SyncConfig;

  /** Hook registry for listening to storage events */
  hookRegistry: HookRegistry;
}

/**
 * Orchestrates git-based sync within SkillBank.
 *
 * Listens to storage hooks to track local changes and manages
 * push behavior based on the configured sync mode.
 */
export class SyncManager {
  private adapter: GitSyncAdapter;
  private hookRegistry: HookRegistry;
  private config: SyncConfig;
  private periodicTimer?: ReturnType<typeof setInterval>;
  private pendingChanges = new Set<string>();
  private hookIds: string[] = [];
  private initialized = false;
  private pushDebounceTimer?: ReturnType<typeof setTimeout>;
  private readonly DEBOUNCE_MS = 500;

  constructor(options: SyncManagerOptions) {
    this.config = options.config;
    this.hookRegistry = options.hookRegistry;
    this.adapter = new GitSyncAdapter({
      repoPath: options.repoPath,
      config: options.config,
    });
  }

  /**
   * Initialize the sync adapter and register hooks.
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    await this.adapter.initialize();
    this.registerHooks();

    // Start periodic timer if configured
    if (this.config.sync.mode === 'periodic' && this.config.sync.intervalMs) {
      this.periodicTimer = setInterval(() => {
        this.pushIfPending().catch((err) => {
          console.error('[SyncManager] Periodic push error:', err);
        });
      }, this.config.sync.intervalMs);
    }

    this.initialized = true;
  }

  /**
   * Shutdown: clear timers and unregister hooks.
   */
  async shutdown(): Promise<void> {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = undefined;
    }
    if (this.pushDebounceTimer) {
      clearTimeout(this.pushDebounceTimer);
      this.pushDebounceTimer = undefined;
    }

    for (const hookId of this.hookIds) {
      this.hookRegistry.unregister(hookId);
    }
    this.hookIds = [];
    this.pendingChanges.clear();
    this.initialized = false;
  }

  // ===========================================================================
  // Public API (delegated to GitSyncAdapter)
  // ===========================================================================

  /**
   * Fetch remote changes without applying them.
   */
  async fetch(): Promise<FetchResult> {
    this.ensureInitialized();
    return this.adapter.fetch();
  }

  /**
   * Pull remote changes and merge into local storage.
   */
  async pull(options?: PullOptions): Promise<SyncResult> {
    this.ensureInitialized();
    return this.adapter.pull(options);
  }

  /**
   * Push local changes to the remote.
   */
  async push(options?: PushOptions): Promise<SyncResult> {
    this.ensureInitialized();
    const result = await this.adapter.push(options);
    this.pendingChanges.clear();
    return result;
  }

  /**
   * Get current sync status.
   */
  async status(): Promise<SyncStatus> {
    this.ensureInitialized();
    return this.adapter.status();
  }

  /**
   * List pending merge conflicts.
   */
  async listConflicts(): Promise<SkillConflict[]> {
    this.ensureInitialized();
    return this.adapter.listConflicts();
  }

  /**
   * Resolve a merge conflict for a specific skill.
   */
  async resolveConflict(skillId: string, resolution: ConflictResolution): Promise<void> {
    this.ensureInitialized();
    return this.adapter.resolveConflict(skillId, resolution);
  }

  /**
   * Get the set of skill IDs modified since the last push.
   */
  getPendingChanges(): ReadonlySet<string> {
    return this.pendingChanges;
  }

  // ===========================================================================
  // Internal
  // ===========================================================================

  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('SyncManager not initialized. Call initialize() first.');
    }
  }

  private registerHooks(): void {
    // Track saves
    const saveHookId = this.hookRegistry.register({
      name: 'sync-change-tracker-save',
      events: ['storage:after-save'],
      priority: 'low',
      handler: (context) => {
        const ctx = context as StorageHookContext;
        if (ctx.skill?.id) {
          this.trackChange(ctx.skill.id);
        }
        return { continue: true };
      },
    });
    this.hookIds.push(saveHookId);

    // Track deletes
    const deleteHookId = this.hookRegistry.register({
      name: 'sync-change-tracker-delete',
      events: ['storage:after-delete'],
      priority: 'low',
      handler: (context) => {
        const ctx = context as StorageHookContext;
        if (ctx.skill?.id) {
          this.trackChange(ctx.skill.id);
        }
        return { continue: true };
      },
    });
    this.hookIds.push(deleteHookId);
  }

  private trackChange(skillId: string): void {
    this.pendingChanges.add(skillId);

    if (this.config.sync.mode === 'on-change') {
      this.debouncedPush();
    }
  }

  private debouncedPush(): void {
    if (this.pushDebounceTimer) {
      clearTimeout(this.pushDebounceTimer);
    }
    this.pushDebounceTimer = setTimeout(() => {
      this.pushDebounceTimer = undefined;
      this.pushIfPending().catch((err) => {
        console.error('[SyncManager] On-change push error:', err);
      });
    }, this.DEBOUNCE_MS);
  }

  private async pushIfPending(): Promise<void> {
    if (this.pendingChanges.size > 0) {
      await this.push();
    }
  }
}

/**
 * Factory function for creating a SyncManager.
 */
export function createSyncManager(options: SyncManagerOptions): SyncManager {
  return new SyncManager(options);
}
