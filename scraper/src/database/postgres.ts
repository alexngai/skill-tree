/**
 * PostgreSQL database adapter with pgvector support
 */

import type { Pool } from 'pg';
import { v4 as uuid } from 'uuid';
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

export interface PostgresConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  maxConnections?: number;
}

export class PostgresAdapter implements DatabaseAdapter {
  private pool: Pool | null = null;

  constructor(private readonly config: PostgresConfig) {}

  async connect(): Promise<void> {
    let pg: typeof import('pg');
    try {
      pg = await import('pg');
    } catch (cause) {
      throw new Error(
        'PostgreSQL support requires the optional "pg" package. Install it with "npm install pg".',
        { cause }
      );
    }

    this.pool = new pg.Pool({
      host: this.config.host,
      port: this.config.port,
      database: this.config.database,
      user: this.config.user,
      password: this.config.password,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      max: this.config.maxConnections || 10,
    });

    // Test connection
    const client = await this.pool.connect();
    client.release();
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  private getPool(): Pool {
    if (!this.pool) throw new Error('Database not connected');
    return this.pool;
  }

  async migrate(): Promise<void> {
    const pool = this.getPool();

    // Enable pgvector extension
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector`);

    // Create tables
    await pool.query(`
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
        metadata JSONB,
        status TEXT NOT NULL DEFAULT 'raw' CHECK(status IN ('raw', 'indexed', 'failed')),
        indexed_at TIMESTAMPTZ,
        indexing_error TEXT,
        primary_path JSONB,
        secondary_paths JSONB,
        confidence REAL,
        classification_reasoning TEXT,
        tags JSONB,
        embedding vector(1536),
        scraped_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        published_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS skills_status_idx ON skills(status);
      CREATE INDEX IF NOT EXISTS skills_author_idx ON skills(author);
      CREATE INDEX IF NOT EXISTS skills_source_repo_idx ON skills(source_repo);
      CREATE INDEX IF NOT EXISTS skills_embedding_idx ON skills
        USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

      CREATE TABLE IF NOT EXISTS taxonomy_nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path JSONB NOT NULL,
        full_path TEXT NOT NULL UNIQUE,
        parent_id TEXT REFERENCES taxonomy_nodes(id),
        depth INTEGER NOT NULL,
        child_count INTEGER NOT NULL DEFAULT 0,
        skill_count INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL CHECK(created_by IN ('ai', 'manual')),
        creation_reasoning TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE INDEX IF NOT EXISTS taxonomy_nodes_parent_idx ON taxonomy_nodes(parent_id);
      CREATE INDEX IF NOT EXISTS taxonomy_nodes_depth_idx ON taxonomy_nodes(depth);

      CREATE TABLE IF NOT EXISTS skill_placements (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
        taxonomy_node_id TEXT NOT NULL REFERENCES taxonomy_nodes(id) ON DELETE CASCADE,
        is_primary BOOLEAN NOT NULL,
        confidence REAL NOT NULL,
        reasoning TEXT NOT NULL,
        placed_at TIMESTAMPTZ NOT NULL,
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
        detected_at TIMESTAMPTZ NOT NULL,
        detected_by TEXT NOT NULL CHECK(detected_by IN ('ai', 'manual'))
      );

      CREATE INDEX IF NOT EXISTS skill_relationships_source_idx ON skill_relationships(source_skill_id);
      CREATE INDEX IF NOT EXISTS skill_relationships_target_idx ON skill_relationships(target_skill_id);

      CREATE TABLE IF NOT EXISTS scrape_state (
        id TEXT PRIMARY KEY,
        source_url TEXT NOT NULL UNIQUE,
        last_scraped_at TIMESTAMPTZ,
        last_commit_sha TEXT,
        skill_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK(status IN ('pending', 'in_progress', 'completed', 'failed')),
        error TEXT
      );
    `);
  }

  // Skills
  async insertSkill(skill: RawSkill): Promise<string> {
    const pool = this.getPool();
    const id = skill.id || uuid();
    const now = new Date();

    await pool.query(
      `INSERT INTO skills (
        id, slug, name, display_name, source_repo, source_path, source_url, author,
        description, content, version, homepage, metadata, status, indexed_at,
        indexing_error, scraped_at, updated_at, published_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        id,
        skill.slug,
        skill.name,
        skill.displayName,
        skill.sourceRepo,
        skill.sourcePath,
        skill.sourceUrl,
        skill.author,
        skill.description,
        skill.content,
        skill.version,
        skill.homepage,
        skill.metadata ? JSON.stringify(skill.metadata) : null,
        skill.status,
        skill.indexedAt,
        skill.indexingError,
        skill.scrapedAt || now,
        skill.updatedAt || now,
        skill.publishedAt,
      ]
    );

    return id;
  }

