/**
 * SQLite storage adapter with full-text search
 */

import * as path from 'path';
import * as fs from 'fs';
import { BaseStorageAdapter } from './base.js';
import type { SqliteDatabase } from './sqlite-driver.js';
import type {
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  SkillFork,
  SkillStatus,
  SkillTaxonomy,
  ExternalSource,
  SkillRelationship,
} from '../types.js';

export interface SQLiteStorageConfig {
  /** Path to SQLite database file */
  dbPath: string;
  /** Enable WAL mode for better performance (default: true) */
  walMode?: boolean;
  /** Enable full-text search (default: true) */
  enableFTS?: boolean;
  /**
   * Milliseconds to wait for a write lock before failing with SQLITE_BUSY
   * (default: 5000). Matters when multiple processes share one DB file.
   * Set to 0 to disable.
   */
  busyTimeoutMs?: number;
}

// Schema version for migrations
const SCHEMA_VERSION = 3;

/**
 * SQLite storage adapter for skill-tree
 */
export class SQLiteStorageAdapter extends BaseStorageAdapter {
  private db: SqliteDatabase | null = null;
  private config: SQLiteStorageConfig;

  constructor(config: SQLiteStorageConfig) {
    super();
    this.config = {
      walMode: true,
      enableFTS: true,
      busyTimeoutMs: 5000,
      ...config,
    };
  }

  async initialize(): Promise<void> {
    // Ensure directory exists
    const dir = path.dirname(this.config.dbPath);
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Open database via the (overridable) driver factory. Drivers are
    // loaded lazily so this class can be imported — and subclassed, e.g.
    // NodeSqliteStorageAdapter — without eagerly pulling in better-sqlite3.
    this.db = await this.openDatabase(this.config.dbPath);

    // Enable WAL mode for better concurrent performance
    if (this.config.walMode) {
      this.db.pragma('journal_mode = WAL');
    }

    // Enable foreign keys
    this.db.pragma('foreign_keys = ON');

    // Wait (rather than immediately erroring with SQLITE_BUSY) when another
    // connection holds a write lock — important when the orchestrator and
    // worker processes share one skills DB file.
    if (this.config.busyTimeoutMs && this.config.busyTimeoutMs > 0) {
      this.db.pragma(`busy_timeout = ${this.config.busyTimeoutMs}`);
    }

    // Create schema
    this.createSchema();

    // Run migrations if needed
    this.runMigrations();

    this.initialized = true;
  }

  /**
   * Open the underlying SQLite database. Defaults to better-sqlite3, loaded
   * lazily so the native addon is only required when this adapter is actually
   * used. Subclasses (e.g. {@link NodeSqliteStorageAdapter}) override this to
   * supply a different, cross-runtime driver.
   */
  protected async openDatabase(dbPath: string): Promise<SqliteDatabase> {
    const { default: Database } = await import('better-sqlite3');
    return new Database(dbPath) as unknown as SqliteDatabase;
  }

