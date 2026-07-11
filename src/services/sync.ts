/**
 * Sync Service - Bidirectional synchronization for imported skills
 *
 * Keeps skills in sync with their remote sources (GitHub repos, etc.)
 */

import * as fs from 'fs';
import * as path from 'path';
import { type Skill, type ExternalSource, hasSyncSupport } from '../types.js';
import type { SkillBank } from '../skill-bank.js';
import { loadConfig, SkillTreeConfig } from '../config/index.js';

/**
 * Sync state for a skill
 */
export interface SkillSyncState {
  skillId: string;
  sourceUrl: string;
  sourceEtag?: string;
  lastSynced: Date;
  localVersion: string;
  remoteVersion?: string;
  status: 'synced' | 'local-modified' | 'remote-modified' | 'conflict';
}

/**
 * Sync check result for a single skill
 */
export interface SyncCheckResult {
  skillId: string;
  skillName: string;
  status: SkillSyncState['status'];
  localVersion: string;
  remoteVersion?: string;
  lastSynced?: Date;
  hasRemoteChanges: boolean;
  hasLocalChanges: boolean;
}

/**
 * Sync pull result
 */
export interface SyncPullResult {
  pulled: number;
  skipped: number;
  conflicts: number;
  errors: string[];
  updates: Array<{
    skillId: string;
    previousVersion: string;
    newVersion: string;
  }>;
}

/**
 * Sync status summary
 */
export interface SyncStatusSummary {
  total: number;
  synced: number;
  localModified: number;
  remoteModified: number;
  conflicts: number;
  neverSynced: number;
  lastCheck?: Date;
}

/**
 * Conflict resolution strategy
 */
export type ConflictResolution = 'local' | 'remote' | 'manual';

/**
 * Relevant fields of the GitHub Contents API response
 * @see https://docs.github.com/en/rest/repos/contents
 */
interface GitHubContentsResponse {
  sha: string;
  content?: string;
  encoding?: string;
}

/**
 * Sync service configuration
 */
export interface SyncServiceConfig {
  /** GitHub API token for fetching updates */
  githubToken?: string;
  /** Auto-sync interval in hours (0 = disabled) */
  autoSyncInterval?: number;
  /** Default conflict resolution */
  conflictResolution?: ConflictResolution;
}

/**
 * SyncService - Manages bidirectional synchronization of imported skills
 */
export class SyncService {
  private skillBank: SkillBank;
  private config: SyncServiceConfig;
  private globalConfig: SkillTreeConfig;
  private syncStates: Map<string, SkillSyncState> = new Map();
  private lastCheck?: Date;

  constructor(skillBank: SkillBank, config: SyncServiceConfig = {}) {
    this.skillBank = skillBank;
    this.globalConfig = loadConfig();
    this.config = {
      githubToken: config.githubToken || this.globalConfig.indexer.github_token,
      autoSyncInterval: config.autoSyncInterval || 0,
      conflictResolution: config.conflictResolution || this.globalConfig.sync.conflict_resolution as ConflictResolution,
    };
  }

  /**
   * Initialize sync service
   * Loads sync state from storage if available
   */
  async initialize(): Promise<void> {
    // Try to load sync states from storage
    // Note: Storage may have extended sync state support beyond the base interface
    const storage = this.skillBank.getStorage();
    if (storage?.getSyncStates) {
      try {
        const states = await storage.getSyncStates();
        for (const state of states) {
          const record = state as Record<string, unknown>;
          if (record.skillId && record.lastSynced) {
            const skillId = record.skillId as string;
            this.syncStates.set(skillId, {
              skillId,
              sourceUrl: (record.sourceUrl as string) || '',
              sourceEtag: record.sourceEtag as string | undefined,
              lastSynced: new Date(record.lastSynced as string | number | Date),
              localVersion: (record.localVersion as string) || '0.0.0',
              remoteVersion: record.remoteVersion as string | undefined,
              status: (record.status as SkillSyncState['status']) || 'synced',
            });
          }
        }
      } catch {
        // Sync states not available in storage
      }
    }
  }

  /**
   * Get sync state for a skill
   */
  getSyncState(skillId: string): SkillSyncState | undefined {
    return this.syncStates.get(skillId);
  }

  /**
   * Set sync state for a skill
   */
  async setSyncState(skillId: string, state: SkillSyncState): Promise<void> {
    this.syncStates.set(skillId, state);

    // Persist to storage if available
    const storage = this.skillBank.getStorage();
    if (storage?.saveSyncState) {
      try {
        await storage.saveSyncState({
          remote: state.sourceUrl,
          syncedAt: state.lastSynced,
          commitHash: state.sourceEtag,
        });
      } catch {
        // Sync state persistence not available
      }
    }
  }

