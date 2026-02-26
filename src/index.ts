/**
 * skill-tree - A library for managing agent skill versions and evolution
 *
 * This library provides:
 * - Session adapters for parsing different agent trajectory formats
 * - Skill extraction (manual and automatic with quality gates)
 * - Versioned skill storage (OpenSkills-compatible)
 * - Lineage tracking and skill evolution
 *
 * @packageDocumentation
 */

export const VERSION = "0.1.0";

// Main orchestrator
export {
  SkillBank,
  createSkillBank,
  type SkillBankConfig,
  type SkillBankStats,
  type SkillQuery,
} from "./skill-bank.js";

// Types
export type {
  // Core skill types
  Skill,
  SkillStatus,
  TriggerCondition,
  SkillExample,
  SkillMetrics,
  SkillSource,

  // Version types
  SkillVersion,
  SkillLineage,
  SkillFork,

  // Trajectory types
  Trajectory,
  Turn,
  ToolCall,
  ToolResult,
  TrajectoryMetadata,
  TrajectoryOutcome,

  // Extraction types
  ExtractionConfig,
  ExtractionResult,
  QualityGate,
  QualityGateResult,
  ManualExtractionRequest,

  // Storage types
  StorageAdapter,
  SkillFilter,
  StorageConfig,

  // Adapter types
  SessionAdapter,

  // LLM types
  LLMProvider,
  LLMOptions,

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
} from "./types.js";

// Adapters
export {
  BaseSessionAdapter,
  AdapterRegistry,
  adapterRegistry,
  ClaudeCodeAdapter,
  claudeCodeAdapter,
  OpenAIAdapter,
  openAIAdapter,
  AnthropicAdapter,
  anthropicAdapter,
  GenericAdapter,
  genericAdapter,
  createGenericAdapter,
  type GenericAdapterConfig,
} from "./adapters/index.js";

// Extraction
export {
  BaseExtractor,
  ManualExtractor,
  AutomaticExtractor,
  QualityGateEvaluator,
  DEFAULT_QUALITY_GATES,
  type ExtractOptions,
} from "./extraction/index.js";

// Storage
export {
  BaseStorageAdapter,
  MemoryStorageAdapter,
  FilesystemStorageAdapter,
  SQLiteStorageAdapter,
  migrateStorage,
  type FilesystemStorageConfig,
  type SQLiteStorageConfig,
  type MigrationOptions,
  type MigrationResult,
  type MigrationProgressItem,
} from "./storage/index.js";

// Federation / Discovery
export {
  discoverSkills,
  hasSkilltreeDir,
  type DiscoveredSkill,
} from "./federation/skilltree-config.js";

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

// Semantic Matching
export {
  SemanticMatcher,
  type MatcherConfig,
  type MatchResult,
  type MatchContext,
  type SkillEmbeddingField,
  type EmbeddingProvider,
  type EmbeddingProviderOptions,
  SimpleHashEmbedding,
  OpenAIEmbedding,
  VoyageEmbedding,
  cosineSimilarity,
  euclideanDistance,
} from "./matching/index.js";

// Batch Processing
export {
  BatchProcessor,
  type BatchConfig,
  type BatchProgress,
  type BatchResult,
  type SessionInput,
  type DeduplicationStrategy,
} from "./batch/index.js";

// Skill Composition
export {
  SkillComposer,
  DependencyGraph,
  type ComposerConfig,
  type CompositionResult,
  type CompositionConflict,
  type CompositionSuggestion,
  type GraphNode,
  type GraphEdge,
  type DependencyType,
  type CompoundSkill,
  type SkillComponent,
  type CompositionMode,
  type ExecutionOrder,
} from "./composer/index.js";

export { isCompoundSkill } from "./composer/types.js";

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

// Skill Validation
export {
  SkillValidator,
  createSkillValidator,
  type ValidationTestCase,
  type TestCaseResult,
  type SkillValidationResult,
  type ValidationRecommendation,
  type ValidationSchedule,
  type ValidatorConfig,
  type TestRunner,
  type CompatibilityCheckResult,
  type CompatibilityIssue,
  DEFAULT_VALIDATOR_CONFIG,
} from "./validation/index.js";

