/**
 * Git Sync Adapter
 *
 * Git-based skill synchronization for multi-agent collaboration.
 * Wraps FilesystemStorageAdapter with git operations.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Skill, SkillStatus } from '../types.js';
import type { MergeConflict } from '../versioning/merge.js';
import { ConflictStore } from './conflict-store.js';
import type {
  SyncConfig,
  SyncResult,
  SyncStatus,
  FetchResult,
  PullOptions,
  PushOptions,
  SkillConflict,
  ConflictResolution,
  SkillChange,
  SkillMergeResult,
  SyncError,
  SyncState,
  RemoteSkillChange,
  MergeAttempt,
  ConflictStrategy,
} from './types.js';

// Use the actual SimpleGit type from the library
import type { SimpleGit as SimpleGitType } from 'simple-git';

/**
 * Options for creating a GitSyncAdapter
 */
export interface GitSyncAdapterOptions {
  /** Path to the git repository */
  repoPath: string;

  /** Sync configuration */
  config: SyncConfig;
}

/**
 * Git-based sync adapter for multi-agent skill synchronization
 */
const VALID_STATUSES: Set<string> = new Set(['draft', 'active', 'deprecated', 'experimental']);
function isValidStatus(value: unknown): value is SkillStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value);
}

export class GitSyncAdapter {
  private repoPath: string;
  private config: SyncConfig;
  private conflictStore: ConflictStore;
  private git: SimpleGitType | null = null;
  private initialized = false;

  constructor(options: GitSyncAdapterOptions) {
    this.repoPath = options.repoPath;
    this.config = options.config;
    this.conflictStore = new ConflictStore(options.repoPath);
  }

  /**
   * Initialize the adapter
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Dynamically import simple-git
    const { simpleGit } = await import('simple-git');
    this.git = simpleGit(this.repoPath);

    // Verify this is a git repo
    const isRepo = await this.git.checkIsRepo();
    if (!isRepo) {
      throw new Error(`Not a git repository: ${this.repoPath}`);
    }

    // Initialize conflict store
    await this.conflictStore.initialize();

    this.initialized = true;
  }

  /**
   * Ensure adapter is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized || !this.git) {
      throw new Error('GitSyncAdapter not initialized. Call initialize() first.');
    }
  }

  // ===========================================================================
  // Core Sync Operations
  // ===========================================================================

  /**
   * Fetch remote changes without applying them
   */
  async fetch(): Promise<FetchResult> {
    this.ensureInitialized();

    const branch = this.config.remote.branch || 'main';

    // Fetch from remote
    await this.git!.fetch('origin', branch);

    // Get status to see ahead/behind
    const status = await this.git!.status();

    // Get list of changed files
    const diffOutput = await this.git!.diff([
      `HEAD...origin/${branch}`,
      '--name-only',
      '--',
      this.getSkillsPath(),
    ]);

    const changedFiles = diffOutput
      .split('\n')
      .filter((f) => f.trim() && f.endsWith('.md'));

    // Categorize changes
    const changedSkills: string[] = [];
    const newSkills: string[] = [];
    const deletedSkills: string[] = [];

    for (const file of changedFiles) {
      const skillId = this.extractSkillIdFromPath(file);
      if (!skillId) continue;

      // Check if file exists locally
      const localPath = path.join(this.repoPath, file);
      const existsLocally = fs.existsSync(localPath);

      // Check if file exists on remote (by trying to show it)
      let existsRemotely = true;
      try {
        await this.git!.show([`origin/${branch}:${file}`]);
      } catch {
        existsRemotely = false;
      }

      if (!existsLocally && existsRemotely) {
        newSkills.push(skillId);
      } else if (existsLocally && !existsRemotely) {
        deletedSkills.push(skillId);
      } else {
        changedSkills.push(skillId);
      }
    }

    return {
      ahead: status.ahead,
      behind: status.behind,
      changedSkills,
      newSkills,
      deletedSkills,
    };
  }

