/**
 * Cached Storage Adapter
 *
 * Composes FilesystemStorageAdapter (source of truth) with an optional
 * SQLiteStorageAdapter cache for fast FTS search and indexed queries.
 *
 * The SQLite cache is stored in .skilltree/.cache/index.db and is
 * gitignored. If better-sqlite3 is unavailable, it operates in
 * filesystem-only mode gracefully.
 *
 * Directory structure:
 *   basePath/.skilltree/
 *     skills/            ← committed source of truth
 *     .cache/
 *       index.db         ← SQLite cache (gitignored)
 *       manifest.json    ← file mtime manifest for staleness detection
 */

import * as fs from 'fs';
import * as path from 'path';
import { BaseStorageAdapter } from './base.js';
import { FilesystemStorageAdapter } from './filesystem.js';
import type { FilesystemStorageConfig } from './filesystem.js';
import type {
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  SkillFork,
} from '../types.js';

export interface CachedStorageConfig {
  /** Base directory for skill storage */
  basePath: string;
  /** Use OpenSkills-compatible format (SKILL.md) — default: true */
  openSkillsCompatible?: boolean;
}

interface CacheManifest {
  /** Timestamp of last cache rebuild */
  builtAt: string;
  /** Map of skill ID → file mtime ISO string */
  skills: Record<string, string>;
}

// Minimal interface for the SQLite adapter methods we use
interface SQLiteCacheAdapter {
  initialize(): Promise<void>;
  saveSkill(skill: Skill): Promise<void>;
  getSkill(id: string, version?: string): Promise<Skill | null>;
  listSkills(filter?: SkillFilter): Promise<Skill[]>;
  deleteSkill(id: string, version?: string): Promise<boolean>;
  getVersionHistory(skillId: string): Promise<SkillVersion[]>;
  getLineage(skillId: string): Promise<SkillLineage | null>;
  searchSkills(query: string): Promise<Skill[]>;
  close(): void;
}

/**
 * Cached storage adapter that uses filesystem as source of truth
 * with an optional SQLite cache for fast queries.
 */
export class CachedStorageAdapter extends BaseStorageAdapter {
  private source: FilesystemStorageAdapter;
  private cache: SQLiteCacheAdapter | null = null;
  private basePath: string;
  private cacheDir: string;
  private dbPath: string;
  private manifestPath: string;

  constructor(config: CachedStorageConfig) {
    super();
    this.basePath = config.basePath;
    this.cacheDir = path.join(config.basePath, '.skilltree', '.cache');
    this.dbPath = path.join(this.cacheDir, 'index.db');
    this.manifestPath = path.join(this.cacheDir, 'manifest.json');

    this.source = new FilesystemStorageAdapter({
      basePath: config.basePath,
      openSkillsCompatible: config.openSkillsCompatible ?? true,
      trackVersions: true,
    });
  }

  async initialize(): Promise<void> {
    // Initialize filesystem (source of truth)
    await this.source.initialize();

    // Ensure cache directory exists
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }

    // Try to initialize SQLite cache
    try {
      const { SQLiteStorageAdapter } = await import('./sqlite.js');
      const sqliteCache = new SQLiteStorageAdapter({
        dbPath: this.dbPath,
        walMode: true,
        enableFTS: true,
      });
      await sqliteCache.initialize();
      this.cache = sqliteCache;

      // Rebuild cache if stale
      await this.rebuildIfStale();
    } catch {
      // better-sqlite3 not available — filesystem-only mode
      this.cache = null;
    }

