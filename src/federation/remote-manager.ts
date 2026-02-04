/**
 * Remote Manager
 *
 * Handles git operations for remote repositories:
 * - Cloning remote repos to local cache
 * - Fetching updates
 * - Reading skills from cached repos
 * - Writing skills to writable remotes
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync, exec } from 'child_process';
import { promisify } from 'util';
import type { Skill, SkillFilter } from '../types.js';
import type {
  FederatedRemoteConfig,
  RemoteState,
} from './types.js';
import { RemoteStore } from './remote-store.js';

const execAsync = promisify(exec);

/**
 * Options for creating a RemoteManager
 */
export interface RemoteManagerOptions {
  /** Base path for the skill bank */
  basePath: string;

  /** Remote store instance */
  remoteStore: RemoteStore;

  /** Timeout for git operations in ms (default: 60000) */
  gitTimeout?: number;
}

/**
 * RemoteManager handles git operations for federated remotes.
 *
 * Directory structure:
 * {basePath}/
 *   .remotes/
 *     {remote-name}/     <- git clone of remote repo
 *       skills/          <- skills directory in repo
 *         skill-id/
 *           SKILL.md
 */
export class RemoteManager {
  private basePath: string;
  private remotesDir: string;
  private remoteStore: RemoteStore;
  private gitTimeout: number;
  private initialized = false;

  /** Cache of remote states */
  private stateCache: Map<string, RemoteState> = new Map();

  constructor(options: RemoteManagerOptions) {
    this.basePath = options.basePath;
    this.remotesDir = path.join(this.basePath, '.remotes');
    this.remoteStore = options.remoteStore;
    this.gitTimeout = options.gitTimeout || 60000;
  }

  /**
   * Initialize the manager
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Ensure .remotes directory exists
    await fs.promises.mkdir(this.remotesDir, { recursive: true });

    this.initialized = true;
  }

  /**
   * Ensure manager is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('RemoteManager not initialized. Call initialize() first.');
    }
  }

  // ===========================================================================
  // Remote Operations
  // ===========================================================================

  /**
   * Refresh a remote (clone if not exists, fetch if exists)
   */
  async refreshRemote(name: string): Promise<RemoteState> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(name);
    if (!config) {
      throw new Error(`Remote not found: ${name}`);
    }

    const cachePath = this.getCachePath(name);