// Metrics and Analytics
export {
  MetricsTracker,
  createMetricsTracker,
  MemoryMetricsStorage,
  FileMetricsStorage,
  type UsageEvent,
  type FeedbackEvent,
  type SkillMetricsSnapshot,
  type UsageTrend,
  type SkillRanking,
  type UsageReport,
  type MetricsConfig,
  type MetricsStorage,
  DEFAULT_METRICS_CONFIG,
} from "./metrics/index.js";

// Hooks and Activation
export {
  // Types
  type HookEvent,
  type HookPriority,
  type BaseHookContext,
  type ExtractionHookContext,
  type QualityHookContext,
  type StorageHookContext,
  type SessionHookContext,
  type SkillHookContext,
  type HookContext,
  type HookResult,
  type HookHandler,
  type RegisteredHook,
  type ActivationTrigger,
  type ActivationConfig,
  type ActivationState,
  DEFAULT_ACTIVATION_CONFIG,

  // Registry
  HookRegistry,
  hookRegistry,
  type RegisterHookOptions,
  type HookExecutionResult,

  // Activation
  ActivationManager,
  createActivationManager,
  type ActivationCheckResult,
  type ActivationCallback,

  // Built-in hooks
  createLoggingHook,
  createExtractionValidationHook,
  createExtractionEnrichmentHook,
  createQualityLoggingHook,
  createQualityBypassHook,
  createBackupHook,
  createSaveValidationHook,
  createMetricsHook,
  combineHandlers,
  conditionalHook,
} from "./hooks/index.js";

// Learning (meta-learning integration layer)
export {
  // Providers
  NaiveLearningProvider,
  createNaiveProvider,

  // Cognitive Core Provider
  CognitiveCoreProvider,
  createCognitiveCoreProvider,
  createDefaultCognitiveCoreFactory,

  // Types
  type LearningKind,
  type LearningCandidate,
  type LearningContent,
  type SkillContent,
  type StrategyContent,
  type PatternContent,
  type ErrorFixContent,
  type TriggerSpec,
  type ExampleSpec,
  type StepAttribution,
  type LearningSource,
  type LearningProvider,
  type AnalyzeOptions,
  type AnalyzeResult,
  type OutcomeFeedback,
  type OutcomeResult,
  type CandidateUpdate,
  type AntiPattern,
  type NaiveProviderConfig,
  type CognitiveCoreProviderConfig,
  type CognitiveCoreProviderOptions,
  type CognitiveCoreFactory,
  type CCStep,
  type CCTask,
  type CCOutcome,
  type CCTrajectory,
  type CCPlaybook,
  type CCProcessResult,
  type CCBatchResult,
  type CCLearningPipeline,
  type CCPlaybookLibrary,
  type CCMemorySystem,
  type AnalysisResult,
  type RejectedCandidate,
} from "./learning/index.js";

// Serving
export {
  LoadoutCompiler,
  ViewRenderer,
  ProjectDetector,
  SkillGraphServer,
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
  type EvictionStrategy,
  type GraphServerConfig,
  type ServingEvent,
  type ServingEventHandler,
  type ViewRendererConfig,
} from "./serving/index.js";

// MCP Integration
export {
  // Adapter
  GitSyncAdapter,
  createGitSyncAdapter,
  type GitSyncAdapterOptions,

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

// MCP Tools and Server
export {
  // Tool definitions
  loadoutListTool,
  loadoutSearchTool,
  loadoutAddTool,
  loadoutRemoveTool,
  loadoutProfileTool,
  loadoutSetTool,
  loadoutTools,
  skillExpandTool,
  skillCollapseTool,
  skillUseTool,
  skillGetTool,
  skillTools,
  allTools,
  getToolDefinition,
  getToolNames,
  type ToolDefinition,

  // Handlers
  createToolHandlers,
  executeToolCall,
  type ToolHandler,
  type ToolResult as McpToolResult,

  // Server
  SkillTreeMcpServer,
  createMcpServer,
  type McpServerConfig,
} from "./mcp/index.js";
