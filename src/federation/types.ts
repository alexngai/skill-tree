/**
 * Federation Types
 *
 * Types for managing federated skill repositories.
 * Federation enables connecting independent skill repositories for
 * cross-organization skill sharing and collaboration.
 */

import type { Skill, SkillFilter } from '../types.js';

// =============================================================================
// Remote Configuration
// =============================================================================

/**
 * Configuration for a federated remote repository
 */
export interface FederatedRemoteConfig {
  /** Git URL or local path to the remote repository */
  url: string;

  /** Access level for this remote */
  access: 'read-only' | 'read-write';

  /** Local cache location (default: .remotes/{name}) */
  localCache?: string;

  /** Branch to sync with (default: 'main') */
  branch?: string;

  /** Path within repo where skills are stored (default: 'skills/') */
  skillsPath?: string;

  /** Authentication method */
  auth?: RemoteAuthConfig;
}

/**
 * Authentication configuration for private remotes
 */
export interface RemoteAuthConfig {
  /** Auth type */
  type: 'ssh' | 'https-token' | 'https-basic';

  /** For https-token: the token */
  token?: string;

  /** For https-basic: username */
  username?: string;

  /** For https-basic: password */
  password?: string;
}

/**
 * Runtime state of a remote
 */
export interface RemoteState {
  /** Remote name */
  name: string;

  /** Remote configuration */
  config: FederatedRemoteConfig;

  /** When the remote was last fetched */
  lastFetched?: Date;

  /** Current connection status */
  status: 'connected' | 'disconnected' | 'error' | 'unknown';

  /** Error message if status is 'error' */
  error?: string;

  /** Number of skills available in this remote */
  skillCount?: number;
}

/**
 * Persisted remote configuration (stored in .skillbank/remotes.json)
 */
export interface PersistedRemotes {
  /** Version of the remotes file format */
  version: 1;

  /** Configured remotes */
  remotes: Record<string, FederatedRemoteConfig>;

  /** When the file was last updated */
  updatedAt: string;
}

// =============================================================================
// Import/Export Options
// =============================================================================

/**
 * Mode for importing a skill from a remote
 */
export type ImportMode = 'link' | 'fork';

/**
 * Options for importing a skill from a remote
 */
export interface ImportOptions {
  /**
   * Import mode:
   * - 'link': Track upstream for updates (default)
   * - 'fork': Independent copy, no upstream tracking
   */
  mode?: ImportMode;

  /**
   * Local ID for the imported skill.
   * Default: '@{remote}/{skillId}' for link, '{skillId}' for fork
   */
  as?: string;

  /**
   * If true, overwrite existing skill with same ID.
   * Default: false (throws error on collision)
   */
  overwrite?: boolean;
}

/**
 * Result of an import operation
 */
export interface ImportResult {
  /** Whether the import succeeded */
  success: boolean;

  /** The imported skill (if successful) */
  skill?: Skill;

  /** Local ID of the imported skill */
  localId: string;

  /** Import mode used */
  mode: ImportMode;

  /** Error message (if failed) */
  error?: string;
}

/**
 * Options for sharing a skill to a remote
 */
export interface ShareOptions {
  /**
   * ID to use in the remote repository.
   * Default: strip '@' prefix from localId
   */
  as?: string;

  /** Commit message for the share */
  message?: string;

  /** If true, overwrite existing skill in remote */
  overwrite?: boolean;
}

/**
 * Result of a share operation
 */
export interface ShareResult {
  /** Whether the share succeeded */
  success: boolean;

  /** ID of the skill in the remote */
  remoteId: string;

  /** Git commit hash (if applicable) */
  commitHash?: string;

  /** Error message (if failed) */
  error?: string;
}

// =============================================================================
// Upstream Sync
// =============================================================================

/**
 * Information about an available upstream update
 */
export interface UpstreamUpdate {
  /** Local skill ID */
  localId: string;

  /** Remote name */
  remote: string;

  /** Skill ID in the remote */
  remoteId: string;

  /** Current local version */
  localVersion: string;

  /** Available remote version */
  remoteVersion: string;

  /** Number of version bumps behind */
  behind: number;

  /** Whether local changes exist that may conflict */
  hasLocalChanges: boolean;
}

/**
 * Options for pulling upstream changes
 */
export interface PullUpstreamOptions {
  /**
   * Strategy for handling conflicts:
   * - 'merge': Try to merge changes (default)
   * - 'overwrite': Replace local with remote
   */
  strategy?: 'merge' | 'overwrite';
}

/**
 * Result of pulling upstream changes
 */
export interface PullUpstreamResult {
  /** Whether the pull succeeded */
  success: boolean;

  /** The updated skill */
  skill: Skill;

  /** Previous version before pull */
  previousVersion: string;

  /** New version after pull */
  newVersion: string;

  /** Whether conflicts were encountered */
  hadConflicts: boolean;

  /** Unresolved conflicts (if any) */
  conflicts?: UpstreamConflict[];
}

/**
 * A conflict between local and upstream versions
 */
export interface UpstreamConflict {
  /** Field that has a conflict */
  field: keyof Skill;

  /** Local value */
  local: unknown;

  /** Remote value */
  remote: unknown;

  /** Base value (if available) */
  base?: unknown;
}

// =============================================================================
// Search & Browse
// =============================================================================

/**
 * Options for searching across local and remotes
 */
export interface FederatedSearchOptions {
  /** Include remote repositories in search */
  includeRemotes?: boolean;

  /** Specific remotes to search (default: all) */
  remotes?: string[];

  /** Standard skill filter */
  filter?: SkillFilter;

  /** Maximum results per source */
  maxResultsPerSource?: number;
}

/**
 * Result of a federated search
 */
export interface FederatedSearchResult {
  /** The matching skill */
  skill: Skill;

  /** Source: 'local' or remote name */
  source: string;

  /** Search relevance score */
  score: number;

  /** Whether this skill is already imported locally */
  isImported?: boolean;

  /** Local ID if imported */
  localId?: string;
}

// =============================================================================
// Events
// =============================================================================

/**
 * Events emitted by federation operations
 */
export type FederationEvent =
  | { type: 'remote:added'; name: string; config: FederatedRemoteConfig }
  | { type: 'remote:removed'; name: string }
  | { type: 'remote:refreshed'; name: string; skillCount: number }
  | { type: 'skill:imported'; localId: string; remote: string; mode: ImportMode }
  | { type: 'skill:shared'; localId: string; remote: string; remoteId: string }
  | { type: 'upstream:updated'; localId: string; previousVersion: string; newVersion: string }
  | { type: 'upstream:unlinked'; localId: string };

export type FederationEventHandler = (event: FederationEvent) => void | Promise<void>;
