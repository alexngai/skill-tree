/**
 * @skill-tree/indexer - AI-powered GitHub skills indexer
 *
 * This package provides:
 * - GitHub scraper for discovering skills from awesome-lists and repositories
 * - AI-powered classification using Claude
 * - Hierarchical taxonomy management
 * - SQLite storage with PostgreSQL + pgvector migration path
 * - Agent spawning via acp-factory for parallel processing
 * - Seed management for configurable skill sources
 *
 * @packageDocumentation
 */

export const VERSION = '0.2.0';

// Configuration
export { loadConfig, loadConfigAsync, getConfig, resetConfig, type Config, type ConfigFile } from './config.js';

// Database
export {
  createDatabase,
  SQLiteAdapter,
  PostgresAdapter,
  skills,
  taxonomyNodes,
  skillPlacements,
  skillRelationships,
  scrapeState,
  type PostgresConfig,
} from './database/index.js';

// Agents
export {
  AgentSpawner,
  ScraperAgentSpawner,
  IndexerAgentSpawner,
  type SpawnOptions,
  type PermissionMode,
  type WorkerTask,
  type WorkerResult,
} from './agents/index.js';

// Seeds
export {
  SeedManager,
  PRESET_SEEDS,
  SeedEntrySchema,
  SeedCollectionSchema,
  UserSeedConfigSchema,
  type SeedEntry,
  type SeedCollection,
  type UserSeedConfig,
} from './seeds/index.js';

// Scraper
export {
  GitHubClient,
  SkillDiscovery,
  ScraperService,
  parseSkillMd,
  parseSkillJson,
  parseMetaJson,
  getSkillFileType,
  extractAuthorFromPath,
  type ScrapeResult,
} from './scraper/index.js';

// Indexer
export {
  SkillClassifier,
  TaxonomyManager,
  IndexerService,
  RelationshipDetector,
  type ClassifierConfig,
  type IndexerConfig,
  type IndexResult,
  type RelationshipDetectorConfig,
  type DetectedRelationship,
  type RelationshipDetectionResult,
  // Task templates (agent-workspace TaskTemplate implementations)
  classificationTemplate,
  relationshipTemplate,
  type ClassificationInput,
  type RelationshipInput,
  // Templates: prompt builders, output schemas, response parsers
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
} from './indexer/index.js';

// Embeddings
export {
  createEmbeddingProvider,
  VoyageEmbeddingProvider,
  OpenAIEmbeddingProvider,
  SkillEmbeddingService,
  type EmbeddingProvider,
  type EmbeddingProviderConfig,
  type EmbeddingResult,
} from './embeddings/index.js';

// Errors
export {
  SkillIndexerError,
  GitHubError,
  ParseError,
  ClassificationError,
  DatabaseError,
  ConfigurationError,
  EmbeddingError,
  ValidationError,
  NetworkError,
  ErrorCodes,
  wrapError,
  isSkillIndexerError,
  isRetryableError,
  type ErrorCode,
} from './errors.js';

// Compatibility (skill-tree integration)
export {
  convertToSkillTree,
  convertManyToSkillTree,
  parseMarkdownSections,
  extractTriggerConditions,
  exportSkills,
  exportSkillsToJson,
  exportSkillsToYaml,
  exportSkillsToDirectory,
  type ConversionOptions,
  type ConversionResult,
  type MarkdownSections,
  type ExportOptions,
  type ExportResult,
} from './compat/index.js';

// Utilities
export {
  logger,
  setLogLevel,
  withRetry,
  sleep,
  isRetryableHttpError,
  FileCache,
  type LogLevel,
  type RetryOptions,
  type CacheConfig,
} from './utils/index.js';

// Types
export type {
  // Skills
  RawSkill,
  IndexedSkill,
  SkillStatus,
  SkillFrontmatter,
  SkillMeta,
  SkillFilter,
  SkillSearchResult,

  // Taxonomy
  TaxonomyNode,
  SkillPlacement,
  SkillRelationship,
  RelationshipType,
  TaxonomyTree,
  CategorySuggestion,
  ClassificationResult,

  // Scraper
  SkillSource,
  DiscoveredSkill,
  ScrapeState,
  ScrapeStatus,
  RepoInfo,
  TreeEntry,
  AwesomeListEntry,
  RateLimitInfo,
  CacheEntry,
  ScraperConfig,

  // Database
  DatabaseAdapter,
  DatabaseStats,
  DatabaseConfig,
  PostgresConnectionConfig,
  MigrationInfo,
} from './types/index.js';