  /**
   * Pull remote changes and merge into local
   */
  async pull(options: PullOptions = {}): Promise<SyncResult> {
    this.ensureInitialized();

    const result: SyncResult = {
      pulled: [],
      pushed: [],
      conflicts: [],
      autoMerged: [],
      errors: [],
    };

    const branch = this.config.remote.branch || 'main';

    try {
      // Fetch first to see what changed
      const fetchResult = await this.fetch();

      if (fetchResult.behind === 0 && fetchResult.newSkills.length === 0) {
        // Already up to date
        return result;
      }

      // Get current sync state
      const syncState = await this.conflictStore.loadState();

      // Process each changed skill
      const skillsToProcess = options.skillIds
        ? [...fetchResult.changedSkills, ...fetchResult.newSkills].filter((id) =>
            options.skillIds!.includes(id)
          )
        : [...fetchResult.changedSkills, ...fetchResult.newSkills];

      for (const skillId of skillsToProcess) {
        try {
          const pullResult = await this.pullSkill(
            skillId,
            branch,
            syncState,
            options
          );

          if (pullResult.conflict) {
            result.conflicts.push(pullResult.conflict);
          } else if (pullResult.merged) {
            result.autoMerged.push(pullResult.merged);
            result.pulled.push({
              skillId,
              changeType: 'modified',
              newVersion: pullResult.merged.mergedSkill.version,
              skill: pullResult.merged.mergedSkill,
            });
          } else if (pullResult.change) {
            result.pulled.push(pullResult.change);
          }
        } catch (err) {
          result.errors.push({
            skillId,
            message: (err as Error).message,
            type: 'unknown',
            cause: err as Error,
          });
        }
      }

      // Handle deleted skills
      for (const skillId of fetchResult.deletedSkills) {
        if (options.skillIds && !options.skillIds.includes(skillId)) {
          continue;
        }

        result.pulled.push({
          skillId,
          changeType: 'deleted',
        });
      }

      // If no conflicts and not dry run, actually merge
      if (!options.dryRun && result.conflicts.length === 0) {
        await this.git!.pull('origin', branch);

        // Update sync state
        await this.updateSyncState();
      }

      // Save any conflicts
      for (const conflict of result.conflicts) {
        await this.conflictStore.saveConflict(conflict);
      }

      return result;
    } catch (err) {
      result.errors.push({
        message: (err as Error).message,
        type: 'network',
        cause: err as Error,
      });
      return result;
    }
  }

  /**
   * Push local changes to remote
   */
  async push(options: PushOptions = {}): Promise<SyncResult> {
    this.ensureInitialized();

    const result: SyncResult = {
      pulled: [],
      pushed: [],
      conflicts: [],
      autoMerged: [],
      errors: [],
    };

    const branch = this.config.remote.branch || 'main';

    try {
      // Get locally modified skills
      const status = await this.git!.status();
      const modifiedFiles = [
        ...status.modified,
        ...status.created,
        ...status.not_added,
      ].filter((f) => f.startsWith(this.getSkillsPath()) && f.endsWith('.md'));

      // Filter to requested skills
      const filesToPush = options.skillIds
        ? modifiedFiles.filter((f) => {
            const skillId = this.extractSkillIdFromPath(f);
            return skillId && options.skillIds!.includes(skillId);
          })
        : modifiedFiles;

      if (filesToPush.length === 0) {
        return result;
      }

      // Stage files
      await this.git!.add(filesToPush);

      // Build commit message
      const commitMessage = this.buildCommitMessage(
        options.message,
        filesToPush
      );

      // Commit
      await this.git!.commit(commitMessage);

      // Try to push
      try {
        await this.git!.push('origin', branch);

        // Record pushed changes
        for (const file of filesToPush) {
          const skillId = this.extractSkillIdFromPath(file);
          if (skillId) {
            result.pushed.push({
              skillId,
              changeType: status.created.includes(file) ? 'added' : 'modified',
            });
          }
        }

        // Update sync state
        await this.updateSyncState();
      } catch (pushErr) {
        // Check if it's a non-fast-forward error
        const errMessage = (pushErr as Error).message || '';
        if (
          errMessage.includes('non-fast-forward') ||
          errMessage.includes('fetch first')
        ) {
          // Need to pull first
          if (!options.force) {
            result.errors.push({
              message:
                'Push rejected: remote has changes. Pull first or use --force.',
              type: 'conflict',
              cause: pushErr as Error,
            });
          } else {
            // Force push (dangerous!)
            await this.git!.push('origin', branch, ['--force']);
            for (const file of filesToPush) {
              const skillId = this.extractSkillIdFromPath(file);
              if (skillId) {
                result.pushed.push({
                  skillId,
                  changeType: status.created.includes(file)
                    ? 'added'
                    : 'modified',
                });
              }
            }
          }
        } else {
          throw pushErr;
        }
      }

      return result;
    } catch (err) {
      result.errors.push({
        message: (err as Error).message,
        type: 'unknown',
        cause: err as Error,
      });
      return result;
    }
  }

