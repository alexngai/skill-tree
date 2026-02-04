/**
 * Multi-Agent Sync Types
 *
 * Types for git-based skill synchronization across multiple agents
 */

import type { Skill, SkillScope, SkillVisibility } from '../types.js';
import type { MergeConflict } from '../versioning/merge.js';

// =============================================================================
// Configuration Types
// =============================================================================

/**
 * Configuration for multi-agent synchronization
 */
export interface SyncConfig {
  /** Remote repository configuration */
  remote: RemoteConfig;

  /** Agent identity */
  agent: AgentConfig;

  /** Sync behavior settings */
  sync: SyncBehaviorConfig;

  /** Conflict resolution settings */
  conflicts: ConflictConfig;
}

/**
 * Remote repository configuration
 */
export interface RemoteConfig {
  /** Remote type (git for now, http later) */
  type: 'git';

  /** Remote repository URL (e.g., git@github.com:org/skills.git) */
  url: string;

  /** Branch to sync with (default: 'main') */
  branch?: string;

  /** Path within repo where skills are stored (default: 'skills/') */
  skillsPath?: string;
}

/**
 * Agent identity configuration
 */
export interface AgentConfig {
  /** Unique agent identifier (slug format, e.g., 'claude-prod-1') */
  id: string;

  /** Human-readable agent name */
  name?: string;

  /** Environment this agent runs in */
  environment?: string;
}

/**
 * Sync behavior configuration
 */
export interface SyncBehaviorConfig {
  /** When to sync: manual, on-change, or periodic */
  mode: 'manual' | 'on-change' | 'periodic';

  /** Interval in milliseconds for periodic mode */
  intervalMs?: number;

  /** How to handle push: immediate, batch, or manual */
  pushStrategy: 'immediate' | 'batch' | 'manual';

  /** How to handle pull: auto-merge, manual review, or preview first */
  pullStrategy: 'auto-merge' | 'manual' | 'preview-first';
}

/**
 * Conflict resolution configuration
 */
export interface ConflictConfig {
  /** Default strategy for resolving conflicts */
  defaultStrategy: ConflictStrategy;

  /** Field-specific strategies */
  fieldStrategies?: Partial<Record<keyof Skill, ConflictStrategy>>;
}

/**
 * Strategies for resolving conflicts
 */
export type ConflictStrategy =
  | 'prefer-local'   // Keep local version
  | 'prefer-remote'  // Accept remote version
  | 'prefer-newer'   // Compare updatedAt timestamps
  | 'union'          // For arrays: combine unique items
  | 'combine'        // For strings: concatenate
  | 'manual';        // Delegate to SkillMerger for resolution

// =============================================================================
// Sync Operation Types
// =============================================================================

/**
 * Options for pull operation
 */
export interface PullOptions {
  /** Only pull specific skills (default: all) */
  skillIds?: string[];

  /** Force overwrite local changes */
  force?: boolean;

  /** Preview only, don't apply changes */
  dryRun?: boolean;
}

/**
 * Options for push operation
 */
export interface PushOptions {
  /** Only push specific skills (default: all modified) */
  skillIds?: string[];

  /** Custom commit message */
  message?: string;

  /** Force push (dangerous, overwrites remote) */
  force?: boolean;
}

/**
 * Result of a sync operation (pull or push)
 */
export interface SyncResult {
  /** Skills that were pulled from remote */
  pulled: SkillChange[];

  /** Skills that were pushed to remote */
  pushed: SkillChange[];

  /** Conflicts that need resolution */
  conflicts: SkillConflict[];

  /** Skills that were auto-merged successfully */
  autoMerged: SkillMergeResult[];

  /** Errors encountered during sync */
  errors: SyncError[];
}

/**
 * A single skill change
 */
export interface SkillChange {
  /** Skill ID */
  skillId: string;

  /** Type of change */
  changeType: 'added' | 'modified' | 'deleted';

  /** Previous version (for modifications) */
  previousVersion?: string;

  /** New version */
  newVersion?: string;

  /** The skill after the change */
  skill?: Skill;
}

/**
 * Result of auto-merging a skill
 */
export interface SkillMergeResult {
  /** Skill ID */
  skillId: string;

  /** Merged skill */
  mergedSkill: Skill;

  /** Fields that were auto-merged */
  mergedFields: (keyof Skill)[];

  /** Strategy used for each field */
  strategies: Partial<Record<keyof Skill, ConflictStrategy>>;
}

/**
 * A sync error
 */
export interface SyncError {
  /** Skill ID (if applicable) */
  skillId?: string;

  /** Error message */
  message: string;

  /** Error type */
  type: 'network' | 'conflict' | 'permission' | 'parse' | 'unknown';

  /** Original error */
  cause?: Error;
}

// =============================================================================
// Conflict Types
// =============================================================================

/**
 * A skill conflict that needs resolution
 */
export interface SkillConflict {
  /** Skill ID */
  skillId: string;

