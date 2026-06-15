/**
 * Embedding providers for hybrid retrieval (Tier 1 dense signal).
 *
 * All implement {@link EmbeddingProvider}. The AWS SDK packages they use are
 * optional, lazily-imported dependencies. Wrap any provider in
 * {@link CachingEmbeddingProvider} so the skill library is embedded once.
 *
 * @packageDocumentation
 */

export { BedrockEmbeddingProvider, type BedrockEmbeddingConfig } from './bedrock.js';
export { SageMakerEmbeddingProvider, type SageMakerEmbeddingConfig } from './sagemaker.js';
export { CachingEmbeddingProvider, type CachingEmbeddingConfig } from './cache.js';