  /**
   * Get current sync status
   */
  async status(): Promise<SyncStatus> {
    this.ensureInitialized();

    const branch = this.config.remote.branch || 'main';

    try {
      // Fetch to get accurate status
      await this.git!.fetch('origin', branch);

      const gitStatus = await this.git!.status();
      const syncState = await this.conflictStore.loadState();
      const conflictCount = await this.conflictStore.getConflictCount();

      // Get modified skill files
      const modifiedSkills = [
        ...gitStatus.modified,
        ...gitStatus.created,
        ...gitStatus.not_added,
      ]
        .filter((f) => f.startsWith(this.getSkillsPath()) && f.endsWith('.md'))
        .map((f) => this.extractSkillIdFromPath(f))
        .filter((id): id is string => id !== null);

      // Get staged skill files
      const stagedSkills = gitStatus.staged
        .filter((f) => f.startsWith(this.getSkillsPath()) && f.endsWith('.md'))
        .map((f) => this.extractSkillIdFromPath(f))
        .filter((id): id is string => id !== null);

      return {
        configured: true,
        connected: true,
        lastSync: syncState?.lastSyncTime,
        localAhead: gitStatus.ahead,
        remoteBehind: gitStatus.behind,
        pendingConflicts: conflictCount,
        modifiedSkills,
        stagedSkills,
        branch: gitStatus.current || branch,
        remoteUrl: this.config.remote.url,
      };
    } catch (err) {
      return {
        configured: true,
        connected: false,
        localAhead: 0,
        remoteBehind: 0,
        pendingConflicts: 0,
        modifiedSkills: [],
        stagedSkills: [],
        branch: branch,
        remoteUrl: this.config.remote.url,
      };
    }
  }

  // ===========================================================================
  // Conflict Resolution
  // ===========================================================================

  /**
   * List all pending conflicts
   */
  async listConflicts(): Promise<SkillConflict[]> {
    return this.conflictStore.listConflicts();
  }

