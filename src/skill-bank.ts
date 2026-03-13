/**
 * SkillBank - Main orchestrator for skill-tree library
 *
 * Provides a unified interface for:
 * - Storing and retrieving skills
 * - Version management and lineage tracking
 * - Serving layer integration
 * - Federation and sync
 */

import type {
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  StorageAdapter,
  SkillTreeEvent,
  SkillTreeEventHandler,
  SkillScope,
  SkillVisibility,
  MaterializationConfig,
} from './types.js';
import { hasTaxonomySupport } from './types.js';
import { SyncManager } from './sync/sync-manager.js';
import type { SyncConfig } from './sync/types.js';
import { SkillGraphServer } from './serving/graph-server.js';
import type { GraphServerConfig } from './serving/types.js';
import {
  createStorageView,
  createServingEventBridge,
  type SkillStorageView,
  type ServingEventBridge,
  type SkillBankToServingEvent,
  type ServingToSkillBankEvent,
} from './serving/interfaces.js';
import {
  FederationManager,
} from './federation/index.js';
import { MemoryStorageAdapter } from './storage/base.js';
import { CachedStorageAdapter } from './storage/cached.js';
import { LineageTracker, type NewVersionOptions, type ForkOptions, type RollbackOptions } from './versioning/index.js';
import { HookRegistry } from './hooks/registry.js';
import { Materializer } from './materialization/materializer.js';
import type {
  HookEvent,
  HookContext,
  SkillCrudHookContext,
} from './hooks/types.js';

/**
 * Configuration for SkillBank
 */
export interface SkillBankConfig {
  /** Storage configuration */
  storage?:
    | { type: 'memory' }
    | { basePath: string; openSkillsCompatible?: boolean };
  /** Namespace configuration for multi-tier skill trees */
  namespace?: {
    /** Current agent ID (used as owner for personal skills) */
    agentId: string;
    /** Team the agent belongs to */
    team?: string;
    /** Default scope for new skills */
    defaultScope?: SkillScope;
    /** Default visibility for new skills */
    defaultVisibility?: SkillVisibility;
  };
  /** Hook registry for event-driven extensibility */
  hookRegistry?: HookRegistry;
  /** Sync configuration for multi-agent collaboration */
  sync?: {
    /** Sync configuration (remote, agent identity, behavior, conflicts) */
    config: SyncConfig;
    /** Pull remote changes on initialize() (default: false) */
    pullOnInit?: boolean;
  };
  /** Materialization configuration for agent-discoverable skill output */
  materialization?: MaterializationConfig;
}

/**
 * Main SkillBank class
 */
export class SkillBank {
  private storage: StorageAdapter;
  private lineageTracker: LineageTracker;
  private eventHandlers: SkillTreeEventHandler[] = [];
  private initialized = false;

  /** Namespace configuration for multi-tier skill trees */
  private namespaceConfig?: {
    agentId: string;
    team?: string;
    defaultScope: SkillScope;
    defaultVisibility: SkillVisibility;
  };

  /** Federation manager for remote repository connections */
  private federationManager?: FederationManager;

  /** Base path for filesystem storage (needed for federation) */
  private basePath?: string;

  /** Hook registry for event-driven extensibility */
  private hookRegistry: HookRegistry;

  /** Sync manager for multi-agent collaboration */
  private syncManager?: SyncManager;

  /** Whether to pull on initialize */
  private syncPullOnInit = false;

  /** Materializer for agent-discoverable output */
  private materializer?: Materializer;

