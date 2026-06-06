/**
 * Services module
 */

export {
  IndexerService,
  createIntegratedIndexer,
  createStandaloneIndexer,
  type IndexerConfig,
  type SkillSource,
  type ScrapeResult,
  type IndexResult,
  type RelationshipResult,
  type TaxonomyNode,
  type IndexerStats,
} from './indexer.js';

export {
  SkillNetClient,
  createSkillNetClient,
  parseGitHubUrl,
  DEFAULT_SKILLNET_API,
  type SkillNetClientConfig,
  type SkillNetSearchOptions,
  type SkillNetSearchResult,
  type SkillNetConversionResult,
  type SkillNetImportResult,
  type FetchLike,
} from './skillnet.js';
