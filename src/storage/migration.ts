/**
 * Storage migration utility
 *
 * Migrates skill data between storage backends (memory, filesystem, SQLite).
 * Copies skills, version history, lineage, candidates, and anti-patterns.
 */

import type {
  StorageAdapter,
  Skill,
  SkillLineage,
  LearningCandidateRecord,
  AntiPatternRecord,
} from '../types.js';

/**
 * Options for storage migration
 */
export interface MigrationOptions {
  /** Migrate skills */
  skills?: boolean;
  /** Migrate version history and lineage */
  lineage?: boolean;
  /** Migrate learning candidates (if supported by both backends) */
  candidates?: boolean;
  /** Migrate anti-patterns (if supported by both backends) */
  antiPatterns?: boolean;
  /** Called for each item migrated */
  onProgress?: (item: MigrationProgressItem) => void;
  /** Whether to overwrite existing items in the target */
  overwrite?: boolean;
}

/**
 * Progress item for migration callbacks
 */
export interface MigrationProgressItem {
  type: 'skill' | 'lineage' | 'candidate' | 'anti-pattern';
  id: string;
  status: 'migrated' | 'skipped' | 'error';
  error?: string;
}

/**
 * Result of a storage migration
 */
export interface MigrationResult {
  /** Total items processed */
  totalProcessed: number;
  /** Successfully migrated items */
  migrated: number;
  /** Skipped items (already exist and overwrite=false) */
  skipped: number;
  /** Failed items */
  errors: number;
  /** Breakdown by type */
  details: {
    skills: { migrated: number; skipped: number; errors: number };
    lineages: { migrated: number; skipped: number; errors: number };
    candidates: { migrated: number; skipped: number; errors: number };
    antiPatterns: { migrated: number; skipped: number; errors: number };
  };
}

/**
 * Migrate data from one storage backend to another.
 *
 * Both storage adapters must be initialized before calling this function.
 *
 * @example
 * ```typescript
 * const memory = new MemoryStorageAdapter();
 * const fs = new FilesystemStorageAdapter({ basePath: './skills' });
 * await memory.initialize();
 * await fs.initialize();
 *
 * const result = await migrateStorage(memory, fs, {
 *   skills: true,
 *   lineage: true,
 *   onProgress: (item) => console.log(`${item.type}: ${item.id} - ${item.status}`),
 * });
 * ```
 */
export async function migrateStorage(
  source: StorageAdapter,
  target: StorageAdapter,
  options: MigrationOptions = {}
): Promise<MigrationResult> {
  const opts: Required<MigrationOptions> = {
    skills: options.skills ?? true,
    lineage: options.lineage ?? true,
    candidates: options.candidates ?? true,
    antiPatterns: options.antiPatterns ?? true,
    onProgress: options.onProgress ?? (() => {}),
    overwrite: options.overwrite ?? false,
  };

  const result: MigrationResult = {
    totalProcessed: 0,
    migrated: 0,
    skipped: 0,
    errors: 0,
    details: {
      skills: { migrated: 0, skipped: 0, errors: 0 },
      lineages: { migrated: 0, skipped: 0, errors: 0 },
      candidates: { migrated: 0, skipped: 0, errors: 0 },
      antiPatterns: { migrated: 0, skipped: 0, errors: 0 },
    },
  };

  // Migrate skills
  if (opts.skills) {
    await migrateSkills(source, target, opts, result);
  }

  // Migrate lineage
  if (opts.lineage) {
    await migrateLineages(source, target, opts, result);
  }

  // Migrate candidates
  if (opts.candidates) {
    await migrateCandidates(source, target, opts, result);
  }

  // Migrate anti-patterns
  if (opts.antiPatterns) {
    await migrateAntiPatterns(source, target, opts, result);
  }

  return result;
}

async function migrateSkills(
  source: StorageAdapter,
  target: StorageAdapter,
  opts: Required<MigrationOptions>,
  result: MigrationResult
): Promise<void> {
  const skills = await source.listSkills();

  for (const skill of skills) {
    result.totalProcessed++;
    try {
      if (!opts.overwrite) {
        const existing = await target.getSkill(skill.id);
        if (existing) {
          result.skipped++;
          result.details.skills.skipped++;
          opts.onProgress({ type: 'skill', id: skill.id, status: 'skipped' });
          continue;
        }
      }

      await target.saveSkill(skill);
      result.migrated++;
      result.details.skills.migrated++;
      opts.onProgress({ type: 'skill', id: skill.id, status: 'migrated' });
    } catch (error) {
      result.errors++;
      result.details.skills.errors++;
      opts.onProgress({
        type: 'skill',
        id: skill.id,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function migrateLineages(
  source: StorageAdapter,
  target: StorageAdapter,
  opts: Required<MigrationOptions>,
  result: MigrationResult
): Promise<void> {
  // Get all skills to find their lineages
  const skills = await source.listSkills();

  for (const skill of skills) {
    result.totalProcessed++;
    try {
      const lineage = await source.getLineage(skill.id);
      if (!lineage) {
        result.skipped++;
        result.details.lineages.skipped++;
        continue;
      }

      // Save each version in the history to the target
      const versionHistory = await source.getVersionHistory(skill.id);
      for (const version of versionHistory) {
        const versionedSkill = await source.getSkill(skill.id, version.version);
        if (versionedSkill) {
          await target.saveSkill(versionedSkill);
        }
      }

      result.migrated++;
      result.details.lineages.migrated++;
      opts.onProgress({ type: 'lineage', id: skill.id, status: 'migrated' });
    } catch (error) {
      result.errors++;
      result.details.lineages.errors++;
      opts.onProgress({
        type: 'lineage',
        id: skill.id,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function migrateCandidates(
  source: StorageAdapter,
  target: StorageAdapter,
  opts: Required<MigrationOptions>,
  result: MigrationResult
): Promise<void> {
  // Only migrate if both adapters support candidates
  if (!source.listCandidates || !target.saveCandidate) {
    return;
  }

  const candidates = await source.listCandidates();

  for (const candidate of candidates) {
    result.totalProcessed++;
    try {
      if (!opts.overwrite && target.getCandidate) {
        const existing = await target.getCandidate(candidate.id);
        if (existing) {
          result.skipped++;
          result.details.candidates.skipped++;
          opts.onProgress({ type: 'candidate', id: candidate.id, status: 'skipped' });
          continue;
        }
      }

      await target.saveCandidate(candidate);
      result.migrated++;
      result.details.candidates.migrated++;
      opts.onProgress({ type: 'candidate', id: candidate.id, status: 'migrated' });
    } catch (error) {
      result.errors++;
      result.details.candidates.errors++;
      opts.onProgress({
        type: 'candidate',
        id: candidate.id,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function migrateAntiPatterns(
  source: StorageAdapter,
  target: StorageAdapter,
  opts: Required<MigrationOptions>,
  result: MigrationResult
): Promise<void> {
  // Only migrate if both adapters support anti-patterns
  if (!source.getAntiPatterns || !target.saveAntiPatterns) {
    return;
  }

  const skills = await source.listSkills();

  for (const skill of skills) {
    try {
      const patterns = await source.getAntiPatterns(skill.id);
      if (!patterns || patterns.length === 0) continue;

      result.totalProcessed++;
      await target.saveAntiPatterns(skill.id, patterns);
      result.migrated++;
      result.details.antiPatterns.migrated++;
      opts.onProgress({ type: 'anti-pattern', id: skill.id, status: 'migrated' });
    } catch (error) {
      result.errors++;
      result.details.antiPatterns.errors++;
      opts.onProgress({
        type: 'anti-pattern',
        id: skill.id,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
