/**
 * skill-tree - A library for managing agent skill versions and evolution
 *
 * This library provides:
 * - Versioned skill storage (OpenSkills-compatible)
 * - Lineage tracking and skill evolution
 * - Serving layer with dynamic loadouts
 * - Multi-agent sync and federation
 *
 * @packageDocumentation
 */

// Injected at build time from package.json's `version` (see tsup.config.ts's
// `define`), so `npm version` bumps stay in sync automatically. Falls back to a
// dev sentinel when running straight from source (tests / tsx), where the
// build-time define isn't applied.
declare const __SKILLTREE_VERSION__: string | undefined;
export const VERSION: string =
  typeof __SKILLTREE_VERSION__ === "string" ? __SKILLTREE_VERSION__ : "0.0.0-dev";

// Main orchestrator
export {
  SkillBank,
  createSkillBank,
  type SkillBankConfig,
  type SkillBankStats,
} from "./skill-bank.js";

// Types
export type {
  // Core skill types
  Skill,
  SkillStatus,
  SkillSource,

  // Version types
  SkillVersion,
  SkillLineage,
  SkillFork,

  // Storage types
  StorageAdapter,
  SkillFilter,
  StorageConfig,

  // Event types
  SkillTreeEvent,
  SkillTreeEventHandler,

  // Serving metadata (defined in types.ts for Skill interface)
  SkillServingMetadata,
  ExpandTriggerConfig,

  // Namespace types (for multi-tier skill trees)
  SkillScope,
  SkillVisibility,
  SkillNamespace,
  SkillAccessControl,

  // Federation types
  SkillUpstream,

  // Materialization types
  MaterializationConfig,
} from "./types.js";

// Storage
export {
  MemoryStorageAdapter,
  CachedStorageAdapter,
  FilesystemStorageAdapter,
  migrateStorage,
  type CachedStorageConfig,
  type FilesystemStorageConfig,
  type MigrationOptions,
  type MigrationResult,
  type MigrationProgressItem,
} from "./storage/index.js";

// Federation
export {
  FederationManager,
  createFederationManager,
  type FederationManagerOptions,
  RemoteStore,
  RemoteManager,
  discoverSkills,
  hasSkilltreeDir,
  type FederatedRemoteConfig,
  type RemoteState,
  type ImportMode,
  type ImportOptions,
  type ImportResult,
  type ShareOptions,
  type ShareResult,
  type UpstreamUpdate,
  type PullUpstreamOptions,
  type PullUpstreamResult,
  type FederationEvent,
  type FederationEventHandler,
  type DiscoveredSkill,
} from "./federation/index.js";

// Versioning
export {
  // Semver utilities
  parseVersion,
  formatVersion,
  isValidVersion,
  compareVersions,
  bumpVersion,
  satisfiesRange,
  getLatestVersion,
  sortVersions,
  inferBumpType,
  type ParsedVersion,
  type BumpType,
  type VersionChanges,

  // Lineage tracking
  LineageTracker,
  type NewVersionOptions,
  type ForkOptions,
  type RollbackOptions,
  type LineageTree,
  type VersionDiff,
  type SkillDiffChanges,

  // Skill merging
  SkillMerger,
  createSkillMerger,
  type MergeStrategy,
  type MergeConfig,
  type MergeConflict,
  type ConflictResolution,
  type MergePreview,
  type MergeResult,
  type MergeSuggestion,
} from "./versioning/index.js";

// AGENTS.md Integration
export {
  AgentsGenerator,
  createAgentsGenerator,
  AgentsParser,
  createAgentsParser,
  AgentsSync,
  createAgentsSync,
  generateAgentsMd,
  writeAgentsMd,
  importFromAgentsMd,
  type SkillFormat,
  type AgentsGeneratorConfig,
  type SkillSelector,
  type ParsedAgentSkill,
  type ParsedAgentsFile,
  type SyncResult,
  type SyncOptions,
  DEFAULT_AGENTS_CONFIG,
} from "./agents/index.js";

// Hooks
export {
  // Types
  type HookEvent,
  type HookPriority,
  type BaseHookContext,
  type StorageHookContext,
  type SkillCrudHookContext,
  type HookContext,
  type HookResult,
  type HookHandler,
  type RegisteredHook,

  // Registry
  HookRegistry,
  hookRegistry,
  type RegisterHookOptions,
  type HookExecutionResult,

  // Built-in hooks
  createLoggingHook,
  createBackupHook,
  createSaveValidationHook,
  combineHandlers,
  conditionalHook,
} from "./hooks/index.js";

