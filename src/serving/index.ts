/**
 * Skill-tree serving layer
 *
 * Provides dynamic skill loadouts with mid-session adjustability.
 * Skills can be selected based on task, project context, semantic matching,
 * or explicit configuration. Both external orchestrators and agents can
 * control the loadout.
 *
 * @packageDocumentation
 */

// Types
export type {
  SkillState,
  ExpandTrigger,
  ExpandTriggerConfig,
  LoadoutCriteria,
  LoadoutSource,
  LoadoutState,
  ScoredSkill,
  ConfidenceThresholds,
  EmbeddingProvider,
  FieldWeights,
  FusionStrategy,
  HybridRetrievalOptions,
  SkillSummary,
  LoadoutView,
  ProjectContext,
  LoadoutCompilerConfig,
  CatalogRendererConfig,
  EvictionStrategy,
  GraphServerConfig,
  ServingEvent,
  ServingEventHandler,
  ToolDefinition,
} from './types.js';

// Re-export SkillServingMetadata from main types
export type { SkillServingMetadata } from '../types.js';

// Classes
export { LoadoutCompiler } from './loadout-compiler.js';
export { ViewRenderer, type ViewRendererConfig } from './view-renderer.js';
export { ProjectDetector } from './project-detector.js';
export { SkillGraphServer } from './graph-server.js';
export { CatalogRenderer } from './catalog-renderer.js';
export type { TaxonomyTreeNode } from './catalog-renderer.js';
export { escapeXml, getSkillSummary } from './xml-utils.js';
export { termSimilarity, scoreSkillRelevance, tokenize, tokenizeList } from './term-similarity.js';
export {
  scoreSkillsHybrid,
  bm25Scores,
  cosineSimilarity,
  reciprocalRankFusion,
  DEFAULT_FIELD_WEIGHTS,
} from './hybrid-retrieval.js';
export {
  BedrockEmbeddingProvider,
  type BedrockEmbeddingConfig,
  SageMakerEmbeddingProvider,
  type SageMakerEmbeddingConfig,
  CachingEmbeddingProvider,
  type CachingEmbeddingConfig,
} from './embedding/index.js';
export {
  LogisticUtilityScorer,
  type LogisticUtilityConfig,
  FeedbackRecorder,
  type OutcomeCandidate,
  type TaskOutcome,
  type UtilityFeatures,
  type UtilityExample,
  type UtilityScorer,
  type UtilityTrainReport,
} from './utility/index.js';
export {
  BedrockRerankProvider,
  type BedrockRerankConfig,
  type RerankProvider,
  type RerankCandidate,
  type RerankResult,
} from './rerank/index.js';
export {
  TelemetryCollector,
  computeDecisionMetrics,
  type DisclosureEvent,
  type DisclosureTrace,
  type DecisionMetrics,
} from './telemetry.js';

// Built-in profiles
export {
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
} from './profiles/index.js';

// Interfaces for clean coupling with SkillBank
export type {
  SkillStorageView,
  ServingEventBridge,
  SkillBankToServingEvent,
  ServingToSkillBankEvent,
  ServingLayerFactory,
} from './interfaces.js';

export {
  createStorageView,
  createServingEventBridge,
} from './interfaces.js';