  /**
   * Resolve a conflict
   */
  async resolveConflict(
    skillId: string,
    resolution: ConflictResolution
  ): Promise<void> {
    this.ensureInitialized();

    const conflict = await this.conflictStore.getConflict(skillId);
    if (!conflict) {
      throw new Error(`No conflict found for skill: ${skillId}`);
    }

    let resolvedSkill: Skill;

    switch (resolution.strategy) {
      case 'accept-local':
        resolvedSkill = conflict.localVersion;
        break;

      case 'accept-remote':
        resolvedSkill = conflict.remoteVersion;
        break;

      case 'accept-merged':
        if (!conflict.suggestedResolution) {
          throw new Error('No suggested resolution available');
        }
        resolvedSkill = conflict.suggestedResolution;
        break;

      case 'custom':
        if (!resolution.customSkill) {
          throw new Error('Custom skill required for custom resolution');
        }
        resolvedSkill = resolution.customSkill;
        break;

      default:
        throw new Error(`Unknown resolution strategy: ${resolution.strategy}`);
    }

    // Apply field overrides if provided
    if (resolution.fieldOverrides) {
      const overrides: Partial<Skill> = {};
      for (const [field, source] of Object.entries(resolution.fieldOverrides)) {
        const typedField = field as keyof Skill;
        const sourceSkill = source === 'local' ? conflict.localVersion : conflict.remoteVersion;
        Object.assign(overrides, { [typedField]: sourceSkill[typedField] });
      }
      Object.assign(resolvedSkill, overrides);
    }

    // Write resolved skill back to filesystem
    await this.writeSkill(resolvedSkill);

    // Stage the resolved file
    const skillPath = this.getSkillFilePath(skillId);
    await this.git!.add(skillPath);

    // Remove conflict from store
    await this.conflictStore.removeConflict(skillId);
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  private getSkillsPath(): string {
    return this.config.remote.skillsPath || 'skills/';
  }

  private getSkillFilePath(skillId: string): string {
    return path.join(this.getSkillsPath(), skillId, 'SKILL.md');
  }

  private extractSkillIdFromPath(filePath: string): string | null {
    // Extract skill ID from path like "skills/my-skill/SKILL.md"
    const skillsPath = this.getSkillsPath();
    if (!filePath.startsWith(skillsPath)) return null;

    const relativePath = filePath.slice(skillsPath.length);
    const parts = relativePath.split('/');
    if (parts.length >= 1) {
      return parts[0];
    }
    return null;
  }

  private async pullSkill(
    skillId: string,
    branch: string,
    syncState: SyncState | null,
    options: PullOptions
  ): Promise<{
    change?: SkillChange;
    merged?: SkillMergeResult;
    conflict?: SkillConflict;
  }> {
    const skillPath = this.getSkillFilePath(skillId);
    const fullPath = path.join(this.repoPath, skillPath);

    // Get remote version
    let remoteContent: string;
    try {
      remoteContent = await this.git!.show([`origin/${branch}:${skillPath}`]);
    } catch {
      // Skill doesn't exist on remote (deleted?)
      return {};
    }

    const remoteSkill = this.parseSkillContent(remoteContent, skillId);

    // Check if local version exists
    const localExists = fs.existsSync(fullPath);

    if (!localExists) {
      // New skill from remote
      return {
        change: {
          skillId,
          changeType: 'added',
          newVersion: remoteSkill.version,
          skill: remoteSkill,
        },
      };
    }

    // Get local version
    const localContent = await fs.promises.readFile(fullPath, 'utf-8');
    const localSkill = this.parseSkillContent(localContent, skillId);

    // Check if local was modified since last sync
    const skillSyncState = syncState?.skills[skillId];
    const localModified = this.isLocallyModified(localSkill, skillSyncState);

    if (!localModified || options.force) {
      // No local changes, safe to accept remote
      return {
        change: {
          skillId,
          changeType: 'modified',
          previousVersion: localSkill.version,
          newVersion: remoteSkill.version,
          skill: remoteSkill,
        },
      };
    }

    // Both modified - need to merge or create conflict
    const mergeAttempt = this.attemptAutoMerge(localSkill, remoteSkill);

    if (mergeAttempt.success && mergeAttempt.merged) {
      return {
        merged: {
          skillId,
          mergedSkill: mergeAttempt.merged,
          mergedFields: [],
          strategies: {},
        },
      };
    }

    // Create conflict
    return {
      conflict: {
        skillId,
        localVersion: localSkill,
        remoteVersion: remoteSkill,
        conflictingFields: this.getConflictingFields(localSkill, remoteSkill),
        fieldConflicts: mergeAttempt.conflicts || [],
        suggestedResolution: mergeAttempt.merged,
        confidence: mergeAttempt.confidence,
        detectedAt: new Date(),
      },
    };
  }

  private isLocallyModified(
    skill: Skill,
    syncState: { localHash: string; syncedVersion: string } | undefined
  ): boolean {
    if (!syncState) {
      // Never synced, consider it modified
      return true;
    }

    // Check if version changed
    if (skill.version !== syncState.syncedVersion) {
      return true;
    }

    // Check if content hash changed
    const currentHash = this.hashSkill(skill);
    return currentHash !== syncState.localHash;
  }

  private attemptAutoMerge(local: Skill, remote: Skill): MergeAttempt {
    const conflictingFields = this.getConflictingFields(local, remote);

    if (conflictingFields.length === 0) {
      // No conflicts, can merge
      return {
        success: true,
        merged: { ...local, ...remote, updatedAt: new Date() },
        confidence: 1.0,
      };
    }

    // Check if we can auto-resolve using configured strategies
    const fieldStrategies = this.config.conflicts.fieldStrategies || {};
    const defaultStrategy = this.config.conflicts.defaultStrategy;
    const conflicts: MergeConflict[] = [];
    const merged = { ...local };
    let canAutoMerge = true;

    for (const field of conflictingFields) {
      const strategy = fieldStrategies[field] || defaultStrategy;

      if (strategy === 'manual') {
        canAutoMerge = false;
        conflicts.push({
          field,
          targetValue: local[field],
          sourceValue: remote[field],
          suggestion: 'target',
          reason: 'Manual resolution required',
        });
        continue;
      }

      // Apply strategy
      const resolvedValue = this.applyStrategy(
        strategy,
        local[field],
        remote[field],
        local,
        remote
      );

      Object.assign(merged, { [field]: resolvedValue });
    }

    if (canAutoMerge) {
      merged.updatedAt = new Date();
      return {
        success: true,
        merged,
        confidence: 0.8,
      };
    }

    return {
      success: false,
      merged, // Partial merge as suggestion
      conflicts,
      confidence: 0.5,
    };
  }

  private applyStrategy(
    strategy: ConflictStrategy,
    localValue: any,
    remoteValue: any,
    local: Skill,
    remote: Skill
  ): any {
    switch (strategy) {
      case 'prefer-local':
        return localValue;

      case 'prefer-remote':
        return remoteValue;

      case 'prefer-newer':
        return local.updatedAt > remote.updatedAt ? localValue : remoteValue;

      case 'union':
        if (Array.isArray(localValue) && Array.isArray(remoteValue)) {
          const combined = [...localValue];
          for (const item of remoteValue) {
            const key = JSON.stringify(item);
            if (!localValue.some((i: any) => JSON.stringify(i) === key)) {
              combined.push(item);
            }
          }
          return combined;
        }
        return localValue;

      case 'combine':
        if (typeof localValue === 'string' && typeof remoteValue === 'string') {
          if (!localValue.trim()) return remoteValue;
          if (!remoteValue.trim()) return localValue;
          return `${localValue}\n\n---\n\n${remoteValue}`;
        }
        return localValue;

      default:
        return localValue;
    }
  }

  private getConflictingFields(local: Skill, remote: Skill): (keyof Skill)[] {
    const fields: (keyof Skill)[] = [
      'problem',
      'solution',
      'verification',
      'triggerConditions',
      'examples',
      'tags',
      'notes',
    ];

    return fields.filter((field) => {
      const localValue = local[field];
      const remoteValue = remote[field];

      if (localValue === undefined || remoteValue === undefined) return false;
      if (localValue === null || remoteValue === null) return false;

      return JSON.stringify(localValue) !== JSON.stringify(remoteValue);
    });
  }

  private parseSkillContent(content: string, skillId: string): Skill {
    // Parse YAML frontmatter and markdown
    // This is a simplified parser - the real one is in FilesystemStorageAdapter

    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

    if (!frontmatterMatch) {
      throw new Error(`Invalid skill file format for ${skillId}`);
    }

    const [, frontmatter, body] = frontmatterMatch;

    // Simple YAML parsing (for common fields)
    const metadata: Record<string, any> = {};
    for (const line of frontmatter.split('\n')) {
      const match = line.match(/^(\w+):\s*(.+)$/);
      if (match) {
        const [, key, value] = match;
        // Handle quoted strings
        if (value.startsWith('"') && value.endsWith('"')) {
          metadata[key] = value.slice(1, -1);
        } else if (value.startsWith("'") && value.endsWith("'")) {
          metadata[key] = value.slice(1, -1);
        } else {
          metadata[key] = value;
        }
      }
    }

    // Build skill object
    return {
      id: skillId,
      name: metadata.name || skillId,
      version: metadata.version || '1.0.0',
      description: metadata.description || '',
      problem: this.extractSection(body, 'Problem') || '',
      solution: this.extractSection(body, 'Solution') || '',
      verification: this.extractSection(body, 'Verification') || '',
      triggerConditions: [],
      examples: [],
      notes: this.extractSection(body, 'Notes'),
      author: metadata.author || 'unknown',
      tags: metadata.tags ? metadata.tags.split(',').map((t: string) => t.trim()) : [],
      createdAt: metadata.created ? new Date(metadata.created) : new Date(),
      updatedAt: metadata.updated ? new Date(metadata.updated) : new Date(),
      status: isValidStatus(metadata.status) ? metadata.status : 'active',
      metrics: {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
    };
  }

  private extractSection(content: string, heading: string): string | undefined {
    const regex = new RegExp(
      `## ${heading}\\n([\\s\\S]*?)(?=\\n## |$)`,
      'i'
    );
    const match = content.match(regex);
    return match ? match[1].trim() : undefined;
  }

  private async writeSkill(skill: Skill): Promise<void> {
    const skillPath = this.getSkillFilePath(skill.id);
    const fullPath = path.join(this.repoPath, skillPath);

    // Ensure directory exists
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });

    // Build content
    const content = this.buildSkillContent(skill);
    await fs.promises.writeFile(fullPath, content, 'utf-8');
  }

