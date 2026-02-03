/**
 * Conflict Store
 *
 * Persists skill conflicts to .skillbank/conflicts/ for resolution workflow
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SkillConflict, ConflictResolution, SyncState, SkillSyncState } from './types.js';

/**
 * Store for persisting sync conflicts and state
 */
export class ConflictStore {
  private conflictsDir: string;
  private stateFile: string;

  constructor(basePath: string) {
    const skillbankDir = path.join(basePath, '.skillbank');
    this.conflictsDir = path.join(skillbankDir, 'conflicts');
    this.stateFile = path.join(skillbankDir, 'sync-state.json');
  }

  /**
   * Initialize the store (create directories if needed)
   */
  async initialize(): Promise<void> {
    await fs.promises.mkdir(this.conflictsDir, { recursive: true });
  }

  // ===========================================================================
  // Conflict Operations
  // ===========================================================================

  /**
   * Save a conflict for later resolution
   */
  async saveConflict(conflict: SkillConflict): Promise<void> {
    await this.initialize();

    const filename = this.getConflictFilename(conflict.skillId);
    const filepath = path.join(this.conflictsDir, filename);

    // Serialize conflict with dates as ISO strings
    const data = JSON.stringify(this.serializeConflict(conflict), null, 2);
    await fs.promises.writeFile(filepath, data, 'utf-8');
  }