    this.initialized = true;
  }

  /**
   * Get the base path for this storage
   */
  getBasePath(): string {
    return this.basePath;
  }

  /**
   * Whether the SQLite cache is active
   */
  hasCacheEnabled(): boolean {
    return this.cache !== null;
  }

  // ==========================================================================
  // Write operations — write-through (filesystem first, then cache)
  // ==========================================================================

  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    // Write to source of truth first
    await this.source.saveSkill(skill);

    // Update cache
    if (this.cache) {
      try {
        await this.cache.saveSkill(skill);
        await this.updateManifestEntry(skill.id);
      } catch {
        // Cache update failed — non-fatal
      }
    }
  }

  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    // Delete from source of truth
    const result = await this.source.deleteSkill(id, version);

    // Update cache
    if (this.cache && result) {
      try {
        await this.cache.deleteSkill(id, version);
        await this.removeManifestEntry(id);
      } catch {
        // Cache update failed — non-fatal
      }
    }

    return result;
  }

  // ==========================================================================
  // Read operations — prefer cache when available
  // ==========================================================================

  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();
    // Always read from source of truth for single-skill reads
    // (ensures consistency, and single file reads are fast)
    return this.source.getSkill(id, version);
  }

  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();
    // Use cache for filtered queries (indexed)
    if (this.cache && filter) {
      try {
        return await this.cache.listSkills(filter);
      } catch {
        // Fallback to source
      }
    }
    return this.source.listSkills(filter);
  }

  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    // Use cache for FTS search
    if (this.cache) {
      try {
        return await this.cache.searchSkills(query);
      } catch {
        // Fallback to source
      }
    }
    return this.source.searchSkills(query);
  }

  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();
    return this.source.getVersionHistory(skillId);
  }

  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();
    return this.source.getLineage(skillId);
  }

  // ==========================================================================
  // Fork tracking — write-through
  // ==========================================================================

  async recordFork(sourceSkillId: string, fork: SkillFork): Promise<void> {
    this.ensureInitialized();
    await this.source.recordFork(sourceSkillId, fork);
  }

  // ==========================================================================
  // Cache management
  // ==========================================================================

  /**
   * Force a full cache rebuild from filesystem
   */
  async rebuildCache(): Promise<void> {
    if (!this.cache) return;

    const skills = await this.source.listSkills();
    const manifest: CacheManifest = {
      builtAt: new Date().toISOString(),
      skills: {},
    };

    for (const skill of skills) {
      try {
        await this.cache.saveSkill(skill);
        manifest.skills[skill.id] = skill.updatedAt.toISOString();
      } catch {
        // Skip individual skill failures
      }
    }

    await this.writeManifest(manifest);
  }

  /**
   * Check if cache is stale and rebuild if needed
   */
  private async rebuildIfStale(): Promise<void> {
    if (!this.cache) return;

    const manifest = this.readManifest();
    if (!manifest) {
      // No manifest = first run, do full rebuild
      await this.rebuildCache();
      return;
    }

    // Compare current filesystem state against manifest
    const skills = await this.source.listSkills();
    const currentIds = new Set(skills.map(s => s.id));
    const manifestIds = new Set(Object.keys(manifest.skills));

    // Check for added/removed/modified skills
    let stale = false;

    // New or modified skills
    for (const skill of skills) {
      if (!manifestIds.has(skill.id)) {
        stale = true;
        break;
      }
      const manifestMtime = manifest.skills[skill.id];
      if (manifestMtime !== skill.updatedAt.toISOString()) {
        stale = true;
        break;
      }
    }

    // Removed skills
    if (!stale) {
      for (const id of manifestIds) {
        if (!currentIds.has(id)) {
          stale = true;
          break;
        }
      }
    }

    if (stale) {
      await this.rebuildCache();
    }
  }

  private readManifest(): CacheManifest | null {
    try {
      const content = fs.readFileSync(this.manifestPath, 'utf-8');
      return JSON.parse(content) as CacheManifest;
    } catch {
      return null;
    }
  }

  private async writeManifest(manifest: CacheManifest): Promise<void> {
    fs.writeFileSync(this.manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
  }

  private async updateManifestEntry(skillId: string): Promise<void> {
    const manifest = this.readManifest() || {
      builtAt: new Date().toISOString(),
      skills: {},
    };
    manifest.skills[skillId] = new Date().toISOString();
    await this.writeManifest(manifest);
  }

  private async removeManifestEntry(skillId: string): Promise<void> {
    const manifest = this.readManifest();
    if (manifest) {
      delete manifest.skills[skillId];
      await this.writeManifest(manifest);
    }
  }

  /**
   * Close the cache database connection
   */
  close(): void {
    if (this.cache && 'close' in this.cache) {
      this.cache.close();
    }
  }
}