  private buildSkillContent(skill: Skill): string {
    const frontmatter = [
      '---',
      `name: "${skill.name}"`,
      `version: "${skill.version}"`,
      `status: ${skill.status}`,
      `author: "${skill.author}"`,
      `tags: ${skill.tags.join(', ')}`,
      `created: ${skill.createdAt.toISOString()}`,
      `updated: ${skill.updatedAt.toISOString()}`,
      '---',
    ].join('\n');

    const body = [
      `# ${skill.name}`,
      '',
      skill.description,
      '',
      '## Problem',
      '',
      skill.problem,
      '',
      '## Solution',
      '',
      skill.solution,
      '',
      '## Verification',
      '',
      skill.verification,
    ];

    if (skill.notes) {
      body.push('', '## Notes', '', skill.notes);
    }

    return `${frontmatter}\n\n${body.join('\n')}\n`;
  }

  private buildCommitMessage(
    customMessage: string | undefined,
    files: string[]
  ): string {
    const skillIds = files
      .map((f) => this.extractSkillIdFromPath(f))
      .filter((id): id is string => id !== null);

    const defaultMessage =
      skillIds.length === 1
        ? `Update skill: ${skillIds[0]}`
        : `Update ${skillIds.length} skills: ${skillIds.join(', ')}`;

    const header = customMessage || defaultMessage;
    const agentId = this.config.agent.id;
    const environment = this.config.agent.environment || 'default';

    return [
      `[agent:${agentId}] ${header}`,
      '',
      `---`,
      `Agent: ${agentId}`,
      `Environment: ${environment}`,
      `Sync-Version: 1.0.0`,
    ].join('\n');
  }

