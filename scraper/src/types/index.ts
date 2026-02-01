/**
 * Type exports for @skill-tree/indexer
 */

export type {
  RawSkill,
  IndexedSkill,
  SkillStatus,
  SkillFrontmatter,
  SkillMeta,
  SkillFilter,
  SkillSearchResult,
} from './skill.js';

export type {
  TaxonomyNode,
  SkillPlacement,
  SkillRelationship,
  RelationshipType,
  TaxonomyTree,
  CategorySuggestion,
  ClassificationResult,
} from './taxonomy.js';

export type {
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
} from './scraper.js';

export type {
  DatabaseAdapter,
  DatabaseStats,
  DatabaseConfig,
  PostgresConnectionConfig,
  MigrationInfo,
  SkillUpdate,
} from './database.js';
