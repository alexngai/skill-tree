/**
 * Federation Manager
 *
 * Main orchestrator for federated skill operations:
 * - Remote management (add, remove, refresh)
 * - Browse remote skills
 * - Import skills (link/fork modes)
 * - Share skills to remotes
 * - Upstream sync for linked skills
 */

import type { Skill, SkillFilter, StorageAdapter, SkillUpstream } from '../types.js';
import type {
  FederatedRemoteConfig,
  RemoteState,
  ImportOptions,
  ImportResult,
  ShareOptions,
  ShareResult,
  UpstreamUpdate,
  PullUpstreamOptions,
  PullUpstreamResult,
  FederationEvent,
  FederationEventHandler,
  ImportMode,
} from './types.js';
import { RemoteStore } from './remote-store.js';
import { RemoteManager } from './remote-manager.js';
import { compareVersions } from '../versioning/semver.js';

/**
 * Options for creating a FederationManager
 */
export interface FederationManagerOptions {
  /** Base path for skill storage */
  basePath: string;

  /** Storage adapter for local skills */
  storage: StorageAdapter;
}

/**
 * FederationManager orchestrates all federation operations.
 *
 * Usage:
 * ```typescript
 * const federation = new FederationManager({ basePath: './skills', storage });
 * await federation.initialize();
 *
 * // Add a remote
 * await federation.addRemote('team', {
 *   url: 'git@github.com:org/skills.git',
 *   access: 'read-write',
 * });
 *
 * // Browse and import
 * const skills = await federation.browse('team');
 * await federation.import('team', 'useful-pattern');
 *
 * // Check for updates
 * const updates = await federation.checkUpstream();
 * ```
 */
export class FederationManager {
  private basePath: string;
  private storage: StorageAdapter;
  private remoteStore: RemoteStore;
  private remoteManager: RemoteManager;
  private eventHandlers: FederationEventHandler[] = [];
  private initialized = false;

  constructor(options: FederationManagerOptions) {
    this.basePath = options.basePath;
    this.storage = options.storage;

    this.remoteStore = new RemoteStore({ basePath: options.basePath });
    this.remoteManager = new RemoteManager({
      basePath: options.basePath,
      remoteStore: this.remoteStore,
    });
  }

  /**
   * Initialize the federation manager
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    await this.remoteStore.initialize();
    await this.remoteManager.initialize();

    this.initialized = true;
  }

  /**
   * Ensure manager is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('FederationManager not initialized. Call initialize() first.');
    }
  }

  // ===========================================================================
  // Remote Management
  // ===========================================================================

  /**
   * Add a remote repository
   */
  async addRemote(name: string, config: FederatedRemoteConfig): Promise<void> {
    this.ensureInitialized();

    await this.remoteStore.addRemote(name, config);
    this.emit({ type: 'remote:added', name, config });
  }

  /**
   * Remove a remote repository
   */
  async removeRemote(name: string): Promise<boolean> {
    this.ensureInitialized();

    // Delete the cache first
    await this.remoteManager.deleteCache(name);

    // Remove from store
    const removed = await this.remoteStore.removeRemote(name);
    if (removed) {
      this.emit({ type: 'remote:removed', name });
    }

    return removed;
  }

  /**
   * List configured remotes
   */
  listRemotes(): string[] {
    this.ensureInitialized();
    return this.remoteStore.listRemotes();
  }

  /**
   * Check if a remote exists
   */
  hasRemote(name: string): boolean {
    this.ensureInitialized();
    return this.remoteStore.hasRemote(name);
  }

  /**
   * Get the state of a remote
   */
  async getRemoteState(name: string): Promise<RemoteState> {
    this.ensureInitialized();
    return this.remoteManager.getRemoteState(name);
  }

  /**
   * Refresh a remote (fetch latest)
   */
  async refreshRemote(name: string): Promise<RemoteState> {
    this.ensureInitialized();

    const state = await this.remoteManager.refreshRemote(name);
    this.emit({ type: 'remote:refreshed', name, skillCount: state.skillCount || 0 });

    return state;
  }