  /** Local version of the skill */
  localVersion: Skill;

  /** Remote version of the skill */
  remoteVersion: Skill;

  /** Common ancestor version (for 3-way merge) */
  baseVersion?: Skill;

  /** Fields with conflicts */
  conflictingFields: (keyof Skill)[];

  /** Detailed field-level conflicts (from SkillMerger) */
  fieldConflicts: MergeConflict[];

  /** Suggested merged result (if auto-merge partially succeeded) */
  suggestedResolution?: Skill;

  /** Confidence in the suggested resolution (0-1) */
  confidence: number;

  /** When the conflict was detected */
  detectedAt: Date;
}

/**
 * Resolution for a conflict
 */
export interface ConflictResolution {
  /** Resolution strategy */
  strategy: 'accept-local' | 'accept-remote' | 'accept-merged' | 'custom';

  /** Custom merged skill (for 'custom' strategy) */
  customSkill?: Skill;

  /** Field-level overrides */
  fieldOverrides?: Partial<Record<keyof Skill, 'local' | 'remote'>>;
}

// =============================================================================
// Status Types
// =============================================================================

/**
 * Current sync status
 */
export interface SyncStatus {
  /** Whether sync is configured */
  configured: boolean;

  /** Whether we're connected to remote */
  connected: boolean;

  /** Last sync timestamp */
  lastSync?: Date;

  /** Local commits ahead of remote */
  localAhead: number;

  /** Remote commits ahead of local */
  remoteBehind: number;

  /** Number of pending conflicts */
  pendingConflicts: number;

  /** Skills modified locally since last sync */
  modifiedSkills: string[];

  /** Skills ready to push */
  stagedSkills: string[];

  /** Current branch */
  branch: string;

  /** Remote URL */
  remoteUrl: string;
}

/**
 * Result of fetch operation (preview of what would change)
 */
export interface FetchResult {
  /** Local commits not on remote */
  ahead: number;

  /** Remote commits not local */
  behind: number;

  /** Skills changed on remote */
  changedSkills: string[];

  /** New skills on remote */
  newSkills: string[];

  /** Skills deleted on remote */
  deletedSkills: string[];
}

// =============================================================================
// Sync State Tracking
// =============================================================================

/**
 * Persisted sync state
 */
export interface SyncState {
  /** Last synced commit hash */
  lastSyncCommit: string;

  /** Last sync timestamp */
  lastSyncTime: Date;

  /** Agent info at last sync */
  agent: AgentConfig;

  /** Per-skill sync state */
  skills: Record<string, SkillSyncState>;
}

/**
 * Per-skill sync state
 */
export interface SkillSyncState {
  /** Content hash at last sync */
  localHash: string;

  /** When this skill was last synced */
  syncedAt: Date;

  /** Version at last sync */
  syncedVersion: string;
}

// =============================================================================
// Remote Skill Change (for internal use)
// =============================================================================

/**
 * A change detected on remote
 */
export interface RemoteSkillChange {
  /** Skill ID */
  skillId: string;

  /** Type of change */
  changeType: 'added' | 'modified' | 'deleted';

  /** The remote skill (for added/modified) */
  remoteSkill?: Skill;

  /** Commit hash where change occurred */
  commitHash: string;

  /** Author of the change (agent ID from commit) */
  author: string;

  /** When the change was made */
  timestamp: Date;
}

// =============================================================================
// Merge Attempt Result (for internal use)
// =============================================================================

/**
 * Result of attempting to auto-merge two skill versions
 */
export interface MergeAttempt {
  /** Whether merge succeeded */
  success: boolean;

  /** Merged skill (if successful) */
  merged?: Skill;

  /** Field-level conflicts (if failed) */
  conflicts?: MergeConflict[];

  /** Confidence in the merge (0-1) */
  confidence: number;
}

// =============================================================================
// Hierarchical Sync Types (for custom skill trees with team sync)
// =============================================================================

/**
 * Configuration for hierarchical/multi-tier sync
 */
export interface HierarchicalSyncConfig {
  /** Agent identity */
  agent: HierarchicalAgentConfig;

  /** Repository tiers (personal, team, global) */
  tiers: SyncTierConfig[];

  /** Sync behavior settings */
  sync: SyncBehaviorConfig;

  /** Conflict resolution settings */
  conflicts: HierarchicalConflictConfig;

  /** Default scope for new skills */
  defaultScope: SkillScope;

  /** Default visibility for new skills */
  defaultVisibility: SkillVisibility;
}

/**
 * Extended agent configuration for hierarchical sync
 */
export interface HierarchicalAgentConfig extends AgentConfig {
  /** Team this agent belongs to */
  team?: string;

  /** Personal repository URL (optional, for separate personal repo) */
  personalRepoUrl?: string;

  /** Namespace prefix for uniqueness (e.g., agent ID) */
  namespacePrefix?: string;
}

