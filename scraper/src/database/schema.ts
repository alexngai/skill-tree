/**
 * Drizzle ORM schema for SQLite database
 */

import { sqliteTable, text, integer, real, index } from 'drizzle-orm/sqlite-core';

/**
 * Skills table - stores scraped skill data
 */
export const skills = sqliteTable(
  'skills',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    displayName: text('display_name'),

    sourceRepo: text('source_repo').notNull(),
    sourcePath: text('source_path').notNull(),
    sourceUrl: text('source_url').notNull(),
    author: text('author').notNull(),

    description: text('description').notNull(),
    content: text('content').notNull(),

    version: text('version').notNull().default('1.0.0'),
    homepage: text('homepage'),
    metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),

    status: text('status', { enum: ['raw', 'indexed', 'failed'] })
      .notNull()
      .default('raw'),
    indexedAt: integer('indexed_at', { mode: 'timestamp' }),
    indexingError: text('indexing_error'),

    // Classification results (populated after indexing)
    primaryPath: text('primary_path', { mode: 'json' }).$type<string[]>(),
    secondaryPaths: text('secondary_paths', { mode: 'json' }).$type<string[][]>(),
    confidence: real('confidence'),
    classificationReasoning: text('classification_reasoning'),
    tags: text('tags', { mode: 'json' }).$type<string[]>(),

    scrapedAt: integer('scraped_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
    publishedAt: integer('published_at', { mode: 'timestamp' }),
  },
  (table) => [
    index('skills_status_idx').on(table.status),
    index('skills_author_idx').on(table.author),
    index('skills_source_repo_idx').on(table.sourceRepo),
  ]
);

/**
 * Taxonomy nodes - hierarchical category tree
 */
export const taxonomyNodes = sqliteTable(
  'taxonomy_nodes',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    path: text('path', { mode: 'json' }).$type<string[]>().notNull(),
    fullPath: text('full_path').notNull().unique(),

    // Self-reference for tree structure (using 'as any' to break circular type inference)
    parentId: text('parent_id').references((): any => taxonomyNodes.id),
    depth: integer('depth').notNull(),
    childCount: integer('child_count').notNull().default(0),
    skillCount: integer('skill_count').notNull().default(0),

    createdBy: text('created_by', { enum: ['ai', 'manual'] }).notNull(),
    creationReasoning: text('creation_reasoning'),

    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => [
    index('taxonomy_nodes_parent_idx').on(table.parentId),
    index('taxonomy_nodes_depth_idx').on(table.depth),
  ]
);

/**
 * Skill placements - maps skills to taxonomy nodes
 */
export const skillPlacements = sqliteTable(
  'skill_placements',
  {
    id: text('id').primaryKey(),
    skillId: text('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    taxonomyNodeId: text('taxonomy_node_id')
      .notNull()
      .references(() => taxonomyNodes.id, { onDelete: 'cascade' }),

    isPrimary: integer('is_primary', { mode: 'boolean' }).notNull(),
    confidence: real('confidence').notNull(),
    reasoning: text('reasoning').notNull(),

    placedAt: integer('placed_at', { mode: 'timestamp' }).notNull(),
    placedBy: text('placed_by', { enum: ['ai', 'manual'] }).notNull(),
  },
  (table) => [
    index('skill_placements_skill_idx').on(table.skillId),
    index('skill_placements_node_idx').on(table.taxonomyNodeId),
  ]
);

/**
 * Skill relationships - dependencies, alternatives, etc.
 */
export const skillRelationships = sqliteTable(
  'skill_relationships',
  {
    id: text('id').primaryKey(),
    sourceSkillId: text('source_skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    targetSkillId: text('target_skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),

    type: text('type', {
      enum: ['depends_on', 'extends', 'alternative', 'related'],
    }).notNull(),
    strength: real('strength').notNull(),
    reasoning: text('reasoning').notNull(),

    detectedAt: integer('detected_at', { mode: 'timestamp' }).notNull(),
    detectedBy: text('detected_by', { enum: ['ai', 'manual'] }).notNull(),
  },
  (table) => [
    index('skill_relationships_source_idx').on(table.sourceSkillId),
    index('skill_relationships_target_idx').on(table.targetSkillId),
  ]
);

/**
 * Scrape state - tracks scraping progress per source
 */
export const scrapeState = sqliteTable('scrape_state', {
  id: text('id').primaryKey(),
  sourceUrl: text('source_url').notNull().unique(),
  lastScrapedAt: integer('last_scraped_at', { mode: 'timestamp' }),
  lastCommitSha: text('last_commit_sha'),
  skillCount: integer('skill_count').notNull().default(0),
  status: text('status', {
    enum: ['pending', 'in_progress', 'completed', 'failed'],
  }).notNull(),
  error: text('error'),
});

// Type exports for use with Drizzle
export type SkillRow = typeof skills.$inferSelect;
export type NewSkillRow = typeof skills.$inferInsert;
export type TaxonomyNodeRow = typeof taxonomyNodes.$inferSelect;
export type NewTaxonomyNodeRow = typeof taxonomyNodes.$inferInsert;
export type SkillPlacementRow = typeof skillPlacements.$inferSelect;
export type NewSkillPlacementRow = typeof skillPlacements.$inferInsert;
export type SkillRelationshipRow = typeof skillRelationships.$inferSelect;
export type NewSkillRelationshipRow = typeof skillRelationships.$inferInsert;
export type ScrapeStateRow = typeof scrapeState.$inferSelect;
export type NewScrapeStateRow = typeof scrapeState.$inferInsert;
