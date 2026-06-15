/**
 * Learned execution-grounded utility scoring (Tier 2, T2.1).
 *
 * @packageDocumentation
 */

export type {
  UtilityFeatures,
  UtilityExample,
  UtilityScorer,
  UtilityTrainReport,
} from './types.js';
export { LogisticUtilityScorer, type LogisticUtilityConfig } from './logistic-scorer.js';
export {
  FeedbackRecorder,
  type OutcomeCandidate,
  type TaskOutcome,
} from './feedback-recorder.js';