  private createSchema(): void {
    const db = this.getDb();

    // Schema version table
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY
      )
    `);

    // Skills table (stores current/latest version of each skill)
    db.exec(`
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL DEFAULT '',
        related TEXT,
        author TEXT NOT NULL,
        tags TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_version TEXT,
        derived_from TEXT,
        source TEXT,
        taxonomy TEXT,
        external_source TEXT
      )
    `);

    // Drop legacy `metrics` column from pre-0.2 installs.
    //
    // Important: the legacy v1 schema declared `metrics TEXT NOT NULL`
    // with no default. If we just leave the column in place on SQLite
    // versions where DROP COLUMN isn't supported, every subsequent
    // INSERT (which now omits `metrics`) would violate that NOT NULL
    // constraint. Robust path:
    //   1. Try DROP COLUMN — works on SQLite >= 3.35.
    //   2. On failure, check via PRAGMA whether the column still exists.
    //      If yes, rebuild the table from a CREATE-NEW + INSERT-FROM-OLD
    //      + DROP-OLD + RENAME inside a transaction.
    try {
      db.exec('ALTER TABLE skills DROP COLUMN metrics');
    } catch {
      const cols = db
        .prepare('PRAGMA table_info(skills)')
        .all() as Array<{ name: string }>;
      if (cols.some((c) => c.name === 'metrics')) {
        this.rebuildSkillsTableWithoutMetrics(db, cols);
      }
      // If metrics column is already absent, the catch was a no-op and
      // we're done.
    }

    // Skill versions table (stores all versions)
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        skill_id TEXT NOT NULL,
        version TEXT NOT NULL,
        skill_data TEXT NOT NULL,
        changelog TEXT NOT NULL,
        created_at TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        UNIQUE(skill_id, version)
      )
    `);

    // Lineage table
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_lineage (
        skill_id TEXT PRIMARY KEY,
        root_id TEXT NOT NULL
      )
    `);

    // Forks table
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_forks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        root_skill_id TEXT NOT NULL,
        forked_skill_id TEXT NOT NULL,
        from_version TEXT NOT NULL,
        reason TEXT NOT NULL,
        forked_at TEXT NOT NULL,
        FOREIGN KEY (root_skill_id) REFERENCES skill_lineage(skill_id)
      )
    `);

    // Create indexes
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_skills_status ON skills(status);
      CREATE INDEX IF NOT EXISTS idx_skills_author ON skills(author);
      CREATE INDEX IF NOT EXISTS idx_skills_updated ON skills(updated_at);
      CREATE INDEX IF NOT EXISTS idx_versions_skill ON skill_versions(skill_id);
    `);

    // Full-text search virtual table (standalone, not tied to skills table)
    if (this.config.enableFTS) {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS skills_fts USING fts5(
          skill_id,
          name,
          description,
          instructions,
          tags
        )
      `);
    }

    // Taxonomy nodes table (for skill classification hierarchy)
    db.exec(`
      CREATE TABLE IF NOT EXISTS taxonomy_nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        parent_id TEXT REFERENCES taxonomy_nodes(id),
        path TEXT NOT NULL,
        skill_count INTEGER DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Skill taxonomy placements (links skills to taxonomy nodes)
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_taxonomy_placements (
        skill_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        is_primary INTEGER DEFAULT 0,
        confidence REAL,
        reasoning TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (skill_id, node_id)
      )
    `);

    // Skill relationships table
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_relationships (
        source_skill_id TEXT NOT NULL,
        target_skill_id TEXT NOT NULL,
        type TEXT NOT NULL,
        confidence REAL NOT NULL,
        reasoning TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (source_skill_id, target_skill_id, type)
      )
    `);

    // External sources tracking table
    db.exec(`
      CREATE TABLE IF NOT EXISTS skill_sources (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        url TEXT,
        last_scraped TEXT,
        etag TEXT,
        skill_count INTEGER DEFAULT 0
      )
    `);

    // Create indexes for new tables
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_taxonomy_parent ON taxonomy_nodes(parent_id);
      CREATE INDEX IF NOT EXISTS idx_taxonomy_path ON taxonomy_nodes(path);
      CREATE INDEX IF NOT EXISTS idx_placements_skill ON skill_taxonomy_placements(skill_id);
      CREATE INDEX IF NOT EXISTS idx_placements_node ON skill_taxonomy_placements(node_id);
      CREATE INDEX IF NOT EXISTS idx_relationships_source ON skill_relationships(source_skill_id);
      CREATE INDEX IF NOT EXISTS idx_relationships_target ON skill_relationships(target_skill_id);
    `);

    // Set initial schema version if not exists
    const version = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
    if (!version) {
      db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(SCHEMA_VERSION);
    }
  }

  private runMigrations(): void {
    const db = this.getDb();
    const row = db.prepare('SELECT version FROM schema_version').get() as { version: number };
    const currentVersion = row?.version || 0;

    // Add migrations here as schema evolves
    if (currentVersion < SCHEMA_VERSION) {
      // Migration to version 2: Add taxonomy and external_source columns
      if (currentVersion < 2) {
        // Add new columns to skills table (if they don't exist)
        try {
          db.exec('ALTER TABLE skills ADD COLUMN taxonomy TEXT');
        } catch {
          // Column already exists
        }
        try {
          db.exec('ALTER TABLE skills ADD COLUMN external_source TEXT');
        } catch {
          // Column already exists
        }
      }

      // Migration to version 3: Replace structured fields with instructions
      if (currentVersion < 3) {
        try {
          db.exec('ALTER TABLE skills ADD COLUMN instructions TEXT NOT NULL DEFAULT \'\'');
        } catch {
          // Column already exists
        }
        try {
          db.exec('ALTER TABLE skills ADD COLUMN related TEXT');
        } catch {
          // Column already exists
        }
        // Migrate existing data: concatenate old fields into instructions
        try {
          db.exec(`
            UPDATE skills SET instructions =
              COALESCE(problem, '') || CHAR(10) || CHAR(10) ||
              COALESCE(solution, '') || CHAR(10) || CHAR(10) ||
              COALESCE(verification, '')
            WHERE instructions = ''
          `);
        } catch {
          // Best-effort migration
        }
        // Rebuild FTS table with new schema
        if (this.config.enableFTS) {
          try {
            db.exec('DROP TABLE IF EXISTS skills_fts');
            db.exec(`
              CREATE VIRTUAL TABLE skills_fts USING fts5(
                skill_id, name, description, instructions, tags
              )
            `);
            // Re-index existing skills
            const rows = db.prepare('SELECT id, name, description, instructions, tags FROM skills').all() as Array<{id: string; name: string; description: string; instructions: string; tags: string}>;
            const insertFts = db.prepare('INSERT INTO skills_fts (skill_id, name, description, instructions, tags) VALUES (?, ?, ?, ?, ?)');
            for (const row of rows) {
              const tags = (() => { try { return JSON.parse(row.tags).join(' '); } catch { return row.tags; } })();
              insertFts.run(row.id, row.name, row.description, row.instructions, tags);
            }
          } catch {
            // FTS rebuild is best-effort
          }
        }
      }

      db.prepare('UPDATE schema_version SET version = ?').run(SCHEMA_VERSION);
    }
  }

  /**
   * Rebuild the `skills` table without the legacy `metrics` column.
   *
   * Used as the fallback path on SQLite < 3.35 where ALTER TABLE DROP
   * COLUMN isn't supported. Uses the standard "table dance" pattern:
   * CREATE NEW → INSERT FROM OLD → DROP OLD → RENAME, inside a single
   * transaction so a partial state can't outlive a crash.
   *
   * The `existingCols` arg is the full PRAGMA table_info output for the
   * legacy table — we use it to figure out which columns to copy. Some
   * legacy installs may have a subset of the current schema's columns
   * (e.g., taxonomy/external_source were added in v2, related in v3),
   * so we only copy columns that exist on both sides.
   */
  private rebuildSkillsTableWithoutMetrics(
    db: SqliteDatabase,
    existingCols: Array<{ name: string }>,
  ): void {
    const NEW_SCHEMA_COLUMNS = [
      'id',
      'version',
      'name',
      'description',
      'instructions',
      'related',
      'author',
      'tags',
      'created_at',
      'updated_at',
      'status',
      'parent_version',
      'derived_from',
      'source',
      'taxonomy',
      'external_source',
    ];
    const sourceNames = new Set(existingCols.map((c) => c.name));
    const copyable = NEW_SCHEMA_COLUMNS.filter((c) => sourceNames.has(c));
    const copyList = copyable.join(', ');

    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE skills_new (
          id TEXT PRIMARY KEY,
          version TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          instructions TEXT NOT NULL DEFAULT '',
          related TEXT,
          author TEXT NOT NULL,
          tags TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          status TEXT NOT NULL,
          parent_version TEXT,
          derived_from TEXT,
          source TEXT,
          taxonomy TEXT,
          external_source TEXT
        )
      `);
      db.exec(
        `INSERT INTO skills_new (${copyList}) SELECT ${copyList} FROM skills`,
      );
      db.exec('DROP TABLE skills');
      db.exec('ALTER TABLE skills_new RENAME TO skills');
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  private getDb(): SqliteDatabase {
    if (!this.db) {
      throw new Error('Database not initialized. Call initialize() first.');
    }
    return this.db;
  }

  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();
    const db = this.getDb();

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO skills (
        id, version, name, description, instructions, related, author, tags,
        created_at, updated_at, status, parent_version, derived_from,
        source, taxonomy, external_source
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);

    stmt.run(
      skill.id,
      skill.version,
      skill.name,
      skill.description,
      skill.instructions,
      skill.related ? JSON.stringify(skill.related) : null,
      skill.author,
      JSON.stringify(skill.tags),
      skill.createdAt.toISOString(),
      skill.updatedAt.toISOString(),
      skill.status,
      skill.parentVersion || null,
      skill.derivedFrom ? JSON.stringify(skill.derivedFrom) : null,
      skill.source ? JSON.stringify(skill.source) : null,
      skill.taxonomy ? JSON.stringify(skill.taxonomy) : null,
      skill.externalSource ? JSON.stringify({
        ...skill.externalSource,
        scrapedAt: skill.externalSource.scrapedAt.toISOString(),
      }) : null
    );

    // Save relationships if present
    if (skill.relationships && skill.relationships.length > 0) {
      await this.saveSkillRelationships(skill.id, skill.relationships);
    }

    // Update FTS index
    if (this.config.enableFTS) {
      this.updateFTSIndex(skill);
    }

    // Save version snapshot
    await this.saveVersionSnapshot(skill);

    // Update lineage
    this.updateLineage(skill);
  }

  private updateFTSIndex(skill: Skill): void {
    const db = this.getDb();

    // Delete existing FTS entry
    db.prepare('DELETE FROM skills_fts WHERE skill_id = ?').run(skill.id);

    // Insert new FTS entry
    const tags = skill.tags.join(' ');

    db.prepare(`
      INSERT INTO skills_fts (skill_id, name, description, instructions, tags)
      VALUES (?, ?, ?, ?, ?)
    `).run(skill.id, skill.name, skill.description, skill.instructions, tags);
  }

  private async saveVersionSnapshot(skill: Skill): Promise<void> {
    const db = this.getDb();

    // Check if this version already exists
    const existing = db.prepare(
      'SELECT id FROM skill_versions WHERE skill_id = ? AND version = ?'
    ).get(skill.id, skill.version);

    if (existing) {
      // Update existing version
      db.prepare(`
        UPDATE skill_versions
        SET skill_data = ?, content_hash = ?
        WHERE skill_id = ? AND version = ?
      `).run(
        JSON.stringify(this.serializeSkill(skill)),
        this.hashSkill(skill),
        skill.id,
        skill.version
      );
    } else {
      // Insert new version
      db.prepare(`
        INSERT INTO skill_versions (skill_id, version, skill_data, changelog, created_at, content_hash)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        skill.id,
        skill.version,
        JSON.stringify(this.serializeSkill(skill)),
        '', // Changelog can be added via separate method
        skill.createdAt.toISOString(),
        this.hashSkill(skill)
      );
    }
  }

  private updateLineage(skill: Skill): void {
    const db = this.getDb();

    // Ensure lineage entry exists
    const existing = db.prepare(
      'SELECT skill_id FROM skill_lineage WHERE skill_id = ?'
    ).get(skill.id);

    if (!existing) {
      db.prepare(
        'INSERT INTO skill_lineage (skill_id, root_id) VALUES (?, ?)'
      ).run(skill.id, skill.id);
    }
  }

  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();
    const db = this.getDb();

    if (version) {
      // Get specific version
      const row = db.prepare(
        'SELECT skill_data FROM skill_versions WHERE skill_id = ? AND version = ?'
      ).get(id, version) as { skill_data: string } | undefined;

      if (!row) return null;
      return this.deserializeSkill(JSON.parse(row.skill_data));
    }

    // Get latest version
    const row = db.prepare('SELECT * FROM skills WHERE id = ?').get(id) as SkillRow | undefined;
    if (!row) return null;

    return this.rowToSkill(row);
  }

  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();
    const db = this.getDb();

    let sql = 'SELECT * FROM skills WHERE 1=1';
    const params: unknown[] = [];

    if (filter?.status && filter.status.length > 0) {
      sql += ` AND status IN (${filter.status.map(() => '?').join(',')})`;
      params.push(...filter.status);
    }

    if (filter?.author) {
      sql += ' AND author = ?';
      params.push(filter.author);
    }

    if (filter?.createdAfter) {
      sql += ' AND created_at >= ?';
      params.push(filter.createdAfter.toISOString());
    }

    if (filter?.createdBefore) {
      sql += ' AND created_at <= ?';
      params.push(filter.createdBefore.toISOString());
    }

    sql += ' ORDER BY updated_at DESC';

    const rows = db.prepare(sql).all(...params) as SkillRow[];
    let skills = rows.map((row) => this.rowToSkill(row));

    // Tag filter needs post-processing due to JSON array
    if (filter?.tags && filter.tags.length > 0) {
      skills = skills.filter((skill) =>
        filter.tags!.some((tag) => skill.tags.includes(tag))
      );
    }

    return skills;
  }

  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();
    const db = this.getDb();

    if (version) {
      // Delete specific version
      const result = db.prepare(
        'DELETE FROM skill_versions WHERE skill_id = ? AND version = ?'
      ).run(id, version);
      return result.changes > 0;
    }

    // Delete all versions and the skill
    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM skill_versions WHERE skill_id = ?').run(id);
      db.prepare('DELETE FROM skill_forks WHERE root_skill_id = ? OR forked_skill_id = ?').run(id, id);
      db.prepare('DELETE FROM skill_lineage WHERE skill_id = ?').run(id);
      // Delete from FTS index
      if (this.config.enableFTS) {
        db.prepare('DELETE FROM skills_fts WHERE skill_id = ?').run(id);
      }
      // Delete taxonomy placements
      db.prepare('DELETE FROM skill_taxonomy_placements WHERE skill_id = ?').run(id);
      // Delete relationships
      db.prepare('DELETE FROM skill_relationships WHERE source_skill_id = ? OR target_skill_id = ?').run(id, id);
      const result = db.prepare('DELETE FROM skills WHERE id = ?').run(id);
      return result.changes > 0;
    });

    return transaction();
  }

  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT skill_id, version, skill_data, changelog, created_at, content_hash
      FROM skill_versions
      WHERE skill_id = ?
      ORDER BY created_at ASC
    `).all(skillId) as VersionRow[];

    return rows.map((row) => ({
      skillId: row.skill_id,
      version: row.version,
      skill: this.deserializeSkill(JSON.parse(row.skill_data)),
      changelog: row.changelog,
      createdAt: new Date(row.created_at),
      contentHash: row.content_hash,
    }));
  }

  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();
    const db = this.getDb();

    const lineageRow = db.prepare(
      'SELECT * FROM skill_lineage WHERE skill_id = ?'
    ).get(skillId) as { skill_id: string; root_id: string } | undefined;

    if (!lineageRow) return null;

    const versions = await this.getVersionHistory(skillId);

    const forkRows = db.prepare(`
      SELECT forked_skill_id, from_version, reason, forked_at
      FROM skill_forks
      WHERE root_skill_id = ?
    `).all(skillId) as ForkRow[];

    const forks: SkillFork[] = forkRows.map((row) => ({
      forkedSkillId: row.forked_skill_id,
      fromVersion: row.from_version,
      reason: row.reason,
      forkedAt: new Date(row.forked_at),
    }));

    return {
      rootId: lineageRow.root_id,
      versions,
      forks,
    };
  }

  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    const db = this.getDb();

    if (this.config.enableFTS) {
      // Use FTS5 for search
      const rows = db.prepare(`
        SELECT s.* FROM skills s
        JOIN skills_fts fts ON s.id = fts.skill_id
        WHERE skills_fts MATCH ?
        ORDER BY rank
      `).all(query) as SkillRow[];

      return rows.map((row) => this.rowToSkill(row));
    }

    // Fallback to basic text search
    const allSkills = await this.listSkills();
    return this.textSearch(allSkills, query);
  }

  /**
   * Add a fork record
   */
  async addFork(
    rootSkillId: string,
    forkedSkillId: string,
    fromVersion: string,
    reason: string
  ): Promise<void> {
    this.ensureInitialized();
    const db = this.getDb();

    db.prepare(`
      INSERT INTO skill_forks (root_skill_id, forked_skill_id, from_version, reason, forked_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(rootSkillId, forkedSkillId, fromVersion, reason, new Date().toISOString());
  }

  /**
   * Update changelog for a version
   */
  async updateChangelog(skillId: string, version: string, changelog: string): Promise<void> {
    this.ensureInitialized();
    const db = this.getDb();

    db.prepare(`
      UPDATE skill_versions SET changelog = ? WHERE skill_id = ? AND version = ?
    `).run(changelog, skillId, version);
  }

  /**
   * Get skills by tag
   */
  async getSkillsByTag(tag: string): Promise<Skill[]> {
    return this.listSkills({ tags: [tag] });
  }

  /**
   * Get all tags with counts
   */
  async getTagCounts(): Promise<Map<string, number>> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare('SELECT tags FROM skills').all() as { tags: string }[];
    const counts = new Map<string, number>();

    for (const row of rows) {
      const tags = JSON.parse(row.tags) as string[];
      for (const tag of tags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }

    return counts;
  }

  /**
   * Get skill count by status
   */
  async getStatusCounts(): Promise<Map<SkillStatus, number>> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT status, COUNT(*) as count FROM skills GROUP BY status
    `).all() as { status: SkillStatus; count: number }[];

    const counts = new Map<SkillStatus, number>();
    for (const row of rows) {
      counts.set(row.status, row.count);
    }

    return counts;
  }

  /**
   * Close the database connection
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.initialized = false;
    }
  }

  /**
   * Export all skills for backup
   */
  async exportAll(): Promise<Skill[]> {
    return this.listSkills();
  }

  /**
   * Import skills from backup
   */
  async importSkills(skills: Skill[]): Promise<{ imported: number; failed: number }> {
    let imported = 0;
    let failed = 0;

    for (const skill of skills) {
      try {
        await this.saveSkill(skill);
        imported++;
      } catch {
        failed++;
      }
    }

    return { imported, failed };
  }

  // =========================================================================
  // TAXONOMY METHODS
  // =========================================================================

  /**
   * Get or create a taxonomy node
   */
  async ensureTaxonomyNode(path: string[]): Promise<string> {
    this.ensureInitialized();
    const db = this.getDb();

    const pathStr = path.join('/');
    const existing = db.prepare('SELECT id FROM taxonomy_nodes WHERE path = ?').get(pathStr) as { id: string } | undefined;

    if (existing) return existing.id;

    // Create the node
    const id = `node-${pathStr.replace(/\//g, '-').toLowerCase()}`;
    const name = path[path.length - 1] || 'Root';
    const parentPath = path.slice(0, -1);
    let parentId: string | null = null;

    if (parentPath.length > 0) {
      parentId = await this.ensureTaxonomyNode(parentPath);
    }

    db.prepare(`
      INSERT INTO taxonomy_nodes (id, name, parent_id, path, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, name, parentId, pathStr, new Date().toISOString());

    return id;
  }

  /**
   * Place a skill in the taxonomy
   */
  async placeInTaxonomy(
    skillId: string,
    taxonomy: SkillTaxonomy
  ): Promise<void> {
    this.ensureInitialized();
    const db = this.getDb();

    // Ensure primary node exists and create placement
    const primaryNodeId = await this.ensureTaxonomyNode(taxonomy.primaryPath);

    db.prepare(`
      INSERT OR REPLACE INTO skill_taxonomy_placements
      (skill_id, node_id, is_primary, confidence, created_at)
      VALUES (?, ?, 1, ?, ?)
    `).run(skillId, primaryNodeId, taxonomy.confidence || null, new Date().toISOString());

    // Update skill count
    db.prepare('UPDATE taxonomy_nodes SET skill_count = skill_count + 1 WHERE id = ?').run(primaryNodeId);

    // Handle secondary paths
    if (taxonomy.secondaryPaths) {
      for (const secondaryPath of taxonomy.secondaryPaths) {
        const secondaryNodeId = await this.ensureTaxonomyNode(secondaryPath);
        db.prepare(`
          INSERT OR IGNORE INTO skill_taxonomy_placements
          (skill_id, node_id, is_primary, created_at)
          VALUES (?, ?, 0, ?)
        `).run(skillId, secondaryNodeId, new Date().toISOString());
      }
    }
  }

  /**
   * Get taxonomy tree
   */
  async getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyTreeNode[]> {
    this.ensureInitialized();
    const db = this.getDb();

    let sql = 'SELECT * FROM taxonomy_nodes';
    const params: string[] = [];

    if (rootPath && rootPath.length > 0) {
      const pathPrefix = rootPath.join('/');
      sql += ' WHERE path LIKE ? OR path = ?';
      params.push(`${pathPrefix}/%`, pathPrefix);
    }

    sql += ' ORDER BY path';

    const rows = db.prepare(sql).all(...params) as TaxonomyNodeRow[];

    // Build tree structure
    const nodeMap = new Map<string, TaxonomyTreeNode>();
    const roots: TaxonomyTreeNode[] = [];

    for (const row of rows) {
      const node: TaxonomyTreeNode = {
        id: row.id,
        name: row.name,
        path: row.path.split('/'),
        skillCount: row.skill_count,
        children: [],
      };
      nodeMap.set(row.id, node);

      if (row.parent_id && nodeMap.has(row.parent_id)) {
        nodeMap.get(row.parent_id)!.children.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  /**
   * Get skills in a taxonomy node
   */
  async getSkillsInTaxonomyNode(nodeId: string): Promise<Skill[]> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT s.* FROM skills s
      JOIN skill_taxonomy_placements p ON s.id = p.skill_id
      WHERE p.node_id = ?
    `).all(nodeId) as SkillRow[];

    return rows.map(row => this.rowToSkill(row));
  }

  // =========================================================================
  // RELATIONSHIP METHODS
  // =========================================================================

  /**
   * Save skill relationships
   */
  private async saveSkillRelationships(skillId: string, relationships: SkillRelationship[]): Promise<void> {
    const db = this.getDb();

    // Clear existing relationships for this skill
    db.prepare('DELETE FROM skill_relationships WHERE source_skill_id = ?').run(skillId);

    // Insert new relationships
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO skill_relationships
      (source_skill_id, target_skill_id, type, confidence, reasoning, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const rel of relationships) {
      stmt.run(
        skillId,
        rel.targetSkillId,
        rel.type,
        rel.confidence,
        rel.reasoning || null,
        new Date().toISOString()
      );
    }
  }

  /**
   * Add a relationship between skills
   */
  async addRelationship(
    sourceSkillId: string,
    targetSkillId: string,
    type: SkillRelationship['type'],
    confidence: number,
    reasoning?: string
  ): Promise<void> {
    this.ensureInitialized();
    const db = this.getDb();

    db.prepare(`
      INSERT OR REPLACE INTO skill_relationships
      (source_skill_id, target_skill_id, type, confidence, reasoning, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(sourceSkillId, targetSkillId, type, confidence, reasoning || null, new Date().toISOString());
  }

  /**
   * Get relationships for a skill
   */
  async getRelationships(skillId: string): Promise<SkillRelationship[]> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT target_skill_id, type, confidence, reasoning
      FROM skill_relationships
      WHERE source_skill_id = ?
    `).all(skillId) as RelationshipRow[];

    return rows.map(row => ({
      targetSkillId: row.target_skill_id,
      type: row.type as SkillRelationship['type'],
      confidence: row.confidence,
      reasoning: row.reasoning || undefined,
    }));
  }

  /**
   * Get skills that depend on a given skill
   */
  async getDependentSkills(skillId: string): Promise<Skill[]> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT s.* FROM skills s
      JOIN skill_relationships r ON s.id = r.source_skill_id
      WHERE r.target_skill_id = ? AND r.type = 'depends_on'
    `).all(skillId) as SkillRow[];

    return rows.map(row => this.rowToSkill(row));
  }

  /**
   * Get related skills (any relationship type)
   */
  async getRelatedSkills(skillId: string): Promise<Array<{ skill: Skill; relationship: SkillRelationship }>> {
    this.ensureInitialized();
    const db = this.getDb();

    const rows = db.prepare(`
      SELECT s.*, r.type, r.confidence, r.reasoning
      FROM skills s
      JOIN skill_relationships r ON s.id = r.target_skill_id
      WHERE r.source_skill_id = ?
    `).all(skillId) as (SkillRow & { type: string; confidence: number; reasoning: string | null })[];

    return rows.map(row => ({
      skill: this.rowToSkill(row),
      relationship: {
        targetSkillId: row.id,
        type: row.type as SkillRelationship['type'],
        confidence: row.confidence,
        reasoning: row.reasoning || undefined,
      },
    }));
  }

  // =========================================================================
  // HELPER METHODS
  // =========================================================================

  private rowToSkill(row: SkillRow): Skill {
    const externalSource = row.external_source ? JSON.parse(row.external_source) : undefined;

    return {
      id: row.id,
      version: row.version,
      name: row.name,
      description: row.description,
      instructions: row.instructions,
      related: row.related ? JSON.parse(row.related) : undefined,
      author: row.author,
      tags: JSON.parse(row.tags),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      status: row.status as SkillStatus,
      parentVersion: row.parent_version || undefined,
      derivedFrom: row.derived_from ? JSON.parse(row.derived_from) : undefined,
      source: row.source ? JSON.parse(row.source) : undefined,
      taxonomy: row.taxonomy ? JSON.parse(row.taxonomy) : undefined,
      externalSource: externalSource ? {
        ...externalSource,
        scrapedAt: new Date(externalSource.scrapedAt),
      } : undefined,
    };
  }

  private serializeSkill(skill: Skill): Record<string, unknown> {
    return {
      ...skill,
      createdAt: skill.createdAt.toISOString(),
      updatedAt: skill.updatedAt.toISOString(),
      source: skill.source
        ? {
            ...skill.source,
            importedAt: skill.source.importedAt.toISOString(),
          }
        : undefined,
    };
  }

  private deserializeSkill(data: Record<string, unknown>): Skill {
    return {
      ...data,
      createdAt: new Date(data.createdAt as string),
      updatedAt: new Date(data.updatedAt as string),
      source: data.source
        ? {
            ...(data.source as Record<string, unknown>),
            importedAt: new Date((data.source as Record<string, unknown>).importedAt as string),
          }
        : undefined,
    } as Skill;
  }

  private hashSkill(skill: Skill): string {
    const content = JSON.stringify({
      instructions: skill.instructions,
    });
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(16);
  }
}

// Type definitions for database rows
interface SkillRow {
  id: string;
  version: string;
  name: string;
  description: string;
  instructions: string;
  related: string | null;
  author: string;
  tags: string;
  created_at: string;
  updated_at: string;
  status: string;
  parent_version: string | null;
  derived_from: string | null;
  source: string | null;
  taxonomy: string | null;
  external_source: string | null;
}

interface VersionRow {
  skill_id: string;
  version: string;
  skill_data: string;
  changelog: string;
  created_at: string;
  content_hash: string;
}

interface ForkRow {
  forked_skill_id: string;
  from_version: string;
  reason: string;
  forked_at: string;
}

interface TaxonomyNodeRow {
  id: string;
  name: string;
  description: string | null;
  parent_id: string | null;
  path: string;
  skill_count: number;
  created_at: string;
}

interface RelationshipRow {
  target_skill_id: string;
  type: string;
  confidence: number;
  reasoning: string | null;
}

/**
 * Taxonomy tree node (for API responses)
 */
export interface TaxonomyTreeNode {
  id: string;
  name: string;
  path: string[];
  skillCount: number;
  children: TaxonomyTreeNode[];
}