  constructor(config: SkillBankConfig = {}) {
    // Initialize hook registry (use provided or create new)
    this.hookRegistry = config.hookRegistry ?? new HookRegistry();

    // Initialize storage
    if (config.storage && 'type' in config.storage && config.storage.type === 'memory') {
      this.storage = new MemoryStorageAdapter();
    } else if (config.storage && 'basePath' in config.storage) {
      this.basePath = config.storage.basePath;
      this.storage = new CachedStorageAdapter({
        basePath: config.storage.basePath,
        openSkillsCompatible: config.storage.openSkillsCompatible ?? true,
      });
    } else {
      this.storage = new MemoryStorageAdapter();
    }

    // Initialize lineage tracker
    this.lineageTracker = new LineageTracker(this.storage);

    // Initialize namespace configuration
    if (config.namespace) {
      this.namespaceConfig = {
        agentId: config.namespace.agentId,
        team: config.namespace.team,
        defaultScope: config.namespace.defaultScope || 'personal',
        defaultVisibility: config.namespace.defaultVisibility || 'private',
      };
    }

    // Initialize sync if configured
    if (config.sync) {
      if (!this.basePath) {
        throw new Error(
          'Sync requires a basePath. Configure storage: { basePath: "..." }'
        );
      }
      this.syncManager = new SyncManager({
        repoPath: this.basePath,
        config: config.sync.config,
        hookRegistry: this.hookRegistry,
      });
      this.syncPullOnInit = config.sync.pullOnInit ?? false;
    }

    // Initialize materializer if configured
    if (config.materialization?.enabled && this.basePath) {
      this.materializer = new Materializer(
        this.storage,
        this.basePath,
        config.materialization
      );
    }
  }

  /**
   * Initialize the skill bank (required before use)
   */
  async initialize(): Promise<void> {
    await this.storage.initialize();

    // Initialize federation if basePath is available
    if (this.basePath) {
      this.federationManager = new FederationManager({
        basePath: this.basePath,
        storage: this.storage,
      });
      await this.federationManager.initialize();
    }

    // Initialize sync if configured
    if (this.syncManager) {
      await this.syncManager.initialize();
      if (this.syncPullOnInit) {
        await this.syncManager.pull();
      }
    }

    // Initialize materializer if configured
    if (this.materializer) {
      await this.materializer.initialize();
    }

    this.initialized = true;
  }

  /**
   * Shutdown the skill bank cleanly
   */
  async shutdown(): Promise<void> {
    if (this.syncManager) {
      await this.syncManager.shutdown();
    }
    if (this.materializer) {
      this.materializer.shutdown();
    }
  }

