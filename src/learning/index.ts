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
  // Provider interface
  LearningProvider,
  AnalyzeOptions,
  // Configuration
  NaiveProviderConfig,
  CognitiveCoreProviderConfig,
  // Results
  AnalysisResult,
  RejectedCandidate,
} from './types.js';

// Providers
export { NaiveLearningProvider, createNaiveProvider } from './providers/index.js';
