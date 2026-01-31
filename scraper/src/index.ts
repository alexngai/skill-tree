/**
 * @skill-tree/indexer - AI-powered GitHub skills indexer
 *
 * This package provides:
 * - GitHub scraper for discovering skills from awesome-lists and repositories
 * - AI-powered classification using Claude
 * - Hierarchical taxonomy management
 * - SQLite storage with PostgreSQL migration path
 *
 * @packageDocumentation
 */

export const VERSION = '0.1.0';

// Configuration
export { loadConfig, getConfig, resetConfig, type Config } from './config.js';

// Database
export {
  createDatabase,
  SQLiteAdapter,
  skills,
  taxonomyNodes,
  skillPlacements,
  skillRelationships,
  scrapeState,
} from './database/index.js';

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
  type ClassifierConfig,
  type IndexerConfig,
  type IndexResult,
} from './indexer/index.js';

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
  MigrationInfo,
} from './types/index.js';
