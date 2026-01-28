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

export const VERSION = '0.1.0';

// Main orchestrator
export { SkillBank, createSkillBank, type SkillBankConfig, type SkillBankStats } from './skill-bank.js';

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
} from './types.js';

// Adapters
export {
  BaseSessionAdapter,
  AdapterRegistry,
  adapterRegistry,
  ClaudeCodeAdapter,
  claudeCodeAdapter,
} from './adapters/index.js';

// Extraction
export {
  BaseExtractor,
  ManualExtractor,
  AutomaticExtractor,
  QualityGateEvaluator,
  DEFAULT_QUALITY_GATES,
  type ExtractOptions,
} from './extraction/index.js';

// Storage
export {
  BaseStorageAdapter,
  MemoryStorageAdapter,
  FilesystemStorageAdapter,
  type FilesystemStorageConfig,
} from './storage/index.js';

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
  type LineageTree,
  type VersionDiff,
  type SkillDiffChanges,
} from './versioning/index.js';

// Learning (meta-learning integration layer)
export {
  // Providers
  NaiveLearningProvider,
  createNaiveProvider,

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
  type NaiveProviderConfig,
  type CognitiveCoreProviderConfig,
  type AnalysisResult,
  type RejectedCandidate,
} from './learning/index.js';