  /**
   * Check for updates on all imported skills
   */
  async checkForUpdates(): Promise<SyncCheckResult[]> {
    const results: SyncCheckResult[] = [];
    const skills = await this.skillBank.listSkills();

    for (const skill of skills) {
      // Only check imported skills with external sources
      if (!skill.externalSource?.url) continue;

      const result = await this.checkSkillForUpdates(skill);
      results.push(result);
    }

    this.lastCheck = new Date();
    return results;
  }

  /**
   * Check a single skill for updates
   */
  async checkSkillForUpdates(skill: Skill): Promise<SyncCheckResult> {
    const syncState = this.syncStates.get(skill.id);

    // If no external source, can't sync
    if (!skill.externalSource?.url) {
      return {
        skillId: skill.id,
        skillName: skill.name,
        status: 'synced',
        localVersion: skill.version,
        hasRemoteChanges: false,
        hasLocalChanges: false,
      };
    }

    // Check for local modifications
    const hasLocalChanges = syncState
      ? skill.version !== syncState.localVersion
      : false;

    // Check for remote changes (if we have a GitHub URL)
    let hasRemoteChanges = false;
    let remoteVersion: string | undefined;

    if (skill.externalSource.url.includes('github.com')) {
      try {
        const remoteInfo = await this.fetchRemoteInfo(skill.externalSource.url);
        hasRemoteChanges = remoteInfo.etag !== syncState?.sourceEtag;
        remoteVersion = remoteInfo.version;
      } catch {
        // Failed to check remote, assume no changes
      }
    }

    // Determine status
    let status: SkillSyncState['status'];
    if (hasLocalChanges && hasRemoteChanges) {
      status = 'conflict';
    } else if (hasLocalChanges) {
      status = 'local-modified';
    } else if (hasRemoteChanges) {
      status = 'remote-modified';
    } else {
      status = 'synced';
    }

    return {
      skillId: skill.id,
      skillName: skill.name,
      status,
      localVersion: skill.version,
      remoteVersion,
      lastSynced: syncState?.lastSynced,
      hasRemoteChanges,
      hasLocalChanges,
    };
  }

  /**
   * Fetch remote info from GitHub
   */
  private async fetchRemoteInfo(url: string): Promise<{ etag?: string; version?: string; content?: string }> {
    // Parse GitHub URL
    const match = url.match(/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)/);
    if (!match) {
      throw new Error('Invalid GitHub URL');
    }

    const [, owner, repo, branch, filePath] = match;