// Serving
export {
  LoadoutCompiler,
  ViewRenderer,
  ProjectDetector,
  SkillGraphServer,
  CatalogRenderer,
  builtInProfiles,
  getBuiltInProfile,
  listBuiltInProfiles,
  codeReviewProfile,
  implementationProfile,
  debuggingProfile,
  securityProfile,
  testingProfile,
  refactoringProfile,
  documentationProfile,
  devopsProfile,
  type SkillState,
  type ExpandTrigger,
  type LoadoutCriteria,
  type LoadoutSource,
  type LoadoutState,
  type SkillSummary,
  type LoadoutView,
  type ProjectContext,
  type LoadoutCompilerConfig,
  type CatalogRendererConfig,
  type EvictionStrategy,
  type GraphServerConfig,
  type ServingEvent,
  type ServingEventHandler,
  type ViewRendererConfig,
  TelemetryCollector,
  computeDecisionMetrics,
  type DisclosureEvent,
  type DisclosureTrace,
  type DecisionMetrics,
  // Hybrid retrieval (Tier 1)
  scoreSkillsHybrid,
  bm25Scores,
  cosineSimilarity,
  reciprocalRankFusion,
  DEFAULT_FIELD_WEIGHTS,
  BedrockEmbeddingProvider,
  type BedrockEmbeddingConfig,
  SageMakerEmbeddingProvider,
  type SageMakerEmbeddingConfig,
  CachingEmbeddingProvider,
  type CachingEmbeddingConfig,
  LogisticUtilityScorer,
  type LogisticUtilityConfig,
  FeedbackRecorder,
  type OutcomeCandidate,
  type TaskOutcome,
  type UtilityFeatures,
  type UtilityExample,
  type UtilityScorer,
  type UtilityTrainReport,
  BedrockRerankProvider,
  type BedrockRerankConfig,
  type RerankProvider,
  type RerankCandidate,
  type RerankResult,
  termSimilarity,
  scoreSkillRelevance,
  tokenize,
  tokenizeList,
  type ScoredSkill,
  type ConfidenceThresholds,
  type EmbeddingProvider,
  type FieldWeights,
  type FusionStrategy,
  type HybridRetrievalOptions,
} from "./serving/index.js";

// Materialization
export {
  Materializer,
} from "./materialization/index.js";

// MCP Integration
export {
  // Adapter
  GitSyncAdapter,
  createGitSyncAdapter,
  type GitSyncAdapterOptions,

  // Sync Manager
  SyncManager,
  createSyncManager,
  type SyncManagerOptions,

  // Conflict Store
  ConflictStore,
  createConflictStore,

  // Config Helper
  createDefaultSyncConfig,

  // Types
  type SyncConfig,
  type RemoteConfig,
  type AgentConfig,
  type SyncBehaviorConfig,
  type ConflictConfig,
  type ConflictStrategy,
  type PullOptions,
  type PushOptions,
  type SyncResult as GitSyncResult,
  type SkillChange,
  type SkillMergeResult,
  type SyncError,
  type SkillConflict,
  type ConflictResolution as SyncConflictResolution,
  type SyncStatus,
  type FetchResult,
  type SyncState,
  type SkillSyncState,
} from "./sync/index.js";

// Indexer Service
export {
  IndexerService,
  type IndexerServiceConfig,
  type SkillSource as IndexerSkillSource,
  type ScrapeResult,
  type IndexResult,
  type RelationshipResult,
  type TaxonomyNode,
  type IndexerStats,
} from "./services/indexer.js";

// SkillNet Importer
export {
  SkillNetClient,
  createSkillNetClient,
  parseGitHubUrl,
  DEFAULT_SKILLNET_API,
  type SkillNetClientConfig,
  type SkillNetSearchOptions,
  type SkillNetSearchResult,
  type SkillNetConversionResult,
  type SkillNetImportResult,
  type FetchLike,
} from "./services/skillnet.js";

// SKILL.md parsing & conversion
export {
  parseSkillMd,
  splitFrontmatter,
  type ParsedSkillMd,
} from "./import/skillmd.js";

export {
  skillFromSkillMd,
  slugify,
  type SkillFromMdOptions,
  type SkillFromMdResult,
} from "./import/skill-from-md.js";

// Local filesystem skill import
export {
  importSkillMdFile,
  importLocalSkillDir,
  findSkillMdFiles,
  type LocalImportResult,
  type FoundSkillMd,
} from "./import/local.js";