/**
 * Configuration for a single sync tier
 */
export interface SyncTierConfig {
  /** Tier name (e.g., 'personal', 'team', 'global') */
  name: string;

  /** Scope this tier handles */
  scope: SkillScope;

  /** Whether this tier is enabled */
  enabled: boolean;

  /** Remote repository configuration */
  remote?: RemoteConfig;

  /** Local storage path for this tier (if using local-only) */
  localPath?: string;

  /** Path within the repo where skills for this tier are stored */
  skillsPath?: string;

  /** Whether this tier is read-only for this agent */
  readOnly?: boolean;

  /** Pull strategy specific to this tier */
  pullStrategy?: 'auto-merge' | 'manual' | 'preview-first';

  /** Push strategy specific to this tier */
  pushStrategy?: 'immediate' | 'batch' | 'manual' | 'disabled';
}

/**
 * Hierarchical conflict resolution configuration
 */
export interface HierarchicalConflictConfig extends ConflictConfig {
  /** How to handle conflicts between scopes */
  scopeStrategies?: {
    /** When personal skill conflicts with team skill */
    'personal-vs-team': ScopeConflictStrategy;
    /** When personal skill conflicts with global skill */
    'personal-vs-global': ScopeConflictStrategy;
    /** When team skill conflicts with global skill */
    'team-vs-global': ScopeConflictStrategy;
  };

  /** Whether to auto-namespace skills on ID collision */
  autoNamespaceOnCollision?: boolean;
}

/**
 * Strategies for resolving scope-level conflicts
 */
export type ScopeConflictStrategy =
  | 'higher-scope-wins' // Team/Global takes precedence over personal
  | 'lower-scope-wins' // Personal/Team takes precedence
  | 'keep-both' // Keep both with namespace prefix
  | 'merge' // Attempt to merge, prompt if manual needed
  | 'manual'; // Always prompt for manual resolution

/**
 * Result of a hierarchical sync operation
 */
export interface HierarchicalSyncResult {
  /** Results per tier */
  tierResults: Map<string, SyncResult>;

  /** Overall success status */
  success: boolean;

  /** Skills that were promoted between tiers */
  promoted: SkillPromotion[];

  /** Cross-tier conflicts detected */
  crossTierConflicts: CrossTierConflict[];

  /** Summary of all changes */
  summary: {
    totalPulled: number;
    totalPushed: number;
    totalConflicts: number;
    totalAutoMerged: number;
  };
}

/**
 * Record of a skill promotion between tiers
 */
export interface SkillPromotion {
  /** Skill ID */
  skillId: string;

  /** Source tier (e.g., 'personal') */
  fromTier: string;

  /** Target tier (e.g., 'team') */
  toTier: string;

  /** New skill ID after promotion (may be prefixed) */
  newSkillId?: string;

  /** When promotion occurred */
  promotedAt: Date;

  /** Who initiated the promotion */
  promotedBy: string;
}

/**
 * A conflict between skills in different tiers
 */
export interface CrossTierConflict {
  /** Skill ID in lower tier */
  lowerTierSkillId: string;

  /** Skill ID in higher tier (may differ) */
  higherTierSkillId: string;

  /** Lower tier name */
  lowerTier: string;

  /** Higher tier name */
  higherTier: string;

  /** The skills involved */
  lowerTierSkill: Skill;
  higherTierSkill: Skill;

  /** Similarity score (0-1) indicating how similar the skills are */
  similarity: number;

  /** Suggested resolution */
  suggestion: 'promote' | 'keep-separate' | 'merge' | 'delete-lower';

  /** When detected */
  detectedAt: Date;
}

/**
 * Options for promoting a skill to a higher tier
 */
export interface PromoteOptions {
  /** Target tier name */
  targetTier: string;

  /** New visibility for the promoted skill */
  newVisibility?: SkillVisibility;

  /** Custom skill ID for the promoted skill (otherwise auto-generated) */
  newSkillId?: string;

  /** Whether to keep the original in the source tier */
  keepOriginal?: boolean;

  /** Commit message for the promotion */
  commitMessage?: string;
}

/**
 * Options for demoting a skill to a lower tier (creating a personal copy)
 */
export interface DemoteOptions {
  /** Target tier name (e.g., 'personal') */
  targetTier: string;

  /** Custom skill ID for the demoted copy */
  newSkillId?: string;

  /** Whether to mark as a fork of the original */
  markAsFork?: boolean;
}

/**
 * Sync filter to limit which skills are synced
 */
export interface HierarchicalSyncFilter {
  /** Only sync skills in these scopes */
  scopes?: SkillScope[];

  /** Only sync skills with these tags */
  tags?: string[];

  /** Only sync skills matching this pattern (glob) */
  idPattern?: string;

  /** Exclude skills matching this pattern */
  excludePattern?: string;

  /** Only sync skills modified after this date */
  modifiedAfter?: Date;
}