  async getSkill(id: string): Promise<RawSkill | null> {
    const pool = this.getPool();
    const result = await pool.query('SELECT * FROM skills WHERE id = $1', [id]);
    return result.rows[0] ? this.rowToSkill(result.rows[0]) : null;
  }

  async getSkillBySlug(slug: string): Promise<RawSkill | null> {
    const pool = this.getPool();
    const result = await pool.query('SELECT * FROM skills WHERE slug = $1', [slug]);
    return result.rows[0] ? this.rowToSkill(result.rows[0]) : null;
  }

  async listSkills(filter?: SkillFilter): Promise<RawSkill[]> {
    const pool = this.getPool();
    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filter?.status?.length) {
      conditions.push(`status = ANY($${paramIndex})`);
      params.push(filter.status);
      paramIndex++;
    }

    if (filter?.author) {
      conditions.push(`author = $${paramIndex}`);
      params.push(filter.author);
      paramIndex++;
    }

    if (filter?.sourceRepo) {
      conditions.push(`source_repo = $${paramIndex}`);
      params.push(filter.sourceRepo);
      paramIndex++;
    }

    let query = 'SELECT * FROM skills';
    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY scraped_at DESC';

    if (filter?.limit) {
      query += ` LIMIT $${paramIndex}`;
      params.push(filter.limit);
      paramIndex++;
    }

    if (filter?.offset) {
      query += ` OFFSET $${paramIndex}`;
      params.push(filter.offset);
    }