    try {
      if (await this.isGitRepo(cachePath)) {
        // Fetch latest
        await this.gitFetch(cachePath, config);
      } else {
        // Clone fresh
        await this.gitClone(name, config);
      }

      // Count skills
      const skillCount = await this.countSkillsInCache(name);

      const state: RemoteState = {
        name,
        config,
        lastFetched: new Date(),
        status: 'connected',
        skillCount,
      };

      this.stateCache.set(name, state);
      return state;
    } catch (error) {
      const state: RemoteState = {
        name,
        config,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      };

      this.stateCache.set(name, state);
      throw error;
    }
  }

  /**
   * Get the state of a remote
   */
  async getRemoteState(name: string): Promise<RemoteState> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(name);
    if (!config) {
      throw new Error(`Remote not found: ${name}`);
    }

    // Return cached state if available
    const cached = this.stateCache.get(name);
    if (cached) {
      return cached;
    }

    const cachePath = this.getCachePath(name);

    // Check if we have a valid cache
    if (await this.isGitRepo(cachePath)) {
      const skillCount = await this.countSkillsInCache(name);
      const state: RemoteState = {
        name,
        config,
        status: 'connected',
        skillCount,
      };
      this.stateCache.set(name, state);
      return state;
    }

    return {
      name,
      config,
      status: 'unknown',
    };
  }

  /**
   * Delete the local cache for a remote
   */
  async deleteCache(name: string): Promise<void> {
    this.ensureInitialized();

    const cachePath = this.getCachePath(name);
    if (fs.existsSync(cachePath)) {
      await fs.promises.rm(cachePath, { recursive: true });
    }

    this.stateCache.delete(name);
  }

  // ===========================================================================
  // Skill Operations
  // ===========================================================================

  /**
   * List skills from a remote
   */
  async listSkills(name: string, filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(name);
    if (!config) {
      throw new Error(`Remote not found: ${name}`);
    }

    const skillsPath = this.getSkillsPath(name);

    // Ensure cache exists
    if (!fs.existsSync(skillsPath)) {
      await this.refreshRemote(name);
    }

    const skills: Skill[] = [];

    try {
      const entries = await fs.promises.readdir(skillsPath, { withFileTypes: true });

      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) {
          continue;
        }

        const skill = await this.readSkillFromCache(name, entry.name);
        if (skill) {
          skills.push(skill);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    return this.applyFilter(skills, filter);
  }

  /**
   * Get a single skill from a remote
   */
  async getSkill(remoteName: string, skillId: string): Promise<Skill | null> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(remoteName);
    if (!config) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    const skillsPath = this.getSkillsPath(remoteName);

    // Ensure cache exists
    if (!fs.existsSync(skillsPath)) {
      await this.refreshRemote(remoteName);
    }

    return this.readSkillFromCache(remoteName, skillId);
  }

  /**
   * Write a skill to a writable remote
   */
  async writeSkill(remoteName: string, skill: Skill): Promise<string> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(remoteName);
    if (!config) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    if (config.access !== 'read-write') {
      throw new Error(`Remote ${remoteName} is read-only`);
    }

    const skillsPath = this.getSkillsPath(remoteName);
    const skillDir = path.join(skillsPath, skill.id);

    // Ensure skill directory exists
    await fs.promises.mkdir(skillDir, { recursive: true });

    // Write skill file
    const content = this.serializeSkill(skill);
    const skillPath = path.join(skillDir, 'SKILL.md');
    await fs.promises.writeFile(skillPath, content, 'utf-8');

    return skillPath;
  }

  /**
   * Delete a skill from a writable remote
   */
  async deleteSkill(remoteName: string, skillId: string): Promise<boolean> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(remoteName);
    if (!config) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    if (config.access !== 'read-write') {
      throw new Error(`Remote ${remoteName} is read-only`);
    }

    const skillsPath = this.getSkillsPath(remoteName);
    const skillDir = path.join(skillsPath, skillId);

    if (!fs.existsSync(skillDir)) {
      return false;
    }

    await fs.promises.rm(skillDir, { recursive: true });
    return true;
  }

  /**
   * Commit and push changes to a remote
   */
  async commitAndPush(
    remoteName: string,
    message: string
  ): Promise<{ commitHash: string }> {
    this.ensureInitialized();

    const config = this.remoteStore.getRemote(remoteName);
    if (!config) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    if (config.access !== 'read-write') {
      throw new Error(`Remote ${remoteName} is read-only`);
    }

    const cachePath = this.getCachePath(remoteName);

    // Stage all changes
    await this.runGit(cachePath, ['add', '-A']);

    // Commit
    await this.runGit(cachePath, ['commit', '-m', message]);

    // Get commit hash
    const { stdout: hash } = await this.runGit(cachePath, ['rev-parse', 'HEAD']);

    // Push
    const branch = config.branch || 'main';
    await this.runGit(cachePath, ['push', 'origin', branch]);

    return { commitHash: hash.trim() };
  }

  // ===========================================================================
  // Private Helpers - Git Operations
  // ===========================================================================

  /**
   * Clone a remote repository
   */
  private async gitClone(name: string, config: FederatedRemoteConfig): Promise<void> {
    const cachePath = this.getCachePath(name);

    // Remove existing cache if corrupted
    if (fs.existsSync(cachePath)) {
      await fs.promises.rm(cachePath, { recursive: true });
    }

    const branch = config.branch || 'main';
    await this.runGit(this.remotesDir, [
      'clone',
      '--branch', branch,
      '--single-branch',
      '--depth', '1',
      config.url,
      name,
    ]);
  }

  /**
   * Fetch latest from remote
   */
  private async gitFetch(cachePath: string, config: FederatedRemoteConfig): Promise<void> {
    const branch = config.branch || 'main';
    await this.runGit(cachePath, ['fetch', 'origin', branch]);
    await this.runGit(cachePath, ['reset', '--hard', `origin/${branch}`]);
  }

  /**
   * Check if a path is a git repository
   */
  private async isGitRepo(dir: string): Promise<boolean> {
    if (!fs.existsSync(dir)) {
      return false;
    }

    try {
      await this.runGit(dir, ['rev-parse', '--git-dir']);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Run a git command
   */
  private async runGit(
    cwd: string,
    args: string[]
  ): Promise<{ stdout: string; stderr: string }> {
    const command = `git ${args.map(a => `"${a}"`).join(' ')}`;

    try {
      const result = await execAsync(command, {
        cwd,
        timeout: this.gitTimeout,
        maxBuffer: 10 * 1024 * 1024, // 10MB
      });
      return result;
    } catch (error) {
      const err = error as Error & { stdout?: string; stderr?: string };
      throw new Error(
        `Git command failed: ${command}\n${err.stderr || err.message}`
      );
    }
  }

  // ===========================================================================
  // Private Helpers - Skill I/O
  // ===========================================================================

  /**
   * Get the cache path for a remote
   */
  private getCachePath(name: string): string {
    return path.join(this.remotesDir, name);
  }

  /**
   * Get the skills directory path in a remote's cache
   */
  private getSkillsPath(name: string): string {
    const config = this.remoteStore.getRemote(name);
    const skillsPath = config?.skillsPath || 'skills/';
    return path.join(this.getCachePath(name), skillsPath);
  }

  /**
   * Count skills in a remote's cache
   */
  private async countSkillsInCache(name: string): Promise<number> {
    const skillsPath = this.getSkillsPath(name);

    try {
      const entries = await fs.promises.readdir(skillsPath, { withFileTypes: true });
      return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  /**
   * Read a skill from the cache
   */
  private async readSkillFromCache(
    remoteName: string,
    skillId: string
  ): Promise<Skill | null> {
    const skillsPath = this.getSkillsPath(remoteName);
    const skillDir = path.join(skillsPath, skillId);
    const skillPath = path.join(skillDir, 'SKILL.md');

    if (!fs.existsSync(skillPath)) {
      return null;
    }

    try {
      const content = await fs.promises.readFile(skillPath, 'utf-8');
      return this.parseSkillContent(content, skillId);
    } catch {
      return null;
    }
  }

  /**
   * Parse skill content from SKILL.md format
   */
  private parseSkillContent(content: string, skillId: string): Skill {
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

    if (!frontmatterMatch) {
      throw new Error(`Invalid skill file format for ${skillId}`);
    }

    const [, frontmatter, body] = frontmatterMatch;

    // Parse YAML frontmatter (simple key: value parsing)
    const metadata = this.parseYamlFrontmatter(frontmatter);

    return {
      id: skillId,
      name: metadata.name || skillId,
      version: metadata.version || '1.0.0',
      description: metadata.description || '',
      problem: this.extractSection(body, 'Problem') || '',
      solution: this.extractSection(body, 'Solution') || '',
      verification: this.extractSection(body, 'Verification') || '',
      triggerConditions: this.parseTriggerConditions(metadata.triggers),
      examples: this.parseExamples(body),
      notes: this.extractSection(body, 'Notes'),
      author: metadata.author || 'unknown',
      tags: this.parseTags(metadata.tags),
      createdAt: metadata.created ? new Date(metadata.created) : new Date(),
      updatedAt: metadata.updated ? new Date(metadata.updated) : new Date(),
      status: (metadata.status as 'draft' | 'active' | 'deprecated' | 'experimental') || 'active',
      metrics: {
        usageCount: parseInt(metadata.usageCount) || 0,
        successRate: parseFloat(metadata.successRate) || 0,
        feedbackScores: [],
      },
    };
  }

  /**
   * Parse YAML frontmatter (simple implementation)
   */
  private parseYamlFrontmatter(frontmatter: string): Record<string, string> {
    const metadata: Record<string, string> = {};

    for (const line of frontmatter.split('\n')) {
      const match = line.match(/^(\w+):\s*(.+)$/);
      if (match) {
        let [, key, value] = match;
        // Remove quotes
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        metadata[key] = value;
      }
    }

    return metadata;
  }

  /**
   * Extract a section from markdown body
   */
  private extractSection(content: string, heading: string): string | undefined {
    const regex = new RegExp(`## ${heading}\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
    const match = content.match(regex);
    return match ? match[1].trim() : undefined;
  }

  /**
   * Parse trigger conditions from metadata
   */
  private parseTriggerConditions(
    triggers: string | undefined
  ): Array<{ type: 'error' | 'pattern' | 'context' | 'keyword' | 'custom'; value: string }> {
    if (!triggers) return [];

    try {
      // Try to parse as JSON array
      if (triggers.startsWith('[')) {
        return JSON.parse(triggers);
      }
      // Single trigger as string
      return [{ type: 'keyword', value: triggers }];
    } catch {
      return [];
    }
  }

  /**
   * Parse tags from metadata
   */
  private parseTags(tags: string | undefined): string[] {
    if (!tags) return [];
    return tags.split(',').map(t => t.trim()).filter(Boolean);
  }

  /**
   * Parse examples from body
   */
  private parseExamples(
    body: string
  ): Array<{ scenario: string; before: string; after: string }> {
    // TODO: Implement example parsing
    return [];
  }

  /**
   * Serialize a skill to SKILL.md format
   */
  private serializeSkill(skill: Skill): string {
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

  /**
   * Apply filter to skills list
   */
  private applyFilter(skills: Skill[], filter?: SkillFilter): Skill[] {
    if (!filter) return skills;

    return skills.filter(skill => {
      // Status filter
      if (filter.status && !filter.status.includes(skill.status)) {
        return false;
      }

      // Tags filter
      if (filter.tags && !filter.tags.some(tag => skill.tags.includes(tag))) {
        return false;
      }

      // Author filter
      if (filter.author && skill.author !== filter.author) {
        return false;
      }

      // Success rate filter
      if (
        filter.minSuccessRate !== undefined &&
        skill.metrics.successRate < filter.minSuccessRate
      ) {
        return false;
      }

      // Date filters
      if (filter.createdAfter && skill.createdAt < filter.createdAfter) {
        return false;
      }
      if (filter.createdBefore && skill.createdAt > filter.createdBefore) {
        return false;
      }

      return true;
    });
  }
}

/**
 * Create a RemoteManager instance
 */
export function createRemoteManager(options: RemoteManagerOptions): RemoteManager {
  return new RemoteManager(options);
}
