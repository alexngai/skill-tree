/**
 * Federation Module
 *
 * Enables connecting independent skill repositories for
 * cross-organization skill sharing and collaboration.
 *
 * Usage:
 * ```typescript
 * import { FederationManager, FederatedRemoteConfig } from './federation/index.js';
 *
 * const federation = new FederationManager({ basePath: './skills', storage });
 * await federation.initialize();
 *
 * await federation.addRemote('team', {
 *   url: 'git@github.com:org/skills.git',
 *   access: 'read-write',
 * });
 *
 * const teamSkills = await federation.browse('team');
 * await federation.import('team', 'useful-pattern');
 * ```
 */

// Types
export type {
  FederatedRemoteConfig,
  RemoteAuthConfig,
  RemoteState,
  PersistedRemotes,
  ImportMode,
  ImportOptions,
  ImportResult,
  ShareOptions,
  ShareResult,
  UpstreamUpdate,
  PullUpstreamOptions,
  PullUpstreamResult,
  UpstreamConflict,
  FederatedSearchOptions,
  FederatedSearchResult,
  FederationEvent,
  FederationEventHandler,
} from './types.js';

// Remote Store
export {
  RemoteStore,
  createRemoteStore,
  type RemoteStoreOptions,
} from './remote-store.js';

// Remote Manager
export {
  RemoteManager,
  createRemoteManager,
  type RemoteManagerOptions,
} from './remote-manager.js';

// Federation Manager
export {
  FederationManager,
  createFederationManager,
  type FederationManagerOptions,
} from './federation-manager.js';

// Skilltree Config
export {
  parseSkilltreeConfig,
  loadSkilltreeConfig,
  hasSkilltreeDir,
  getSkilltreeDir,
  getSkillsDir,
  initSkilltreeDir,
  discoverSkills,
  deriveSkillId,
  isSkillFile,
  shouldExclude,
  DEFAULT_CONFIG,
  type SkilltreeConfig,
  type DiscoveredSkill,
} from './skilltree-config.js';