  /**
   * Get a conflict by skill ID
   */
  async getConflict(skillId: string): Promise<SkillConflict | null> {
    const filename = this.getConflictFilename(skillId);
    const filepath = path.join(this.conflictsDir, filename);

    try {
      const data = await fs.promises.readFile(filepath, 'utf-8');
      return this.deserializeConflict(JSON.parse(data));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  /**
   * List all pending conflicts
   */
  async listConflicts(): Promise<SkillConflict[]> {
    try {
      await this.initialize();
      const files = await fs.promises.readdir(this.conflictsDir);
      const conflicts: SkillConflict[] = [];

      for (const file of files) {
        if (file.endsWith('.json')) {
          const filepath = path.join(this.conflictsDir, file);
          try {
            const data = await fs.promises.readFile(filepath, 'utf-8');
            conflicts.push(this.deserializeConflict(JSON.parse(data)));
          } catch {
            // Skip invalid files
          }
        }
      }

      // Sort by detected time (newest first)
      return conflicts.sort(
        (a, b) => b.detectedAt.getTime() - a.detectedAt.getTime()
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }
  }

  /**
   * Remove a conflict (after resolution)
   */
  async removeConflict(skillId: string): Promise<boolean> {
    const filename = this.getConflictFilename(skillId);
    const filepath = path.join(this.conflictsDir, filename);

    try {
      await fs.promises.unlink(filepath);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw err;
    }
  }

  /**
   * Check if a skill has a pending conflict
   */
  async hasConflict(skillId: string): Promise<boolean> {
    const conflict = await this.getConflict(skillId);
    return conflict !== null;
  }

  /**
   * Get count of pending conflicts
   */
  async getConflictCount(): Promise<number> {
    const conflicts = await this.listConflicts();
    return conflicts.length;
  }

  // ===========================================================================
  // Sync State Operations
  // ===========================================================================

  /**
   * Load sync state
   */
  async loadState(): Promise<SyncState | null> {
    try {
      const data = await fs.promises.readFile(this.stateFile, 'utf-8');
      const raw = JSON.parse(data);

      return {
        ...raw,
        lastSyncTime: new Date(raw.lastSyncTime),
        skills: Object.fromEntries(
          Object.entries(raw.skills || {}).map(([id, state]: [string, any]) => [
            id,
            {
              ...state,
              syncedAt: new Date(state.syncedAt),
            } as SkillSyncState,
          ])
        ),
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  /**
   * Save sync state
   */
  async saveState(state: SyncState): Promise<void> {
    await this.initialize();

    const data = JSON.stringify(
      {
        ...state,
        lastSyncTime: state.lastSyncTime.toISOString(),
        skills: Object.fromEntries(
          Object.entries(state.skills).map(([id, skillState]) => [
            id,
            {
              ...skillState,
              syncedAt: skillState.syncedAt.toISOString(),
            },
          ])
        ),
      },
      null,
      2
    );

    await fs.promises.writeFile(this.stateFile, data, 'utf-8');
  }

  /**
   * Update state for a single skill
   */
  async updateSkillState(
    skillId: string,
    skillState: SkillSyncState
  ): Promise<void> {
    const state = await this.loadState();
    if (!state) {
      throw new Error('Sync state not initialized. Run pull or push first.');
    }

    state.skills[skillId] = skillState;
    await this.saveState(state);
  }

  /**
   * Get state for a single skill
   */
  async getSkillState(skillId: string): Promise<SkillSyncState | null> {
    const state = await this.loadState();
    return state?.skills[skillId] || null;
  }

  /**
   * Remove skill from state (when deleted)
   */
  async removeSkillState(skillId: string): Promise<void> {
    const state = await this.loadState();
    if (state && state.skills[skillId]) {
      delete state.skills[skillId];
      await this.saveState(state);
    }
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  private getConflictFilename(skillId: string): string {
    // Sanitize skill ID for use as filename
    const safeId = skillId.replace(/[^a-zA-Z0-9-_]/g, '_');
    return `${safeId}.json`;
  }

  private serializeConflict(conflict: SkillConflict): object {
    return {
      ...conflict,
      detectedAt: conflict.detectedAt.toISOString(),
      localVersion: this.serializeSkillDates(conflict.localVersion),
      remoteVersion: this.serializeSkillDates(conflict.remoteVersion),
      baseVersion: conflict.baseVersion
        ? this.serializeSkillDates(conflict.baseVersion)
        : undefined,
      suggestedResolution: conflict.suggestedResolution
        ? this.serializeSkillDates(conflict.suggestedResolution)
        : undefined,
    };
  }

  private deserializeConflict(data: any): SkillConflict {
    return {
      ...data,
      detectedAt: new Date(data.detectedAt),
      localVersion: this.deserializeSkillDates(data.localVersion),
      remoteVersion: this.deserializeSkillDates(data.remoteVersion),
      baseVersion: data.baseVersion
        ? this.deserializeSkillDates(data.baseVersion)
        : undefined,
      suggestedResolution: data.suggestedResolution
        ? this.deserializeSkillDates(data.suggestedResolution)
        : undefined,
    };
  }

  private serializeSkillDates(skill: any): object {
    return {
      ...skill,
      createdAt: skill.createdAt instanceof Date
        ? skill.createdAt.toISOString()
        : skill.createdAt,
      updatedAt: skill.updatedAt instanceof Date
        ? skill.updatedAt.toISOString()
        : skill.updatedAt,
      metrics: {
        ...skill.metrics,
        lastUsed: skill.metrics?.lastUsed instanceof Date
          ? skill.metrics.lastUsed.toISOString()
          : skill.metrics?.lastUsed,
      },
      source: skill.source
        ? {
            ...skill.source,
            importedAt: skill.source.importedAt instanceof Date
              ? skill.source.importedAt.toISOString()
              : skill.source.importedAt,
          }
        : undefined,
    };
  }

  private deserializeSkillDates(data: any): any {
    return {
      ...data,
      createdAt: new Date(data.createdAt),
      updatedAt: new Date(data.updatedAt),
      metrics: {
        ...data.metrics,
        lastUsed: data.metrics?.lastUsed
          ? new Date(data.metrics.lastUsed)
          : undefined,
      },
      source: data.source
        ? {
            ...data.source,
            importedAt: new Date(data.source.importedAt),
          }
        : undefined,
    };
  }
}

/**
 * Create a conflict store instance
 */
export function createConflictStore(basePath: string): ConflictStore {
  return new ConflictStore(basePath);
}
