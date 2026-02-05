/**
 * Skill extraction module
 */

export { BaseExtractor, type ExtractOptions, computeServingMetadata } from './base.js';
export { ManualExtractor } from './manual.js';
export { AutomaticExtractor } from './automatic.js';
export {
  QualityGateEvaluator,
  DEFAULT_QUALITY_GATES,
} from './quality-gates.js';

// Re-export types
export type {
  ExtractionConfig,
  ExtractionResult,
  QualityGate,
  QualityGateResult,
  ManualExtractionRequest,
} from '../types.js';
