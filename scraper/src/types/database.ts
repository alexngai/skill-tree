/**
 * Database adapter types
 */

import type { RawSkill, IndexedSkill, SkillFilter, SkillSearchResult } from './skill.js';
import type {
  TaxonomyNode,
  TaxonomyTree,
  SkillPlacement,
  SkillRelationship,
} from './taxonomy.js';
import type { ScrapeState } from './scraper.js';

/**
 * Update payload for skills - supports both RawSkill and IndexedSkill properties
 */
export type SkillUpdate = Partial<RawSkill> & Partial<Pick<IndexedSkill,
  'primaryPath' | 'secondaryPaths' | 'confidence' | 'classificationReasoning' | 'tags'
>>;

/**
 * Abstract database adapter interface
 * Implementations can be SQLite, PostgreSQL, etc.
 */
export interface DatabaseAdapter {
  // Lifecycle
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  migrate(): Promise<void>;

  // Skills
  insertSkill(skill: RawSkill): Promise<string>;
  getSkill(id: string): Promise<RawSkill | null>;
  getSkillBySlug(slug: string): Promise<RawSkill | null>;
  listSkills(filter?: SkillFilter): Promise<RawSkill[]>;
  updateSkill(id: string, updates: SkillUpdate): Promise<void>;
  deleteSkill(id: string): Promise<boolean>;
  skillExists(slug: string): Promise<boolean>;

  // Taxonomy
  insertTaxonomyNode(node: Omit<TaxonomyNode, 'id'>): Promise<string>;
  getTaxonomyNode(id: string): Promise<TaxonomyNode | null>;
  getTaxonomyNodeByPath(path: string[]): Promise<TaxonomyNode | null>;
  getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyTree>;
  listTaxonomyNodes(parentId?: string | null): Promise<TaxonomyNode[]>;
  updateTaxonomyNode(id: string, updates: Partial<TaxonomyNode>): Promise<void>;
  deleteTaxonomyNode(id: string): Promise<boolean>;

  // Placements
  placeSkill(placement: Omit<SkillPlacement, 'id'>): Promise<string>;
  getSkillPlacements(skillId: string): Promise<SkillPlacement[]>;
  getSkillsInNode(nodeId: string): Promise<RawSkill[]>;
  removePlacement(placementId: string): Promise<boolean>;
  clearSkillPlacements(skillId: string): Promise<void>;

  // Relationships
  addRelationship(rel: Omit<SkillRelationship, 'id'>): Promise<string>;
  getSkillRelationships(skillId: string): Promise<SkillRelationship[]>;
  removeRelationship(id: string): Promise<boolean>;

  // Scrape state
  getScrapeState(sourceUrl: string): Promise<ScrapeState | null>;
  upsertScrapeState(state: Omit<ScrapeState, 'id'>): Promise<string>;

  // Search
  searchSkills(query: string, limit?: number): Promise<SkillSearchResult[]>;

  // Statistics
  getStats(): Promise<DatabaseStats>;
}

/**
 * Database statistics
 */
export interface DatabaseStats {
  totalSkills: number;
  indexedSkills: number;
  failedSkills: number;
  rawSkills: number;
  taxonomyNodes: number;
  placements: number;
  relationships: number;
  sources: number;
}

/**
 * PostgreSQL configuration
 */
export interface PostgresConnectionConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  maxConnections?: number;
}

/**
 * Database configuration
 */
export interface DatabaseConfig {
  /** Database type */
  type: 'sqlite' | 'postgresql';
  /** SQLite file path */
  path: string;
  /** PostgreSQL connection config */
  postgres?: PostgresConnectionConfig;
  /** Enable verbose logging */
  debug?: boolean;
}

/**
 * Migration info
 */
export interface MigrationInfo {
  id: string;
  name: string;
  appliedAt: Date;
}