  /**
   * Ensure initialized before operations
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('SkillBank not initialized. Call initialize() first.');
    }
  }

  // ==========================================================================
  // Skill CRUD Operations
  // ==========================================================================

  /**
   * Get a skill by ID
   */
  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();
    return this.storage.getSkill(id, version);
  }

  /**
   * List all skills with optional filtering
   */
  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.listSkills(filter);
  }

  /**
   * Search skills by query (uses SQLite FTS when available)
   */
  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.searchSkills(query);
  }

  /**
   * Save or update a skill
   *
   * Handles:
   * - Setting timestamps (createdAt on new skills, updatedAt always)
   * - Applying namespace if configured
   * - Placing in taxonomy if available
   * - Emitting skill:created or skill:updated events
   */
  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    // Apply namespace if configured and skill doesn't have one
    const prepared = this.ensureNamespace(skill);

    const existing = await this.storage.getSkill(prepared.id);

    // Set timestamps
    if (!existing && !prepared.createdAt) {
      prepared.createdAt = new Date();
    }
    prepared.updatedAt = new Date();

    await this.storage.saveSkill(prepared);

    if (existing) {
      this.emit({ type: 'skill:updated', skill: prepared, previousVersion: existing.version });
    } else {
      this.emit({ type: 'skill:created', skill: prepared });
    }

    // Place in taxonomy if available and storage supports it
    if (prepared.taxonomy && hasTaxonomySupport(this.storage)) {
      try {
        await this.storage.placeInTaxonomy(prepared.id, prepared.taxonomy);
      } catch {
        // Taxonomy placement is optional
      }
    }
  }

  /**
   * Ensure a skill has namespace information
   */
  private ensureNamespace(skill: Skill): Skill {
    if (skill.namespace || !this.namespaceConfig) {
      return skill;
    }

    return {
      ...skill,
      namespace: {
        scope: this.namespaceConfig.defaultScope,
        owner: this.namespaceConfig.agentId,
        team: this.namespaceConfig.team,
        visibility: this.namespaceConfig.defaultVisibility,
      },
    };
  }

  /**
   * Delete a skill
   */
  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await this.storage.deleteSkill(id, version);
    if (deleted) {
      this.emit({ type: 'skill:deleted', skillId: id });
    }
    return deleted;
  }

  /**
   * Deprecate a skill
   */
  async deprecateSkill(id: string): Promise<Skill> {
    this.ensureInitialized();

    const skill = await this.storage.getSkill(id);
    if (!skill) {
      throw new Error(`Skill not found: ${id}`);
    }

    const deprecated: Skill = {
      ...skill,
      status: 'deprecated',
      updatedAt: new Date(),
    };

    await this.storage.saveSkill(deprecated);
    this.emit({ type: 'skill:deprecated', skillId: id });

    return deprecated;
  }

  // ==========================================================================
  // Version Management
  // ==========================================================================

  /**
   * Create a new version of a skill
   */
  async createVersion(
    skillId: string,
    updates: Partial<Skill>,
    options?: NewVersionOptions
  ): Promise<Skill> {
    this.ensureInitialized();

    const newSkill = await this.lineageTracker.createVersion(skillId, updates, options);
    this.emit({
      type: 'skill:updated',
      skill: newSkill,
      previousVersion: newSkill.parentVersion || '',
    });

    return newSkill;
  }

  /**
   * Fork a skill to create a new variant
   */
  async forkSkill(skillId: string, options: ForkOptions): Promise<Skill> {
    this.ensureInitialized();

    const forked = await this.lineageTracker.forkSkill(skillId, options);
    this.emit({ type: 'skill:created', skill: forked });

    return forked;
  }

  /**
   * Get version history for a skill
   */
  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();
    return this.storage.getVersionHistory(skillId);
  }

  /**
   * Get full lineage for a skill
   */
  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();
    return this.storage.getLineage(skillId);
  }

  /**
   * Rollback a skill to a previous version
   */
  async rollbackSkill(
    skillId: string,
    toVersion: string,
    options?: RollbackOptions
  ): Promise<Skill> {
    this.ensureInitialized();
    return this.lineageTracker.rollback(skillId, toVersion, options);
  }

  /**
   * Compare two versions of a skill
   */
  async compareVersions(skillId: string, versionA: string, versionB: string) {
    this.ensureInitialized();
    return this.lineageTracker.compareVersions(skillId, versionA, versionB);
  }

  // ==========================================================================
  // Events
  // ==========================================================================

  /**
   * Subscribe to skill bank events (skill:created, skill:updated, skill:deleted, skill:deprecated).
   * Returns an unsubscribe function.
   *
   * This is for simple, synchronous event listeners. For advanced use cases — async
   * handlers, priority ordering, filtering, or storage-level hooks (storage:after-save,
   * storage:after-delete) — use `getHookRegistry().register()` instead.
   */
  on(handler: SkillTreeEventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => {
      this.off(handler);
    };
  }

  /**
   * Unsubscribe a handler from events
   */
  off(handler: SkillTreeEventHandler): void {
    const index = this.eventHandlers.indexOf(handler);
    if (index >= 0) {
      this.eventHandlers.splice(index, 1);
    }
  }

  /**
   * Get current event handler count
   */
  getEventHandlerCount(): number {
    return this.eventHandlers.length;
  }

  /**
   * Emit an event to all handlers and execute corresponding hooks
   */
  private emit(event: SkillTreeEvent): void {
    // Execute event handlers (synchronous)
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch (error) {
        console.error('Event handler error:', error);
      }
    }

    // Execute hooks asynchronously (fire-and-forget for backward compatibility)
    const hookEvent = this.mapEventToHook(event);
    if (hookEvent) {
      const context = this.buildHookContext(event, hookEvent);
      this.hookRegistry.execute(hookEvent, context).catch((err) => {
        console.error('Hook execution error:', err);
      });
    }

    // Trigger materialization (fire-and-forget)
    if (this.materializer) {
      const materialize = async () => {
        if (event.type === 'skill:created' || event.type === 'skill:updated') {
          await this.materializer!.onSkillChanged(event.skill.id);
        } else if (event.type === 'skill:deleted') {
          await this.materializer!.onSkillDeleted(event.skillId);
        }
      };
      materialize().catch((err) => {
        console.error('Materialization error:', err);
      });
    }
  }

  /**
   * Map SkillTreeEvent type to HookEvent type
   */
  private mapEventToHook(event: SkillTreeEvent): HookEvent | null {
    const mapping: Record<SkillTreeEvent['type'], HookEvent | null> = {
      'skill:created': 'skill:created',
      'skill:updated': 'skill:updated',
      'skill:deprecated': 'skill:deprecated',
      'skill:deleted': 'skill:deleted',
    };
    return mapping[event.type] ?? null;
  }

  /**
   * Build hook context from SkillTreeEvent
   */
  private buildHookContext(
    event: SkillTreeEvent,
    hookEvent: HookEvent
  ): Omit<HookContext, 'invocationId' | 'timestamp'> {
    switch (event.type) {
      case 'skill:created':
        return {
          event: hookEvent as 'skill:created',
          skill: event.skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:updated':
        return {
          event: hookEvent as 'skill:updated',
          skill: event.skill,
          previousVersion: event.previousVersion,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:deprecated':
        return {
          event: hookEvent as 'skill:deprecated',
          skill: { id: event.skillId } as Skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:deleted':
        return {
          event: hookEvent as 'skill:deleted',
          skill: { id: event.skillId } as Skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      default:
        return { event: hookEvent } as Omit<HookContext, 'invocationId' | 'timestamp'>;
    }
  }

  /**
   * Get the underlying storage adapter (for advanced use cases)
   */
  getStorage(): StorageAdapter {
    return this.storage;
  }

  /**
   * Get the hook registry for registering custom hooks
   */
  getHookRegistry(): HookRegistry {
    return this.hookRegistry;
  }

  // ==========================================================================
  // Serving Layer Integration
  // ==========================================================================

  /**
   * Create a serving layer (SkillGraphServer) wired to this SkillBank
   *
   * @example
   * ```typescript
   * const { server, eventBridge, storageView } = await bank.createServingLayer({
   *   initialLoadout: { tags: ['typescript'] },
   *   maxExpanded: 5,
   * });
   *
   * await server.setLoadoutForTask('Fix authentication bug');
   * ```
   */
  async createServingLayer(config?: GraphServerConfig): Promise<{
    server: SkillGraphServer;
    eventBridge: ServingEventBridge;
    storageView: SkillStorageView;
  }> {
    this.ensureInitialized();

    // Create read-only storage view
    const storageView = createStorageView(this.storage);

    // Create event bridge
    const { bridge, emitFromSkillBank, onServingEvent } = createServingEventBridge();

    // Subscribe to SkillBank events and forward to serving layer
    this.on((event) => {
      const servingEvent = this.mapToServingEvent(event);
      if (servingEvent) {
        emitFromSkillBank(servingEvent);
      }
    });

    // Subscribe to serving events and handle in SkillBank
    onServingEvent((event) => {
      this.handleServingEvent(event);
    });

    // Create server with the storage adapter
    const server = new SkillGraphServer(this.storage, config);
    await server.initialize();

    return { server, eventBridge: bridge, storageView };
  }

  /**
   * Map SkillBank events to serving layer events
   */
  private mapToServingEvent(event: SkillTreeEvent): SkillBankToServingEvent | null {
    switch (event.type) {
      case 'skill:created':
        return { type: 'skill:created', skill: event.skill };
      case 'skill:updated':
        return { type: 'skill:updated', skill: event.skill, previousVersion: event.previousVersion };
      case 'skill:deleted':
        return { type: 'skill:deleted', skillId: event.skillId };
      case 'skill:deprecated':
        return { type: 'skill:deprecated', skillId: event.skillId };
      default:
        return null;
    }
  }

  /**
   * Handle events from serving layer
   */
  private async handleServingEvent(event: ServingToSkillBankEvent): Promise<void> {
    switch (event.type) {
      case 'skill:used':
        // Update skill metrics
        const skill = await this.storage.getSkill(event.skillId);
        if (skill) {
          skill.metrics.usageCount++;
          skill.metrics.lastUsed = new Date();
          if (event.success) {
            const total = skill.metrics.usageCount;
            const currentSuccesses = skill.metrics.successRate * (total - 1);
            skill.metrics.successRate = (currentSuccesses + 1) / total;
          } else {
            const total = skill.metrics.usageCount;
            const currentSuccesses = skill.metrics.successRate * (total - 1);
            skill.metrics.successRate = currentSuccesses / total;
          }
          skill.updatedAt = new Date();
          await this.storage.saveSkill(skill);
        }
        break;

      case 'skill:feedback':
        // Record feedback in skill metrics
        const feedbackSkill = await this.storage.getSkill(event.skillId);
        if (feedbackSkill) {
          feedbackSkill.metrics.feedbackScores.push(event.score);
          if (feedbackSkill.metrics.feedbackScores.length > 50) {
            feedbackSkill.metrics.feedbackScores = feedbackSkill.metrics.feedbackScores.slice(-50);
          }
          feedbackSkill.updatedAt = new Date();
          await this.storage.saveSkill(feedbackSkill);
        }
        break;

      case 'skill:requested':
        break;

      case 'loadout:changed':
        break;
    }
  }

  // ==========================================================================
  // Utilities
  // ==========================================================================

  /**
   * Get statistics about the skill bank
   */
  async getStats(): Promise<SkillBankStats> {
    this.ensureInitialized();

    const skills = await this.storage.listSkills();

    const stats: SkillBankStats = {
      totalSkills: skills.length,
      byStatus: {
        draft: 0,
        active: 0,
        deprecated: 0,
        experimental: 0,
      },
      byTag: {},
      avgSuccessRate: 0,
      totalUsage: 0,
    };

    // Initialize namespace stats if config is present
    if (this.namespaceConfig) {
      stats.byScope = { personal: 0, team: 0, global: 0 };
      stats.byVisibility = { private: 0, 'team-only': 0, public: 0 };
    }

    let successRateSum = 0;
    let successRateCount = 0;

    for (const skill of skills) {
      stats.byStatus[skill.status]++;

      for (const tag of skill.tags) {
        stats.byTag[tag] = (stats.byTag[tag] || 0) + 1;
      }

      stats.totalUsage += skill.metrics.usageCount;
      if (skill.metrics.successRate > 0) {
        successRateSum += skill.metrics.successRate;
        successRateCount++;
      }

      if (stats.byScope && stats.byVisibility) {
        const scope = skill.namespace?.scope || 'personal';
        const visibility = skill.namespace?.visibility || 'private';
        stats.byScope[scope]++;
        stats.byVisibility[visibility]++;
      }
    }

    stats.avgSuccessRate = successRateCount > 0 ? successRateSum / successRateCount : 0;

    return stats;
  }

  /**
   * Export all skills (for backup or migration)
   */
  async exportAll(): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.listSkills();
  }

  /**
   * Import skills (for restore or migration)
   */
  async importSkills(skills: Skill[]): Promise<{ imported: number; failed: number }> {
    this.ensureInitialized();

    let imported = 0;
    let failed = 0;

    for (const skill of skills) {
      try {
        await this.storage.saveSkill(skill);
        this.emit({ type: 'skill:created', skill });
        imported++;
      } catch {
        failed++;
      }
    }

    return { imported, failed };
  }

  // ==========================================================================
  // Sync (Multi-Agent Collaboration)
  // ==========================================================================

  /**
   * Access the sync manager for multi-agent skill synchronization.
   *
   * @throws Error if sync is not configured
   */
  get sync(): SyncManager {
    if (!this.syncManager) {
      throw new Error(
        'Sync not configured. Provide sync config in SkillBankConfig: { sync: { config: createDefaultSyncConfig(...) } }'
      );
    }
    return this.syncManager;
  }

  // ==========================================================================
  // Federation (Remote Repository Connections)
  // ==========================================================================

  /**
   * Access the federation manager for remote repository operations.
   *
   * @throws Error if no basePath is configured (federation requires filesystem storage)
   */
  get federation(): FederationManager {
    if (!this.federationManager) {
      throw new Error(
        'Federation requires a basePath. Configure storage: { basePath: "..." }'
      );
    }
    return this.federationManager;
  }
}

/**
 * Statistics about the skill bank
 */
export interface SkillBankStats {
  totalSkills: number;
  byStatus: Record<Skill['status'], number>;
  byTag: Record<string, number>;
  avgSuccessRate: number;
  totalUsage: number;
  byScope?: {
    personal: number;
    team: number;
    global: number;
  };
  byVisibility?: {
    private: number;
    'team-only': number;
    public: number;
  };
}

/**
 * Create a SkillBank with common defaults
 */
export function createSkillBank(config?: SkillBankConfig): SkillBank {
  return new SkillBank(config);
}
