/**
 * Multi-Agent Sync Module
 *
 * Git-based skill synchronization for multi-agent collaboration.
 */

// Types
export type {
  // Configuration
  SyncConfig,
  RemoteConfig,
  AgentConfig,
  SyncBehaviorConfig,
  ConflictConfig,
  ConflictStrategy,

  // Operations
  PullOptions,
  PushOptions,
  SyncResult,
  SkillChange,
  SkillMergeResult,
  SyncError,

  // Conflicts
  SkillConflict,
  ConflictResolution,

  // Status
  SyncStatus,
  FetchResult,

  // State
  SyncState,
  SkillSyncState,

  // Internal
  RemoteSkillChange,
  MergeAttempt,

  // Hierarchical sync (custom skill trees)
  HierarchicalSyncConfig,
  HierarchicalAgentConfig,
  SyncTierConfig,
  HierarchicalConflictConfig,
  ScopeConflictStrategy,
  HierarchicalSyncResult,
  CrossTierConflict,
  SkillPromotion,
  PromoteOptions,
  DemoteOptions,
  HierarchicalSyncFilter,
} from './types.js';

// Classes
export { GitSyncAdapter, createGitSyncAdapter } from './git-sync-adapter.js';
export type { GitSyncAdapterOptions } from './git-sync-adapter.js';

export { ConflictStore, createConflictStore } from './conflict-store.js';

// Hierarchical sync (custom skill trees with team sync)
export {
  HierarchicalSyncAdapter,
  createHierarchicalSyncAdapter,
  createDefaultHierarchicalConfig,
} from './hierarchical-sync-adapter.js';
export type { HierarchicalSyncAdapterOptions } from './hierarchical-sync-adapter.js';

// Sync Manager (SkillBank integration)
export { SyncManager, createSyncManager } from './sync-manager.js';
export type { SyncManagerOptions } from './sync-manager.js';

// Helper to create a default config
export function createDefaultSyncConfig(
  remoteUrl: string,
  agentId: string,
  options?: {
    branch?: string;
    agentName?: string;
    environment?: string;
  }
): import('./types.js').SyncConfig {
  return {
    remote: {
      type: 'git',
      url: remoteUrl,
      branch: options?.branch || 'main',
      skillsPath: 'skills/',
    },
    agent: {
      id: agentId,
      name: options?.agentName,
      environment: options?.environment,
    },
    sync: {
      mode: 'manual',
      pushStrategy: 'manual',
      pullStrategy: 'auto-merge',
    },
    conflicts: {
      defaultStrategy: 'prefer-newer',
      fieldStrategies: {
        tags: 'union',
        examples: 'union',
        triggerConditions: 'union',
      },
    },
  };
}