    const result = await pool.query(query, params);
    return result.rows.map((row) => this.rowToSkill(row));
  }

  async updateSkill(id: string, updates: Partial<RawSkill>): Promise<void> {
    const pool = this.getPool();
    const now = new Date();

    const setClauses: string[] = ['updated_at = $2'];
    const params: unknown[] = [id, now];
    let paramIndex = 3;

    const fieldMap: Record<string, string> = {
      slug: 'slug',
      name: 'name',
      displayName: 'display_name',
      description: 'description',
      content: 'content',
      version: 'version',
      status: 'status',
      indexedAt: 'indexed_at',
      indexingError: 'indexing_error',
      primaryPath: 'primary_path',
      secondaryPaths: 'secondary_paths',
      confidence: 'confidence',
      classificationReasoning: 'classification_reasoning',
      tags: 'tags',
    };

    for (const [key, column] of Object.entries(fieldMap)) {
      if (key in updates) {
        const value = (updates as Record<string, unknown>)[key];
        setClauses.push(`${column} = $${paramIndex}`);
        params.push(
          ['primaryPath', 'secondaryPaths', 'tags', 'metadata'].includes(key)
            ? JSON.stringify(value)
            : value
        );
        paramIndex++;
      }
    }

    await pool.query(
      `UPDATE skills SET ${setClauses.join(', ')} WHERE id = $1`,
      params
    );
  }

  async deleteSkill(id: string): Promise<boolean> {
    const pool = this.getPool();
    const result = await pool.query('DELETE FROM skills WHERE id = $1', [id]);
    return (result.rowCount ?? 0) > 0;
  }

  async skillExists(slug: string): Promise<boolean> {
    const pool = this.getPool();
    const result = await pool.query(
      'SELECT 1 FROM skills WHERE slug = $1 LIMIT 1',
      [slug]
    );
    return result.rows.length > 0;
  }

  /**
   * Update skill embedding for vector search
   */
  async updateSkillEmbedding(id: string, embedding: number[]): Promise<void> {
    const pool = this.getPool();
    const embeddingStr = `[${embedding.join(',')}]`;
    await pool.query('UPDATE skills SET embedding = $1 WHERE id = $2', [
      embeddingStr,
      id,
    ]);
  }

  /**
   * Semantic search using vector similarity
   */
  async semanticSearch(
    embedding: number[],
    limit = 10,
    threshold = 0.7
  ): Promise<SkillSearchResult[]> {
    const pool = this.getPool();
    const embeddingStr = `[${embedding.join(',')}]`;

    const result = await pool.query(
      `SELECT *, 1 - (embedding <=> $1) as similarity
       FROM skills
       WHERE embedding IS NOT NULL
         AND 1 - (embedding <=> $1) > $2
       ORDER BY embedding <=> $1
       LIMIT $3`,
      [embeddingStr, threshold, limit]
    );

    return result.rows.map((row) => ({
      skill: this.rowToSkill(row),
      score: row.similarity,
    }));
  }

  // Taxonomy
  async insertTaxonomyNode(node: Omit<TaxonomyNode, 'id'>): Promise<string> {
    const pool = this.getPool();
    const id = uuid();
    const now = new Date();

    await pool.query(
      `INSERT INTO taxonomy_nodes (
        id, name, path, full_path, parent_id, depth, child_count, skill_count,
        created_by, creation_reasoning, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        node.name,
        JSON.stringify(node.path),
        node.fullPath,
        node.parentId,
        node.depth,
        node.childCount,
        node.skillCount,
        node.createdBy,
        node.creationReasoning,
        node.createdAt || now,
        node.updatedAt || now,
      ]
    );

    return id;
  }

  async getTaxonomyNode(id: string): Promise<TaxonomyNode | null> {
    const pool = this.getPool();
    const result = await pool.query(
      'SELECT * FROM taxonomy_nodes WHERE id = $1',
      [id]
    );
    return result.rows[0] ? this.rowToTaxonomyNode(result.rows[0]) : null;
  }

  async getTaxonomyNodeByPath(path: string[]): Promise<TaxonomyNode | null> {
    const pool = this.getPool();
    const fullPath = path.join('/');
    const result = await pool.query(
      'SELECT * FROM taxonomy_nodes WHERE full_path = $1',
      [fullPath]
    );
    return result.rows[0] ? this.rowToTaxonomyNode(result.rows[0]) : null;
  }

  async getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyTree> {
    const pool = this.getPool();

    let query = 'SELECT * FROM taxonomy_nodes';
    const params: unknown[] = [];

    if (rootPath?.length) {
      const fullPath = rootPath.join('/');
      query += ` WHERE full_path = $1 OR full_path LIKE $2`;
      params.push(fullPath, `${fullPath}/%`);
    }

    query += ' ORDER BY depth';

    const result = await pool.query(query, params);
    const nodes = result.rows.map((row) => this.rowToTaxonomyNode(row));

    // Build tree structure
    const nodeMap = new Map<string, TaxonomyTree>();

    for (const node of nodes) {
      nodeMap.set(node.id, { node, children: [] });
    }

    const roots: TaxonomyTree[] = [];
    for (const tree of nodeMap.values()) {
      if (tree.node.parentId && nodeMap.has(tree.node.parentId)) {
        nodeMap.get(tree.node.parentId)!.children.push(tree);
      } else {
        roots.push(tree);
      }
    }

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
    const pool = this.getPool();
    let query = 'SELECT * FROM taxonomy_nodes';
    const params: unknown[] = [];

    if (parentId === null) {
      query += ' WHERE parent_id IS NULL';
    } else if (parentId) {
      query += ' WHERE parent_id = $1';
      params.push(parentId);
    }

    query += ' ORDER BY name';

    const result = await pool.query(query, params);
    return result.rows.map((row) => this.rowToTaxonomyNode(row));
  }

  async updateTaxonomyNode(
    id: string,
    updates: Partial<TaxonomyNode>
  ): Promise<void> {
    const pool = this.getPool();
    const now = new Date();

    const setClauses: string[] = ['updated_at = $2'];
    const params: unknown[] = [id, now];
    let paramIndex = 3;

    if ('childCount' in updates) {
      setClauses.push(`child_count = $${paramIndex}`);
      params.push(updates.childCount);
      paramIndex++;
    }

    if ('skillCount' in updates) {
      setClauses.push(`skill_count = $${paramIndex}`);
      params.push(updates.skillCount);
      paramIndex++;
    }

    await pool.query(
      `UPDATE taxonomy_nodes SET ${setClauses.join(', ')} WHERE id = $1`,
      params
    );
  }

  async deleteTaxonomyNode(id: string): Promise<boolean> {
    const pool = this.getPool();
    const result = await pool.query('DELETE FROM taxonomy_nodes WHERE id = $1', [
      id,
    ]);
    return (result.rowCount ?? 0) > 0;
  }

  // Placements
  async placeSkill(placement: Omit<SkillPlacement, 'id'>): Promise<string> {
    const pool = this.getPool();
    const id = uuid();

    await pool.query(
      `INSERT INTO skill_placements (
        id, skill_id, taxonomy_node_id, is_primary, confidence, reasoning,
        placed_at, placed_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        placement.skillId,
        placement.taxonomyNodeId,
        placement.isPrimary,
        placement.confidence,
        placement.reasoning,
        placement.placedAt,
        placement.placedBy,
      ]
    );

    return id;
  }

  async getSkillPlacements(skillId: string): Promise<SkillPlacement[]> {
    const pool = this.getPool();
    const result = await pool.query(
      'SELECT * FROM skill_placements WHERE skill_id = $1',
      [skillId]
    );
    return result.rows.map((row) => this.rowToPlacement(row));
  }

  async getSkillsInNode(nodeId: string): Promise<RawSkill[]> {
    const pool = this.getPool();
    const result = await pool.query(
      `SELECT s.* FROM skills s
       INNER JOIN skill_placements p ON s.id = p.skill_id
       WHERE p.taxonomy_node_id = $1`,
      [nodeId]
    );
    return result.rows.map((row) => this.rowToSkill(row));
  }

  async removePlacement(placementId: string): Promise<boolean> {
    const pool = this.getPool();
    const result = await pool.query(
      'DELETE FROM skill_placements WHERE id = $1',
      [placementId]
    );
    return (result.rowCount ?? 0) > 0;
  }

  async clearSkillPlacements(skillId: string): Promise<void> {
    const pool = this.getPool();
    await pool.query('DELETE FROM skill_placements WHERE skill_id = $1', [
      skillId,
    ]);
  }

  // Relationships
  async addRelationship(rel: Omit<SkillRelationship, 'id'>): Promise<string> {
    const pool = this.getPool();
    const id = uuid();

    await pool.query(
      `INSERT INTO skill_relationships (
        id, source_skill_id, target_skill_id, type, strength, reasoning,
        detected_at, detected_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        rel.sourceSkillId,
        rel.targetSkillId,
        rel.type,
        rel.strength,
        rel.reasoning,
        rel.detectedAt,
        rel.detectedBy,
      ]
    );

    return id;
  }

  async getSkillRelationships(skillId: string): Promise<SkillRelationship[]> {
    const pool = this.getPool();
    const result = await pool.query(
      `SELECT * FROM skill_relationships
       WHERE source_skill_id = $1 OR target_skill_id = $1`,
      [skillId]
    );
    return result.rows.map((row) => this.rowToRelationship(row));
  }

  async removeRelationship(id: string): Promise<boolean> {
    const pool = this.getPool();
    const result = await pool.query(
      'DELETE FROM skill_relationships WHERE id = $1',
      [id]
    );
    return (result.rowCount ?? 0) > 0;
  }

  // Scrape state
  async getScrapeState(sourceUrl: string): Promise<ScrapeState | null> {
    const pool = this.getPool();
    const result = await pool.query(
      'SELECT * FROM scrape_state WHERE source_url = $1',
      [sourceUrl]
    );
    return result.rows[0] ? this.rowToScrapeState(result.rows[0]) : null;
  }

  async upsertScrapeState(state: Omit<ScrapeState, 'id'>): Promise<string> {
    const pool = this.getPool();
    const id = uuid();

    await pool.query(
      `INSERT INTO scrape_state (
        id, source_url, last_scraped_at, last_commit_sha, skill_count, status, error
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (source_url) DO UPDATE SET
        last_scraped_at = EXCLUDED.last_scraped_at,
        last_commit_sha = EXCLUDED.last_commit_sha,
        skill_count = EXCLUDED.skill_count,
        status = EXCLUDED.status,
        error = EXCLUDED.error`,
      [
        id,
        state.sourceUrl,
        state.lastScrapedAt,
        state.lastCommitSha,
        state.skillCount,
        state.status,
        state.error,
      ]
    );

    return id;
  }

  // Search
  async searchSkills(query: string, limit = 20): Promise<SkillSearchResult[]> {
    const pool = this.getPool();
    const searchTerm = `%${query}%`;

    const result = await pool.query(
      `SELECT * FROM skills
       WHERE name ILIKE $1 OR description ILIKE $1 OR content ILIKE $1
       LIMIT $2`,
      [searchTerm, limit]
    );

    return result.rows.map((row) => ({
      skill: this.rowToSkill(row),
      score: 1,
    }));
  }

  // Statistics
  async getStats(): Promise<DatabaseStats> {
    const pool = this.getPool();

    const [skillStats] = (
      await pool.query(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'indexed' THEN 1 ELSE 0 END) as indexed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN status = 'raw' THEN 1 ELSE 0 END) as raw
      FROM skills
    `)
    ).rows;

    const [taxonomyCount] = (
      await pool.query('SELECT COUNT(*) as count FROM taxonomy_nodes')
    ).rows;

    const [placementCount] = (
      await pool.query('SELECT COUNT(*) as count FROM skill_placements')
    ).rows;

    const [relationshipCount] = (
      await pool.query('SELECT COUNT(*) as count FROM skill_relationships')
    ).rows;

    const [sourceCount] = (
      await pool.query('SELECT COUNT(*) as count FROM scrape_state')
    ).rows;

    return {
      totalSkills: parseInt(skillStats?.total || '0', 10),
      indexedSkills: parseInt(skillStats?.indexed || '0', 10),
      failedSkills: parseInt(skillStats?.failed || '0', 10),
      rawSkills: parseInt(skillStats?.raw || '0', 10),
      taxonomyNodes: parseInt(taxonomyCount?.count || '0', 10),
      placements: parseInt(placementCount?.count || '0', 10),
      relationships: parseInt(relationshipCount?.count || '0', 10),
      sources: parseInt(sourceCount?.count || '0', 10),
    };
  }

  // Row converters - using bracket notation for Record<string, unknown> access
  private rowToSkill(row: Record<string, unknown>): RawSkill {
    return {
      id: String(row['id']),
      slug: String(row['slug']),
      name: String(row['name']),
      displayName: row['display_name'] ? String(row['display_name']) : undefined,
      sourceRepo: String(row['source_repo']),
      sourcePath: String(row['source_path']),
      sourceUrl: String(row['source_url']),
      author: String(row['author']),
      description: String(row['description']),
      content: String(row['content']),
      version: String(row['version']),
      homepage: row['homepage'] ? String(row['homepage']) : undefined,
      metadata: row['metadata'] as Record<string, unknown> | undefined,
      status: row['status'] as 'raw' | 'indexed' | 'failed',
      indexedAt: row['indexed_at'] ? new Date(row['indexed_at'] as string) : undefined,
      indexingError: row['indexing_error']
        ? String(row['indexing_error'])
        : undefined,
      scrapedAt: new Date(row['scraped_at'] as string),
      updatedAt: new Date(row['updated_at'] as string),
      publishedAt: row['published_at']
        ? new Date(row['published_at'] as string)
        : undefined,
    };
  }

  private rowToTaxonomyNode(row: Record<string, unknown>): TaxonomyNode {
    return {
      id: String(row['id']),
      name: String(row['name']),
      path: row['path'] as string[],
      fullPath: String(row['full_path']),
      parentId: row['parent_id'] ? String(row['parent_id']) : null,
      depth: Number(row['depth']),
      childCount: Number(row['child_count']),
      skillCount: Number(row['skill_count']),
      createdBy: row['created_by'] as 'ai' | 'manual',
      creationReasoning: row['creation_reasoning']
        ? String(row['creation_reasoning'])
        : undefined,
      createdAt: new Date(row['created_at'] as string),
      updatedAt: new Date(row['updated_at'] as string),
    };
  }

  private rowToPlacement(row: Record<string, unknown>): SkillPlacement {
    return {
      id: String(row['id']),
      skillId: String(row['skill_id']),
      taxonomyNodeId: String(row['taxonomy_node_id']),
      isPrimary: Boolean(row['is_primary']),
      confidence: Number(row['confidence']),
      reasoning: String(row['reasoning']),
      placedAt: new Date(row['placed_at'] as string),
      placedBy: row['placed_by'] as 'ai' | 'manual',
    };
  }

  private rowToRelationship(row: Record<string, unknown>): SkillRelationship {
    return {
      id: String(row['id']),
      sourceSkillId: String(row['source_skill_id']),
      targetSkillId: String(row['target_skill_id']),
      type: row['type'] as 'depends_on' | 'extends' | 'alternative' | 'related',
      strength: Number(row['strength']),
      reasoning: String(row['reasoning']),
      detectedAt: new Date(row['detected_at'] as string),
      detectedBy: row['detected_by'] as 'ai' | 'manual',
    };
  }

  private rowToScrapeState(row: Record<string, unknown>): ScrapeState {
    return {
      id: String(row['id']),
      sourceUrl: String(row['source_url']),
      lastScrapedAt: row['last_scraped_at']
        ? new Date(row['last_scraped_at'] as string)
        : undefined,
      lastCommitSha: row['last_commit_sha']
        ? String(row['last_commit_sha'])
        : undefined,
      skillCount: Number(row['skill_count']),
      status: row['status'] as 'pending' | 'in_progress' | 'completed' | 'failed',
      error: row['error'] ? String(row['error']) : undefined,
    };
  }
}