  // ===========================================================================
  // Browse Operations
  // ===========================================================================

  /**
   * Browse skills in a remote repository
   */
  async browse(remote: string, filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    if (!this.remoteStore.hasRemote(remote)) {
      throw new Error(`Remote not found: ${remote}`);
    }

    return this.remoteManager.listSkills(remote, filter);
  }

  /**
   * Get a specific skill from a remote
   */
  async browseSkill(remote: string, skillId: string): Promise<Skill | null> {
    this.ensureInitialized();

    if (!this.remoteStore.hasRemote(remote)) {
      throw new Error(`Remote not found: ${remote}`);
    }

    return this.remoteManager.getSkill(remote, skillId);
  }

  // ===========================================================================
  // Import Operations
  // ===========================================================================

  /**
   * Import a skill from a remote repository
   */
  async import(
    remote: string,
    skillId: string,
    options: ImportOptions = {}
  ): Promise<ImportResult> {
    this.ensureInitialized();

    const mode = options.mode || 'link';

    // Get the skill from remote
    const remoteSkill = await this.remoteManager.getSkill(remote, skillId);
    if (!remoteSkill) {
      return {
        success: false,
        localId: '',
        mode,
        error: `Skill not found in remote: ${skillId}`,
      };
    }

    // Determine local ID
    const localId = options.as || this.getDefaultLocalId(remote, skillId, mode);

    // Check for collision
    const existing = await this.storage.getSkill(localId);
    if (existing && !options.overwrite) {
      return {
        success: false,
        localId,
        mode,
        error: `Skill already exists locally: ${localId}. Use 'as' option or 'overwrite: true'.`,
      };
    }

    // Create local skill
    const localSkill: Skill = {
      ...remoteSkill,
      id: localId,
      source: {
        type: 'imported',
        location: `${remote}/${skillId}`,
        importedAt: new Date(),
      },
    };

    // Set upstream tracking for link mode
    if (mode === 'link') {
      localSkill.upstream = {
        remote,
        skillId,
        version: remoteSkill.version,
        syncedAt: new Date(),
      };
    } else {
      // Fork mode - record in derivedFrom
      localSkill.derivedFrom = [
        ...(localSkill.derivedFrom || []),
        `${remote}/${skillId}@${remoteSkill.version}`,
      ];
      // Clear any upstream from original
      delete localSkill.upstream;
    }

    // Save locally
    await this.storage.saveSkill(localSkill);

    this.emit({ type: 'skill:imported', localId, remote, mode });

    return {
      success: true,
      skill: localSkill,
      localId,
      mode,
    };
  }

  /**
   * Get the default local ID for an imported skill
   */
  private getDefaultLocalId(
    remote: string,
    skillId: string,
    mode: ImportMode
  ): string {
    if (mode === 'link') {
      return `@${remote}/${skillId}`;
    }
    return skillId;
  }

  // ===========================================================================
  // Share Operations
  // ===========================================================================

