/**
 * Indexer exports
 */

export { SkillClassifier, type ClassifierConfig } from './classifier.js';
export { TaxonomyManager } from './taxonomy.js';
export { IndexerService, type IndexerConfig, type IndexResult } from './service.js';
export {
  RelationshipDetector,
  type RelationshipDetectorConfig,
  type DetectedRelationship,
  type RelationshipDetectionResult,
} from './relationships.js';

// Task templates (agent-workspace TaskTemplate implementations)
export {
  classificationTemplate,
  relationshipTemplate,
  type ClassificationInput,
  type RelationshipInput,
} from './task-templates.js';

// Templates: prompt builders, output schemas, response parsers, workspace specs
export {
  buildClassificationPrompt,
  buildRelationshipPrompt,
  formatTaxonomyTree,
  formatTaxonomyNode,
  parseClassificationResponse,
  parseRelationshipResponse,
  extractJSON,
  ClassificationOutputSchema,
  RelationshipOutputSchema,
  type ClassificationOutput,
  type RelationshipOutput,
  type OutputMode,
  CLASSIFICATION_OUTPUT_SPEC,
  RELATIONSHIP_OUTPUT_SPEC,
} from './templates.js';
