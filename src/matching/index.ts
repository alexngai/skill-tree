/**
 * Semantic matching module for skill discovery
 */

export {
  SemanticMatcher,
  type MatcherConfig,
  type MatchResult,
  type MatchContext,
  type SkillEmbeddingField,
} from './matcher.js';

export {
  type EmbeddingProvider,
  type EmbeddingProviderOptions,
  SimpleHashEmbedding,
  OpenAIEmbedding,
  VoyageEmbedding,
  cosineSimilarity,
  euclideanDistance,
} from './embeddings.js';
