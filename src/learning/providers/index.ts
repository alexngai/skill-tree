/**
 * Learning providers
 *
 * @packageDocumentation
 */

export { NaiveLearningProvider, createNaiveProvider } from './naive.js';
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
} from './cognitive-core.js';