  /**
   * Share a local skill to a remote repository
   */
  async share(
    localId: string,
    remote: string,
    options: ShareOptions = {}
  ): Promise<ShareResult> {
    this.ensureInitialized();

    // Check remote exists and is writable
    const config = this.remoteStore.getRemote(remote);
    if (!config) {
      return {
        success: false,
        remoteId: '',
        error: `Remote not found: ${remote}`,
      };
    }

    if (config.access !== 'read-write') {
      return {
        success: false,
        remoteId: '',
        error: `Remote ${remote} is read-only`,
      };
    }

    // Get local skill
    const skill = await this.storage.getSkill(localId);
    if (!skill) {
      return {
        success: false,
        remoteId: '',
        error: `Local skill not found: ${localId}`,
      };
    }

    // Determine remote ID
    const remoteId = options.as || this.stripPrefix(localId);

    // Check for collision in remote
    if (!options.overwrite) {
      const existingRemote = await this.remoteManager.getSkill(remote, remoteId);
      if (existingRemote) {
        return {
          success: false,
          remoteId,
          error: `Skill already exists in remote: ${remoteId}. Use 'as' option or 'overwrite: true'.`,
        };
      }
    }

    // Create skill for remote (remove local-specific fields)
    const remoteSkill: Skill = {
      ...skill,
      id: remoteId,
      upstream: undefined, // Don't copy upstream tracking
    };

    // Write to remote
    await this.remoteManager.writeSkill(remote, remoteSkill);

    // Commit and push
    const message = options.message || `Add skill: ${remoteSkill.name}`;
    const { commitHash } = await this.remoteManager.commitAndPush(remote, message);

    this.emit({ type: 'skill:shared', localId, remote, remoteId });

    return {
      success: true,
      remoteId,
      commitHash,
    };
  }

  /**
   * Strip @remote/ prefix from skill ID
   */
  private stripPrefix(id: string): string {
    const match = id.match(/^@[^/]+\/(.+)$/);
    return match ? match[1] : id;
  }

  // ===========================================================================
  // Upstream Sync Operations
  // ===========================================================================

  /**
   * Check for upstream updates to linked skills
   */
  async checkUpstream(): Promise<UpstreamUpdate[]> {
    this.ensureInitialized();

    const updates: UpstreamUpdate[] = [];

    // Get all local skills
    const localSkills = await this.storage.listSkills();

    // Filter to linked skills
    const linkedSkills = localSkills.filter(s => s.upstream);

    for (const skill of linkedSkills) {
      const upstream = skill.upstream!;

      // Get the remote skill
      try {
        const remoteSkill = await this.remoteManager.getSkill(
          upstream.remote,
          upstream.skillId
        );

        if (!remoteSkill) {
          // Skill was deleted upstream
          updates.push({
            localId: skill.id,
            remote: upstream.remote,
            remoteId: upstream.skillId,
            localVersion: skill.version,
            remoteVersion: 'deleted',
            behind: -1,
            hasLocalChanges: skill.updatedAt > upstream.syncedAt,
          });
          continue;
        }

        // Compare versions
        const comparison = compareVersions(skill.version, remoteSkill.version);
        if (comparison < 0) {
          // Local is behind
          updates.push({
            localId: skill.id,
            remote: upstream.remote,
            remoteId: upstream.skillId,
            localVersion: skill.version,
            remoteVersion: remoteSkill.version,
            behind: this.calculateVersionsBehind(skill.version, remoteSkill.version),
            hasLocalChanges: skill.updatedAt > upstream.syncedAt,
          });
        }
      } catch {
        // Remote not available - skip
        continue;
      }
    }

    return updates;
  }

  /**
   * Calculate how many versions behind
   */
  private calculateVersionsBehind(local: string, remote: string): number {
    const [localMajor, localMinor, localPatch] = local.split('.').map(Number);
    const [remoteMajor, remoteMinor, remotePatch] = remote.split('.').map(Number);

    if (remoteMajor > localMajor) {
      return remoteMajor - localMajor;
    }
    if (remoteMinor > localMinor) {
      return remoteMinor - localMinor;
    }
    return remotePatch - localPatch;
  }