    // Fetch file info from GitHub API
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${branch}`;

    const headers: Record<string, string> = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'skill-tree-sync',
    };

    if (this.config.githubToken) {
      headers['Authorization'] = `Bearer ${this.config.githubToken}`;
    }

    const response = await fetch(apiUrl, { headers });

    if (!response.ok) {
      throw new Error(`GitHub API error: ${response.status}`);
    }

    const data = (await response.json()) as GitHubContentsResponse;
    const etag = response.headers.get('etag') || data.sha;

    // Try to extract version from content
    let version: string | undefined;
    if (data.content) {
      const content = Buffer.from(data.content, 'base64').toString('utf-8');
      const versionMatch = content.match(/version:\s*['"]?(\d+\.\d+\.\d+)['"]?/i);
      if (versionMatch) {
        version = versionMatch[1];
      }
    }

    return { etag, version, content: data.content };
  }

  /**
   * Pull remote changes for all skills that need updates
   */
  async pullRemoteChanges(options?: {
    skillIds?: string[];
    conflictResolution?: ConflictResolution;
    dryRun?: boolean;
  }): Promise<SyncPullResult> {
    const result: SyncPullResult = {
      pulled: 0,
      skipped: 0,
      conflicts: 0,
      errors: [],
      updates: [],
    };

    // Get skills to check
    let skills = await this.skillBank.listSkills();
    if (options?.skillIds) {
      skills = skills.filter(s => options.skillIds!.includes(s.id));
    }

    for (const skill of skills) {
      if (!skill.externalSource?.url) {
        result.skipped++;
        continue;
      }

      try {
        const checkResult = await this.checkSkillForUpdates(skill);

        if (checkResult.status === 'synced') {
          result.skipped++;
          continue;
        }

        if (checkResult.status === 'conflict') {
          const resolution = options?.conflictResolution || this.config.conflictResolution;
          if (resolution === 'manual') {
            result.conflicts++;
            continue;
          } else if (resolution === 'local') {
            result.skipped++;
            continue;
          }
          // If 'remote', proceed to pull
        }

        if (checkResult.status === 'local-modified') {
          result.skipped++;
          continue;
        }

        // Pull remote changes
        if (!options?.dryRun) {
          const updated = await this.pullSkillUpdate(skill);
          if (updated) {
            result.pulled++;
            result.updates.push({
              skillId: skill.id,
              previousVersion: skill.version,
              newVersion: updated.version,
            });
          }
        } else {
          result.pulled++;
        }
      } catch (err) {
        result.errors.push(`Failed to sync ${skill.id}: ${(err as Error).message}`);
      }
    }

    return result;
  }

  /**
   * Pull update for a single skill
   */
  private async pullSkillUpdate(skill: Skill): Promise<Skill | null> {
    if (!skill.externalSource?.url) return null;

    try {
      const remoteInfo = await this.fetchRemoteInfo(skill.externalSource.url);

      if (!remoteInfo.content) return null;

      // Decode and parse content
      const content = Buffer.from(remoteInfo.content, 'base64').toString('utf-8');

      // Update skill with remote content
      // Note: This is a simplified version - full implementation would
      // re-parse the skill file and merge changes
      const updatedSkill: Skill = {
        ...skill,
        version: remoteInfo.version || skill.version,
        updatedAt: new Date(),
        externalSource: {
          ...skill.externalSource,
          etag: remoteInfo.etag,
        },
      };

      await this.skillBank.saveSkill(updatedSkill);

      // Update sync state
      await this.setSyncState(skill.id, {
        skillId: skill.id,
        sourceUrl: skill.externalSource.url,
        sourceEtag: remoteInfo.etag,
        lastSynced: new Date(),
        localVersion: updatedSkill.version,
        remoteVersion: remoteInfo.version,
        status: 'synced',
      });

      return updatedSkill;
    } catch {
      return null;
    }
  }

  /**
   * Mark a skill as synced (after manual resolution)
   */
  async markAsSynced(skillId: string): Promise<void> {
    const skill = await this.skillBank.getSkill(skillId);
    if (!skill || !skill.externalSource?.url) return;

    await this.setSyncState(skillId, {
      skillId,
      sourceUrl: skill.externalSource.url,
      sourceEtag: skill.externalSource.etag,
      lastSynced: new Date(),
      localVersion: skill.version,
      status: 'synced',
    });
  }

  /**
   * Get sync status summary
   */
  async getStatusSummary(): Promise<SyncStatusSummary> {
    const skills = await this.skillBank.listSkills();
    const summary: SyncStatusSummary = {
      total: 0,
      synced: 0,
      localModified: 0,
      remoteModified: 0,
      conflicts: 0,
      neverSynced: 0,
      lastCheck: this.lastCheck,
    };

    for (const skill of skills) {
      if (!skill.externalSource?.url) continue;

      summary.total++;
      const state = this.syncStates.get(skill.id);

      if (!state) {
        summary.neverSynced++;
      } else {
        switch (state.status) {
          case 'synced':
            summary.synced++;
            break;
          case 'local-modified':
            summary.localModified++;
            break;
          case 'remote-modified':
            summary.remoteModified++;
            break;
          case 'conflict':
            summary.conflicts++;
            break;
        }
      }
    }

    return summary;
  }

  /**
   * Detect conflicts between local and remote versions
   */
  async detectConflicts(): Promise<Array<{
    skill: Skill;
    localChanges: string[];
    remoteChanges: string[];
  }>> {
    const conflicts: Array<{
      skill: Skill;
      localChanges: string[];
      remoteChanges: string[];
    }> = [];

    const skills = await this.skillBank.listSkills();

    for (const skill of skills) {
      const state = this.syncStates.get(skill.id);
      if (state?.status === 'conflict' && skill.externalSource?.url) {
        // Simplified conflict detection
        // Full implementation would do diff analysis
        conflicts.push({
          skill,
          localChanges: [`Version changed: ${state.localVersion} -> ${skill.version}`],
          remoteChanges: state.remoteVersion
            ? [`Remote version: ${state.remoteVersion}`]
            : ['Remote content changed'],
        });
      }
    }

    return conflicts;
  }

  /**
   * Register a skill as imported (sets initial sync state)
   */
  async registerImportedSkill(skill: Skill): Promise<void> {
    if (!skill.externalSource?.url) return;

    await this.setSyncState(skill.id, {
      skillId: skill.id,
      sourceUrl: skill.externalSource.url,
      sourceEtag: skill.externalSource.etag,
      lastSynced: new Date(),
      localVersion: skill.version,
      status: 'synced',
    });
  }
}

/**
 * Create a sync service instance
 */
export function createSyncService(
  skillBank: SkillBank,
  config?: SyncServiceConfig
): SyncService {
  return new SyncService(skillBank, config);
}
