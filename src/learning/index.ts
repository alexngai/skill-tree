/**
 * Learning module for skill-tree
 *
 * This module provides the interface for extracting learning candidates from
 * agent trajectories. It defines the LearningCandidate and LearningProvider
 * types that serve as the integration point for external learning engines.
 *
 * Built-in providers:
 * - NaiveLearningProvider: Uses skill-tree's heuristic extraction
 *
 * Future providers:
 * - CognitiveCoreProvider: Adapts cognitive-core's meta-learning output
 *
 * @packageDocumentation
 */

// Types
export type {
  // Core types
  LearningKind,
  LearningCandidate,
  LearningContent,
  SkillContent,
  StrategyContent,
  PatternContent,
  ErrorFixContent,
  TriggerSpec,
  ExampleSpec,
  // Attribution
  StepAttribution,
  // Source tracking
  LearningSource,
  // Provider capabilities
  ProviderCapabilities,
  // Provider interface
  LearningProvider,
  AnalyzeOptions,
  AnalyzeResult,
  // Outcome feedback
  OutcomeFeedback,
  OutcomeResult,
  // Updates & demotions
  CandidateUpdate,
  CandidateDemotion,
  // Anti-patterns
  AntiPattern,
  // Configuration
  NaiveProviderConfig,
  CognitiveCoreProviderConfig,
  // Legacy results (deprecated)
  AnalysisResult,
  RejectedCandidate,
} from './types.js';

// Providers
export { NaiveLearningProvider, createNaiveProvider } from './providers/index.js';
export {
  CognitiveCoreProvider,
  createCognitiveCoreProvider,
  createDefaultCognitiveCoreFactory,
  // Cognitive-core interface types for dependency injection
  type CognitiveCoreFactory,
  type CognitiveCoreProviderOptions,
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
} from './providers/index.js';