  /**
   * Pull upstream changes for a linked skill
   */
  async pullUpstream(
    localId: string,
    options: PullUpstreamOptions = {}
  ): Promise<PullUpstreamResult> {
    this.ensureInitialized();

    const strategy = options.strategy || 'merge';

    // Get local skill
    const localSkill = await this.storage.getSkill(localId);
    if (!localSkill) {
      throw new Error(`Local skill not found: ${localId}`);
    }

    if (!localSkill.upstream) {
      throw new Error(`Skill ${localId} is not linked to an upstream`);
    }

    const upstream = localSkill.upstream;
    const previousVersion = localSkill.version;

    // Get remote skill
    const remoteSkill = await this.remoteManager.getSkill(
      upstream.remote,
      upstream.skillId
    );

    if (!remoteSkill) {
      throw new Error(
        `Upstream skill not found: ${upstream.remote}/${upstream.skillId}`
      );
    }

    // Handle based on strategy
    let updatedSkill: Skill;
    let hadConflicts = false;

    if (strategy === 'overwrite') {
      // Replace with remote version
      updatedSkill = {
        ...remoteSkill,
        id: localId,
        upstream: {
          remote: upstream.remote,
          skillId: upstream.skillId,
          version: remoteSkill.version,
          syncedAt: new Date(),
        },
      };
    } else {
      // Merge strategy - try to preserve local changes
      const hasLocalChanges = localSkill.updatedAt > upstream.syncedAt;

      if (!hasLocalChanges) {
        // No local changes, just update
        updatedSkill = {
          ...remoteSkill,
          id: localId,
          upstream: {
            remote: upstream.remote,
            skillId: upstream.skillId,
            version: remoteSkill.version,
            syncedAt: new Date(),
          },
        };
      } else {
        // Merge changes (simple field-level merge)
        updatedSkill = this.mergeSkills(localSkill, remoteSkill);
        hadConflicts = false; // TODO: detect actual conflicts
      }
    }

    // Save updated skill
    await this.storage.saveSkill(updatedSkill);

    this.emit({
      type: 'upstream:updated',
      localId,
      previousVersion,
      newVersion: updatedSkill.version,
    });

    return {
      success: true,
      skill: updatedSkill,
      previousVersion,
      newVersion: updatedSkill.version,
      hadConflicts,
    };
  }

  /**
   * Merge local and remote skills
   */
  private mergeSkills(local: Skill, remote: Skill): Skill {
    // Simple merge: take remote content, keep local metadata
    return {
      ...remote,
      id: local.id,
      // Preserve local instructions if they were modified
      instructions: local.instructions !== remote.instructions
        ? `${local.instructions}\n\n---\n\n${remote.instructions}`
        : remote.instructions,
      // Update upstream tracking
      upstream: {
        remote: local.upstream!.remote,
        skillId: local.upstream!.skillId,
        version: remote.version,
        syncedAt: new Date(),
      },
    };
  }

  /**
   * Unlink a skill from its upstream (convert link to fork)
   */
  async unlink(localId: string): Promise<void> {
    this.ensureInitialized();

    const skill = await this.storage.getSkill(localId);
    if (!skill) {
      throw new Error(`Skill not found: ${localId}`);
    }

    if (!skill.upstream) {
      throw new Error(`Skill ${localId} is not linked to an upstream`);
    }

    // Record original source in derivedFrom
    const upstream = skill.upstream;
    skill.derivedFrom = [
      ...(skill.derivedFrom || []),
      `${upstream.remote}/${upstream.skillId}@${upstream.version}`,
    ];

    // Remove upstream tracking
    delete skill.upstream;

    // Save updated skill
    await this.storage.saveSkill(skill);

    this.emit({ type: 'upstream:unlinked', localId });
  }

  // ===========================================================================
  // Events
  // ===========================================================================

  /**
   * Subscribe to federation events
   */
  on(handler: FederationEventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => this.off(handler);
  }

  /**
   * Unsubscribe from events
   */
  off(handler: FederationEventHandler): void {
    const index = this.eventHandlers.indexOf(handler);
    if (index >= 0) {
      this.eventHandlers.splice(index, 1);
    }
  }

  /**
   * Emit an event
   */
  private emit(event: FederationEvent): void {
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch (error) {
        console.error('Federation event handler error:', error);
      }
    }
  }
}

/**
 * Create a FederationManager instance
 */
export function createFederationManager(
  options: FederationManagerOptions
): FederationManager {
  return new FederationManager(options);
}