  private async updateSyncState(): Promise<void> {
    const commitHash = await this.git!.revparse(['HEAD']);

    const state: SyncState = {
      lastSyncCommit: commitHash.trim(),
      lastSyncTime: new Date(),
      agent: this.config.agent,
      skills: {},
    };

    // Update state for all skills in the repo
    const skillsPath = path.join(this.repoPath, this.getSkillsPath());
    if (fs.existsSync(skillsPath)) {
      const dirs = await fs.promises.readdir(skillsPath);
      for (const dir of dirs) {
        const skillPath = path.join(skillsPath, dir, 'SKILL.md');
        if (fs.existsSync(skillPath)) {
          try {
            const content = await fs.promises.readFile(skillPath, 'utf-8');
            const skill = this.parseSkillContent(content, dir);
            state.skills[dir] = {
              localHash: this.hashSkill(skill),
              syncedAt: new Date(),
              syncedVersion: skill.version,
            };
          } catch {
            // Skip invalid skills
          }
        }
      }
    }

    await this.conflictStore.saveState(state);
  }

  private hashSkill(skill: Skill): string {
    const content = JSON.stringify({
      problem: skill.problem,
      solution: skill.solution,
      verification: skill.verification,
      triggerConditions: skill.triggerConditions,
      examples: skill.examples,
      tags: skill.tags,
      notes: skill.notes,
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

/**
 * Create a GitSyncAdapter instance
 */
export function createGitSyncAdapter(
  options: GitSyncAdapterOptions
): GitSyncAdapter {
  return new GitSyncAdapter(options);
}
