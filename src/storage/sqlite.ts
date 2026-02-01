/**
 * SQLite storage adapter with full-text search
 */

import Database, { type Database as DatabaseType } from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';
import { BaseStorageAdapter } from './base.js';
import type {
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  SkillFork,
  SkillStatus,
} from '../types.js';

export interface SQLiteStorageConfig {
  /** Path to SQLite database file */
  dbPath: string;
  /** Enable WAL mode for better performance (default: true) */
  walMode?: boolean;
  /** Enable full-text search (default: true) */
  enableFTS?: boolean;
}

// Schema version for migrations
const SCHEMA_VERSION = 1;

/**
 * SQLite storage adapter for skill-tree
 */
export class SQLiteStorageAdapter extends BaseStorageAdapter {
  private db: DatabaseType | null = null;
  private config: SQLiteStorageConfig;

  constructor(config: SQLiteStorageConfig) {
    super();
    this.config = {
      walMode: true,
      enableFTS: true,
      ...config,
    };
  }

  async initialize(): Promise<void> {
    // Ensure directory exists
    const dir = path.dirname(this.config.dbPath);
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Open database
    this.db = new Database(this.config.dbPath);

    // Enable WAL mode for better concurrent performance
    if (this.config.walMode) {
      this.db.pragma('journal_mode = WAL');
    }

    // Enable foreign keys
    this.db.pragma('foreign_keys = ON');

    // Create schema
    this.createSchema();

    // Run migrations if needed
    this.runMigrations();

    this.initialized = true;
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
        problem TEXT NOT NULL,
        trigger_conditions TEXT NOT NULL,
        solution TEXT NOT NULL,
        verification TEXT NOT NULL,
        examples TEXT NOT NULL,
        notes TEXT,
        author TEXT NOT NULL,
        tags TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL,
        parent_version TEXT,
        derived_from TEXT,
        metrics TEXT NOT NULL,
        source TEXT
      )
    `);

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
          problem,
          solution,
          tags,
          trigger_values
        )
      `);
    }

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
      // Run migrations sequentially
      // Example: if (currentVersion < 2) { ... }

      db.prepare('UPDATE schema_version SET version = ?').run(SCHEMA_VERSION);
    }
  }

  private getDb(): DatabaseType {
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
        id, version, name, description, problem, trigger_conditions, solution,
        verification, examples, notes, author, tags, created_at, updated_at,
        status, parent_version, derived_from, metrics, source
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);

    stmt.run(
      skill.id,
      skill.version,
      skill.name,
      skill.description,
      skill.problem,
      JSON.stringify(skill.triggerConditions),
      skill.solution,
      skill.verification,
      JSON.stringify(skill.examples),
      skill.notes || null,
      skill.author,
      JSON.stringify(skill.tags),
      skill.createdAt.toISOString(),
      skill.updatedAt.toISOString(),
      skill.status,
      skill.parentVersion || null,
      skill.derivedFrom ? JSON.stringify(skill.derivedFrom) : null,
      JSON.stringify(skill.metrics),
      skill.source ? JSON.stringify(skill.source) : null
    );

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
    const triggerValues = skill.triggerConditions.map(t => t.value).join(' ');
    const tags = skill.tags.join(' ');

    db.prepare(`
      INSERT INTO skills_fts (skill_id, name, description, problem, solution, tags, trigger_values)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(skill.id, skill.name, skill.description, skill.problem, skill.solution, tags, triggerValues);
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

    if (filter?.minSuccessRate !== undefined) {
      sql += ' AND json_extract(metrics, \'$.successRate\') >= ?';
      params.push(filter.minSuccessRate);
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

  // Helper methods

  private rowToSkill(row: SkillRow): Skill {
    return {
      id: row.id,
      version: row.version,
      name: row.name,
      description: row.description,
      problem: row.problem,
      triggerConditions: JSON.parse(row.trigger_conditions),
      solution: row.solution,
      verification: row.verification,
      examples: JSON.parse(row.examples),
      notes: row.notes || undefined,
      author: row.author,
      tags: JSON.parse(row.tags),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      status: row.status as SkillStatus,
      parentVersion: row.parent_version || undefined,
      derivedFrom: row.derived_from ? JSON.parse(row.derived_from) : undefined,
      metrics: JSON.parse(row.metrics),
      source: row.source ? JSON.parse(row.source) : undefined,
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
      metrics: {
        ...skill.metrics,
        lastUsed: skill.metrics.lastUsed?.toISOString(),
      },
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
      metrics: {
        ...(data.metrics as Record<string, unknown>),
        lastUsed: (data.metrics as Record<string, unknown>).lastUsed
          ? new Date((data.metrics as Record<string, unknown>).lastUsed as string)
          : undefined,
      },
    } as Skill;
  }

  private hashSkill(skill: Skill): string {
    const content = JSON.stringify({
      problem: skill.problem,
      solution: skill.solution,
      triggerConditions: skill.triggerConditions,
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
  problem: string;
  trigger_conditions: string;
  solution: string;
  verification: string;
  examples: string;
  notes: string | null;
  author: string;
  tags: string;
  created_at: string;
  updated_at: string;
  status: string;
  parent_version: string | null;
  derived_from: string | null;
  metrics: string;
  source: string | null;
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
