/**
 * SQLite database adapter implementation
 */

import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq, like, and, or, desc, sql, isNull } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import * as schema from './schema.js';
import type {
  DatabaseAdapter,
  DatabaseStats,
  RawSkill,
  SkillFilter,
  SkillSearchResult,
  TaxonomyNode,
  TaxonomyTree,
  SkillPlacement,
  SkillRelationship,
  ScrapeState,
} from '../types/index.js';

export class SQLiteAdapter implements DatabaseAdapter {
  private sqlite: Database.Database | null = null;
  private db: BetterSQLite3Database<typeof schema> | null = null;

  constructor(private readonly dbPath: string) {}

  async connect(): Promise<void> {
    this.sqlite = new Database(this.dbPath);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('foreign_keys = ON');
    this.db = drizzle(this.sqlite, { schema });
  }

  async disconnect(): Promise<void> {
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
      this.db = null;
    }
  }

  async migrate(): Promise<void> {
    if (!this.sqlite) throw new Error('Database not connected');

    // Create tables if they don't exist
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        display_name TEXT,
        source_repo TEXT NOT NULL,
        source_path TEXT NOT NULL,
        source_url TEXT NOT NULL,
        author TEXT NOT NULL,
        description TEXT NOT NULL,
        content TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '1.0.0',
        homepage TEXT,
        metadata TEXT,
        status TEXT NOT NULL DEFAULT 'raw' CHECK(status IN ('raw', 'indexed', 'failed')),
        indexed_at INTEGER,
        indexing_error TEXT,
        primary_path TEXT,
        secondary_paths TEXT,
        confidence REAL,
        classification_reasoning TEXT,
        tags TEXT,
        scraped_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        published_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS skills_status_idx ON skills(status);
      CREATE INDEX IF NOT EXISTS skills_author_idx ON skills(author);
      CREATE INDEX IF NOT EXISTS skills_source_repo_idx ON skills(source_repo);

      CREATE TABLE IF NOT EXISTS taxonomy_nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        full_path TEXT NOT NULL UNIQUE,
        parent_id TEXT REFERENCES taxonomy_nodes(id),
        depth INTEGER NOT NULL,
        child_count INTEGER NOT NULL DEFAULT 0,
        skill_count INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL CHECK(created_by IN ('ai', 'manual')),
        creation_reasoning TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS taxonomy_nodes_parent_idx ON taxonomy_nodes(parent_id);
      CREATE INDEX IF NOT EXISTS taxonomy_nodes_depth_idx ON taxonomy_nodes(depth);

      CREATE TABLE IF NOT EXISTS skill_placements (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        taxonomy_node_id TEXT NOT NULL REFERENCES taxonomy_nodes(id) ON DELETE CASCADE,
        is_primary INTEGER NOT NULL,
        confidence REAL NOT NULL,
        reasoning TEXT NOT NULL,
        placed_at INTEGER NOT NULL,
        placed_by TEXT NOT NULL CHECK(placed_by IN ('ai', 'manual'))
      );

      CREATE INDEX IF NOT EXISTS skill_placements_skill_idx ON skill_placements(skill_id);
      CREATE INDEX IF NOT EXISTS skill_placements_node_idx ON skill_placements(taxonomy_node_id);

      CREATE TABLE IF NOT EXISTS skill_relationships (
        id TEXT PRIMARY KEY,
        source_skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        target_skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK(type IN ('depends_on', 'extends', 'alternative', 'related')),
        strength REAL NOT NULL,
        reasoning TEXT NOT NULL,
        detected_at INTEGER NOT NULL,
        detected_by TEXT NOT NULL CHECK(detected_by IN ('ai', 'manual'))
      );

      CREATE INDEX IF NOT EXISTS skill_relationships_source_idx ON skill_relationships(source_skill_id);
      CREATE INDEX IF NOT EXISTS skill_relationships_target_idx ON skill_relationships(target_skill_id);

      CREATE TABLE IF NOT EXISTS scrape_state (
        id TEXT PRIMARY KEY,
        source_url TEXT NOT NULL UNIQUE,
        last_scraped_at INTEGER,
        last_commit_sha TEXT,
        skill_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK(status IN ('pending', 'in_progress', 'completed', 'failed')),
        error TEXT
      );
    `);
  }

  private getDb(): BetterSQLite3Database<typeof schema> {
    if (!this.db) throw new Error('Database not connected');
    return this.db;
  }

  // Skills
  async insertSkill(skill: RawSkill): Promise<string> {
    const db = this.getDb();
    const id = skill.id || uuid();
    const now = new Date();

    await db.insert(schema.skills).values({
      id,
      slug: skill.slug,
      name: skill.name,
      displayName: skill.displayName,
      sourceRepo: skill.sourceRepo,
      sourcePath: skill.sourcePath,
      sourceUrl: skill.sourceUrl,
      author: skill.author,
      description: skill.description,
      content: skill.content,
      version: skill.version,
      homepage: skill.homepage,
      metadata: skill.metadata,
      status: skill.status,
      indexedAt: skill.indexedAt,
      indexingError: skill.indexingError,
      scrapedAt: skill.scrapedAt || now,
      updatedAt: skill.updatedAt || now,
      publishedAt: skill.publishedAt,
    });

    return id;
  }

  async getSkill(id: string): Promise<RawSkill | null> {
    const db = this.getDb();
    const result = await db.select().from(schema.skills).where(eq(schema.skills.id, id));
    return result[0] ? this.rowToSkill(result[0]) : null;
  }

  async getSkillBySlug(slug: string): Promise<RawSkill | null> {
    const db = this.getDb();
    const result = await db.select().from(schema.skills).where(eq(schema.skills.slug, slug));
    return result[0] ? this.rowToSkill(result[0]) : null;
  }

  async listSkills(filter?: SkillFilter): Promise<RawSkill[]> {
    const db = this.getDb();
    let query = db.select().from(schema.skills);

    const conditions = [];

    if (filter?.status?.length) {
      conditions.push(
        or(...filter.status.map((s) => eq(schema.skills.status, s)))
      );
    }

    if (filter?.author) {
      conditions.push(eq(schema.skills.author, filter.author));
    }

    if (filter?.sourceRepo) {
      conditions.push(eq(schema.skills.sourceRepo, filter.sourceRepo));
    }

    if (conditions.length > 0) {
      query = query.where(and(...conditions)) as typeof query;
    }

    query = query.orderBy(desc(schema.skills.scrapedAt)) as typeof query;

    if (filter?.limit) {
      query = query.limit(filter.limit) as typeof query;
    }

    if (filter?.offset) {
      query = query.offset(filter.offset) as typeof query;
    }

    const results = await query;
    return results.map((row) => this.rowToSkill(row));
  }

  async updateSkill(id: string, updates: Partial<RawSkill>): Promise<void> {
    const db = this.getDb();
    const now = new Date();

    await db
      .update(schema.skills)
      .set({
        ...updates,
        updatedAt: now,
      } as Partial<schema.SkillRow>)
      .where(eq(schema.skills.id, id));
  }

  async deleteSkill(id: string): Promise<boolean> {
    const db = this.getDb();
    const result = await db.delete(schema.skills).where(eq(schema.skills.id, id));
    return (result.changes ?? 0) > 0;
  }

  async skillExists(slug: string): Promise<boolean> {
    const db = this.getDb();
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.skills)
      .where(eq(schema.skills.slug, slug));
    return (result[0]?.count ?? 0) > 0;
  }

  // Taxonomy
  async insertTaxonomyNode(node: Omit<TaxonomyNode, 'id'>): Promise<string> {
    const db = this.getDb();
    const id = uuid();
    const now = new Date();

    await db.insert(schema.taxonomyNodes).values({
      id,
      name: node.name,
      path: node.path,
      fullPath: node.fullPath,
      parentId: node.parentId,
      depth: node.depth,
      childCount: node.childCount,
      skillCount: node.skillCount,
      createdBy: node.createdBy,
      creationReasoning: node.creationReasoning,
      createdAt: node.createdAt || now,
      updatedAt: node.updatedAt || now,
    });

    return id;
  }

  async getTaxonomyNode(id: string): Promise<TaxonomyNode | null> {
    const db = this.getDb();
    const result = await db
      .select()
      .from(schema.taxonomyNodes)
      .where(eq(schema.taxonomyNodes.id, id));
    return result[0] ? this.rowToTaxonomyNode(result[0]) : null;
  }

  async getTaxonomyNodeByPath(path: string[]): Promise<TaxonomyNode | null> {
    const db = this.getDb();
    const fullPath = path.join('/');
    const result = await db
      .select()
      .from(schema.taxonomyNodes)
      .where(eq(schema.taxonomyNodes.fullPath, fullPath));
    return result[0] ? this.rowToTaxonomyNode(result[0]) : null;
  }

  async getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyTree> {
    const db = this.getDb();

    // Get all nodes (or nodes under rootPath)
    let query = db.select().from(schema.taxonomyNodes);

    if (rootPath?.length) {
      const fullPath = rootPath.join('/');
      query = query.where(
        or(
          eq(schema.taxonomyNodes.fullPath, fullPath),
          like(schema.taxonomyNodes.fullPath, `${fullPath}/%`)
        )
      ) as typeof query;
    }

    const nodes = await query.orderBy(schema.taxonomyNodes.depth);

    // Build tree structure
    const nodeMap = new Map<string, TaxonomyTree>();

    for (const row of nodes) {
      const node = this.rowToTaxonomyNode(row);
      nodeMap.set(node.id, { node, children: [] });
    }

    // Link children to parents
    const roots: TaxonomyTree[] = [];
    for (const tree of nodeMap.values()) {
      if (tree.node.parentId && nodeMap.has(tree.node.parentId)) {
        nodeMap.get(tree.node.parentId)!.children.push(tree);
      } else {
        roots.push(tree);
      }
    }

    // Return single root or synthetic root
    if (roots.length === 1) {
      return roots[0]!;
    }

    return {
      node: {
        id: 'root',
        name: 'Root',
        path: [],
        fullPath: '',
        parentId: null,
        depth: -1,
        childCount: roots.length,
        skillCount: 0,
        createdBy: 'manual',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      children: roots,
    };
  }

  async listTaxonomyNodes(parentId?: string | null): Promise<TaxonomyNode[]> {
    const db = this.getDb();
    let query = db.select().from(schema.taxonomyNodes);

    if (parentId === null) {
      query = query.where(isNull(schema.taxonomyNodes.parentId)) as typeof query;
    } else if (parentId) {
      query = query.where(eq(schema.taxonomyNodes.parentId, parentId)) as typeof query;
    }

    const results = await query.orderBy(schema.taxonomyNodes.name);
    return results.map((row) => this.rowToTaxonomyNode(row));
  }

  async updateTaxonomyNode(id: string, updates: Partial<TaxonomyNode>): Promise<void> {
    const db = this.getDb();
    const now = new Date();

    await db
      .update(schema.taxonomyNodes)
      .set({
        ...updates,
        updatedAt: now,
      } as Partial<schema.TaxonomyNodeRow>)
      .where(eq(schema.taxonomyNodes.id, id));
  }

  async deleteTaxonomyNode(id: string): Promise<boolean> {
    const db = this.getDb();
    const result = await db
      .delete(schema.taxonomyNodes)
      .where(eq(schema.taxonomyNodes.id, id));
    return (result.changes ?? 0) > 0;
  }

  // Placements
  async placeSkill(placement: Omit<SkillPlacement, 'id'>): Promise<string> {
    const db = this.getDb();
    const id = uuid();

    await db.insert(schema.skillPlacements).values({
      id,
      skillId: placement.skillId,
      taxonomyNodeId: placement.taxonomyNodeId,
      isPrimary: placement.isPrimary,
      confidence: placement.confidence,
      reasoning: placement.reasoning,
      placedAt: placement.placedAt,
      placedBy: placement.placedBy,
    });

    return id;
  }

  async getSkillPlacements(skillId: string): Promise<SkillPlacement[]> {
    const db = this.getDb();
    const results = await db
      .select()
      .from(schema.skillPlacements)
      .where(eq(schema.skillPlacements.skillId, skillId));
    return results.map((row) => this.rowToPlacement(row));
  }

  async getSkillsInNode(nodeId: string): Promise<RawSkill[]> {
    const db = this.getDb();
    const results = await db
      .select({ skill: schema.skills })
      .from(schema.skillPlacements)
      .innerJoin(schema.skills, eq(schema.skillPlacements.skillId, schema.skills.id))
      .where(eq(schema.skillPlacements.taxonomyNodeId, nodeId));
    return results.map((row) => this.rowToSkill(row.skill));
  }

  async removePlacement(placementId: string): Promise<boolean> {
    const db = this.getDb();
    const result = await db
      .delete(schema.skillPlacements)
      .where(eq(schema.skillPlacements.id, placementId));
    return (result.changes ?? 0) > 0;
  }

  async clearSkillPlacements(skillId: string): Promise<void> {
    const db = this.getDb();
    await db
      .delete(schema.skillPlacements)
      .where(eq(schema.skillPlacements.skillId, skillId));
  }

  // Relationships
  async addRelationship(rel: Omit<SkillRelationship, 'id'>): Promise<string> {
    const db = this.getDb();
    const id = uuid();

    await db.insert(schema.skillRelationships).values({
      id,
      sourceSkillId: rel.sourceSkillId,
      targetSkillId: rel.targetSkillId,
      type: rel.type,
      strength: rel.strength,
      reasoning: rel.reasoning,
      detectedAt: rel.detectedAt,
      detectedBy: rel.detectedBy,
    });

    return id;
  }

  async getSkillRelationships(skillId: string): Promise<SkillRelationship[]> {
    const db = this.getDb();
    const results = await db
      .select()
      .from(schema.skillRelationships)
      .where(
        or(
          eq(schema.skillRelationships.sourceSkillId, skillId),
          eq(schema.skillRelationships.targetSkillId, skillId)
        )
      );
    return results.map((row) => this.rowToRelationship(row));
  }

  async removeRelationship(id: string): Promise<boolean> {
    const db = this.getDb();
    const result = await db
      .delete(schema.skillRelationships)
      .where(eq(schema.skillRelationships.id, id));
    return (result.changes ?? 0) > 0;
  }

  // Scrape state
  async getScrapeState(sourceUrl: string): Promise<ScrapeState | null> {
    const db = this.getDb();
    const result = await db
      .select()
      .from(schema.scrapeState)
      .where(eq(schema.scrapeState.sourceUrl, sourceUrl));
    return result[0] ? this.rowToScrapeState(result[0]) : null;
  }

  async upsertScrapeState(state: Omit<ScrapeState, 'id'>): Promise<string> {
    const db = this.getDb();
    const existing = await this.getScrapeState(state.sourceUrl);

    if (existing) {
      await db
        .update(schema.scrapeState)
        .set({
          lastScrapedAt: state.lastScrapedAt,
          lastCommitSha: state.lastCommitSha,
          skillCount: state.skillCount,
          status: state.status,
          error: state.error,
        })
        .where(eq(schema.scrapeState.sourceUrl, state.sourceUrl));
      return existing.id;
    }

    const id = uuid();
    await db.insert(schema.scrapeState).values({
      id,
      sourceUrl: state.sourceUrl,
      lastScrapedAt: state.lastScrapedAt,
      lastCommitSha: state.lastCommitSha,
      skillCount: state.skillCount,
      status: state.status,
      error: state.error,
    });
    return id;
  }

  // Search
  async searchSkills(query: string, limit = 20): Promise<SkillSearchResult[]> {
    const db = this.getDb();
    const searchTerm = `%${query}%`;

    const results = await db
      .select()
      .from(schema.skills)
      .where(
        or(
          like(schema.skills.name, searchTerm),
          like(schema.skills.description, searchTerm),
          like(schema.skills.content, searchTerm)
        )
      )
      .limit(limit);

    return results.map((row) => ({
      skill: this.rowToSkill(row),
      score: 1, // Basic search doesn't have scoring
    }));
  }

  // Statistics
  async getStats(): Promise<DatabaseStats> {
    const db = this.getDb();

    const [skillStats] = await db
      .select({
        total: sql<number>`count(*)`,
        indexed: sql<number>`sum(case when status = 'indexed' then 1 else 0 end)`,
        failed: sql<number>`sum(case when status = 'failed' then 1 else 0 end)`,
        raw: sql<number>`sum(case when status = 'raw' then 1 else 0 end)`,
      })
      .from(schema.skills);

    const [taxonomyCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.taxonomyNodes);

    const [placementCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.skillPlacements);

    const [relationshipCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.skillRelationships);

    const [sourceCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.scrapeState);

    return {
      totalSkills: skillStats?.total ?? 0,
      indexedSkills: skillStats?.indexed ?? 0,
      failedSkills: skillStats?.failed ?? 0,
      rawSkills: skillStats?.raw ?? 0,
      taxonomyNodes: taxonomyCount?.count ?? 0,
      placements: placementCount?.count ?? 0,
      relationships: relationshipCount?.count ?? 0,
      sources: sourceCount?.count ?? 0,
    };
  }

  // Row converters
  private rowToSkill(row: schema.SkillRow): RawSkill {
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      displayName: row.displayName ?? undefined,
      sourceRepo: row.sourceRepo,
      sourcePath: row.sourcePath,
      sourceUrl: row.sourceUrl,
      author: row.author,
      description: row.description,
      content: row.content,
      version: row.version,
      homepage: row.homepage ?? undefined,
      metadata: row.metadata ?? undefined,
      status: row.status,
      indexedAt: row.indexedAt ?? undefined,
      indexingError: row.indexingError ?? undefined,
      scrapedAt: row.scrapedAt,
      updatedAt: row.updatedAt,
      publishedAt: row.publishedAt ?? undefined,
    };
  }

  private rowToTaxonomyNode(row: schema.TaxonomyNodeRow): TaxonomyNode {
    return {
      id: row.id,
      name: row.name,
      path: row.path,
      fullPath: row.fullPath,
      parentId: row.parentId,
      depth: row.depth,
      childCount: row.childCount,
      skillCount: row.skillCount,
      createdBy: row.createdBy,
      creationReasoning: row.creationReasoning ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private rowToPlacement(row: schema.SkillPlacementRow): SkillPlacement {
    return {
      id: row.id,
      skillId: row.skillId,
      taxonomyNodeId: row.taxonomyNodeId,
      isPrimary: row.isPrimary,
      confidence: row.confidence,
      reasoning: row.reasoning,
      placedAt: row.placedAt,
      placedBy: row.placedBy,
    };
  }

  private rowToRelationship(row: schema.SkillRelationshipRow): SkillRelationship {
    return {
      id: row.id,
      sourceSkillId: row.sourceSkillId,
      targetSkillId: row.targetSkillId,
      type: row.type,
      strength: row.strength,
      reasoning: row.reasoning,
      detectedAt: row.detectedAt,
      detectedBy: row.detectedBy,
    };
  }

  private rowToScrapeState(row: schema.ScrapeStateRow): ScrapeState {
    return {
      id: row.id,
      sourceUrl: row.sourceUrl,
      lastScrapedAt: row.lastScrapedAt ?? undefined,
      lastCommitSha: row.lastCommitSha ?? undefined,
      skillCount: row.skillCount,
      status: row.status,
      error: row.error ?? undefined,
    };
  }
}
