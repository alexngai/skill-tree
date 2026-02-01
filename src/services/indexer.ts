/**
 * Indexer Service - Wraps the skill indexer functionality for use with SkillBank
 *
 * This service provides a bridge between the skill indexer (scraper/) and the
 * main skill-tree SkillBank. It can work in two modes:
 *
 * 1. Standalone mode: Direct database operations (default)
 * 2. Integrated mode: Uses SkillBank as the storage backend
 */

import type { Skill } from '../types.js';
import type { SkillBank } from '../skill-bank.js';

/**
 * Skill source for scraping
 */
export interface SkillSource {
  type: 'awesome-list' | 'repository';
  url: string;
}

/**
 * Indexer configuration
 */
export interface IndexerConfig {
  /** GitHub API token */
  githubToken?: string;
  /** Anthropic API key for classification */
  anthropicApiKey?: string;
  /** Claude model to use */
  claudeModel?: string;
  /** Database path for standalone mode */
  databasePath?: string;
  /** Batch size for processing */
  batchSize?: number;
  /** Concurrency limit */
  concurrency?: number;
  /** Minimum confidence for classification */
  minConfidence?: number;
  /** Cache directory */
  cacheDir?: string;
  /** Cache TTL in seconds */
  cacheTtlSeconds?: number;
}

/**
 * Scrape result
 */
export interface ScrapeResult {
  discovered: number;
  scraped: number;
  skipped: number;
  failed: number;
  unchanged: number;
  errors: string[];
}

/**
 * Index result
 */
export interface IndexResult {
  indexed: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/**
 * Relationship detection result
 */
export interface RelationshipResult {
  detected: number;
  skipped: number;
  errors: string[];
}

/**
 * Taxonomy node for tree display
 */
export interface TaxonomyNode {
  id: string;
  name: string;
  path: string[];
  skillCount: number;
  children: TaxonomyNode[];
}

/**
 * Database statistics
 */
export interface IndexerStats {
  totalSkills: number;
  indexedSkills: number;
  rawSkills: number;
  failedSkills: number;
  taxonomyNodes: number;
  relationships: number;
  sources: number;
}

/**
 * IndexerService - Manages skill discovery, classification, and relationship detection
 */
export class IndexerService {
  private config: IndexerConfig;
  private skillBank?: SkillBank;
  private initialized = false;

  // Dynamic imports for scraper modules (lazy loaded)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private scraperModule?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private indexerModule?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private databaseModule?: any;

  constructor(config: IndexerConfig, skillBank?: SkillBank) {
    this.config = {
      batchSize: 10,
      concurrency: 3,
      minConfidence: 0.7,
      cacheTtlSeconds: 3600,
      ...config,
    };
    this.skillBank = skillBank;
  }

  /**
   * Initialize the service (lazy load scraper modules)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      // Try to dynamically import scraper modules
      // Note: These paths are resolved at runtime, not compile time
      const scraperPath = '../../scraper/dist/scraper/index.js';
      const indexerPath = '../../scraper/dist/indexer/index.js';
      const databasePath = '../../scraper/dist/database/index.js';

      this.scraperModule = await import(/* webpackIgnore: true */ scraperPath);
      this.indexerModule = await import(/* webpackIgnore: true */ indexerPath);
      this.databaseModule = await import(/* webpackIgnore: true */ databasePath);
      this.initialized = true;
    } catch (err) {
      throw new Error(
        `Failed to load indexer modules. Make sure the scraper is built: ${(err as Error).message}`
      );
    }
  }

  /**
   * Check if the indexer is available
   */
  isAvailable(): boolean {
    return this.initialized;
  }

  /**
   * Scrape skills from GitHub sources
   */
  async scrape(sources: SkillSource[], options?: { force?: boolean }): Promise<ScrapeResult> {
    await this.initialize();

    // This is a placeholder - actual implementation would use the scraper modules
    // For now, we return guidance on using the standalone CLI
    throw new Error(
      'Direct scraping not yet implemented in integrated mode. ' +
      'Use `skillindexer scrape` and then `skill-tree import` for now.'
    );
  }

  /**
   * Classify unindexed skills using AI
   */
  async classify(options?: { skillId?: string; all?: boolean }): Promise<IndexResult> {
    await this.initialize();

    throw new Error(
      'Direct classification not yet implemented in integrated mode. ' +
      'Use `skillindexer index` and then `skill-tree import` for now.'
    );
  }

  /**
   * Detect relationships between skills
   */
  async detectRelationships(options?: { skillId?: string; useAi?: boolean }): Promise<RelationshipResult> {
    await this.initialize();

    throw new Error(
      'Direct relationship detection not yet implemented in integrated mode. ' +
      'Use `skillindexer detect-relationships` for now.'
    );
  }

  /**
   * Get taxonomy tree
   */
  async getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyNode> {
    await this.initialize();

    throw new Error(
      'Taxonomy tree not yet implemented in integrated mode. ' +
      'Use `skillindexer tree` for now.'
    );
  }

  /**
   * Get indexer statistics
   */
  async getStats(): Promise<IndexerStats> {
    await this.initialize();

    throw new Error(
      'Indexer stats not yet implemented in integrated mode. ' +
      'Use `skillindexer stats` for now.'
    );
  }

  /**
   * Import skills from indexer database into SkillBank
   */
  async importFromIndexerDb(options?: {
    status?: 'raw' | 'indexed' | 'failed';
    limit?: number;
  }): Promise<{ imported: number; failed: number }> {
    if (!this.skillBank) {
      throw new Error('SkillBank not configured. Use integrated mode.');
    }

    await this.initialize();

    throw new Error(
      'Direct database import not yet implemented. ' +
      'Use `skillindexer export-skilltree` and then `skill-tree import` for now.'
    );
  }

  /**
   * Get default skill sources
   */
  getDefaultSources(): SkillSource[] {
    return [
      { type: 'awesome-list', url: 'https://github.com/VoltAgent/awesome-agent-skills' },
      { type: 'awesome-list', url: 'https://github.com/VoltAgent/awesome-openclaw-skills' },
    ];
  }
}

/**
 * Create an IndexerService with SkillBank integration
 */
export function createIntegratedIndexer(
  skillBank: SkillBank,
  config: Partial<IndexerConfig> = {}
): IndexerService {
  return new IndexerService(config, skillBank);
}

/**
 * Create a standalone IndexerService
 */
export function createStandaloneIndexer(
  config: Partial<IndexerConfig> = {}
): IndexerService {
  return new IndexerService(config);
}
