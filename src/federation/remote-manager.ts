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
import {
  SkilltreeConfig,
  loadSkilltreeConfig,
  isSkillFile,
  shouldExclude,
  DEFAULT_CONFIG,
} from './skilltree-config.js';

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
/**
 * Discovered skill location
 */
interface DiscoveredSkill {
  /** Skill ID (derived from path) */
  id: string;
  /** Full path to the SKILL.md file */
  filePath: string;
  /** Directory containing the skill */
  directory: string;
}

export class RemoteManager {
  private basePath: string;
  private remotesDir: string;
  private remoteStore: RemoteStore;
  private gitTimeout: number;
  private initialized = false;

  /** Cache of remote states */
  private stateCache: Map<string, RemoteState> = new Map();

  /** Cache of skilltree configs per remote */
  private configCache: Map<string, SkilltreeConfig> = new Map();

  /** Cache of discovered skill locations per remote */
  private discoveryCache: Map<string, DiscoveredSkill[]> = new Map();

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

      // Invalidate caches after fetching new data
      this.invalidateCaches(name);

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
    this.invalidateCaches(name);
  }

  // ===========================================================================
  // Skill Operations
  // ===========================================================================

  /**
   * List skills from a remote
   */
  async listSkills(name: string, filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    const remoteConfig = this.remoteStore.getRemote(name);
    if (!remoteConfig) {
      throw new Error(`Remote not found: ${name}`);
    }

    const cachePath = this.getCachePath(name);

    // Ensure cache exists
    if (!fs.existsSync(cachePath)) {
      await this.refreshRemote(name);
    }

    // Discover all skills in the repo
    const discovered = await this.discoverSkills(name);
    const skills: Skill[] = [];

    for (const location of discovered) {
      try {
        const content = await fs.promises.readFile(location.filePath, 'utf-8');
        const skill = this.parseSkillContent(content, location.id);
        skills.push(skill);
      } catch (error) {
        // Skip unreadable skills
        console.warn(`Failed to read skill at ${location.filePath}:`, error);
      }
    }

    return this.applyFilter(skills, filter);
  }

  /**
   * Get a single skill from a remote
   */
  async getSkill(remoteName: string, skillId: string): Promise<Skill | null> {
    this.ensureInitialized();

    const remoteConfig = this.remoteStore.getRemote(remoteName);
    if (!remoteConfig) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    const cachePath = this.getCachePath(remoteName);

    // Ensure cache exists
    if (!fs.existsSync(cachePath)) {
      await this.refreshRemote(remoteName);
    }

    // Find the skill in discovered locations
    const discovered = await this.discoverSkills(remoteName);
    const location = discovered.find(d => d.id === skillId);

    if (!location) {
      return null;
    }

    try {
      const content = await fs.promises.readFile(location.filePath, 'utf-8');
      return this.parseSkillContent(content, location.id);
    } catch {
      return null;
    }
  }

  /**
   * Write a skill to a writable remote
   */
  async writeSkill(remoteName: string, skill: Skill): Promise<string> {
    this.ensureInitialized();

    const remoteConfig = this.remoteStore.getRemote(remoteName);
    if (!remoteConfig) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    if (remoteConfig.access !== 'read-write') {
      throw new Error(`Remote ${remoteName} is read-only`);
    }

    // Determine where to write skills
    const skillsPath = await this.getWritePath(remoteName);
    const skillDir = path.join(skillsPath, skill.id);

    // Ensure skill directory exists
    await fs.promises.mkdir(skillDir, { recursive: true });

    // Write skill file
    const content = this.serializeSkill(skill);
    const skillPath = path.join(skillDir, 'SKILL.md');
    await fs.promises.writeFile(skillPath, content, 'utf-8');

    // Invalidate discovery cache since we added a new skill
    this.discoveryCache.delete(remoteName);

    return skillPath;
  }

  /**
   * Delete a skill from a writable remote
   */
  async deleteSkill(remoteName: string, skillId: string): Promise<boolean> {
    this.ensureInitialized();

    const remoteConfig = this.remoteStore.getRemote(remoteName);
    if (!remoteConfig) {
      throw new Error(`Remote not found: ${remoteName}`);
    }

    if (remoteConfig.access !== 'read-write') {
      throw new Error(`Remote ${remoteName} is read-only`);
    }

    // Find the skill location
    const discovered = await this.discoverSkills(remoteName);
    const location = discovered.find(d => d.id === skillId);

    if (!location) {
      return false;
    }

    await fs.promises.rm(location.directory, { recursive: true });

    // Invalidate discovery cache
    this.discoveryCache.delete(remoteName);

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
  // Private Helpers - Skill Discovery
  // ===========================================================================

  /**
   * Get the cache path for a remote
   */
  private getCachePath(name: string): string {
    return path.join(this.remotesDir, name);
  }

  /**
   * Load and cache the .skilltree config for a remote
   */
  private async getSkilltreeConfig(remoteName: string): Promise<SkilltreeConfig> {
    const cached = this.configCache.get(remoteName);
    if (cached) {
      return cached;
    }

    const cachePath = this.getCachePath(remoteName);
    const config = await loadSkilltreeConfig(cachePath);
    this.configCache.set(remoteName, config);
    return config;
  }

  /**
   * Discover all skills in a remote repository
   */
  private async discoverSkills(remoteName: string): Promise<DiscoveredSkill[]> {
    // Check cache first
    const cached = this.discoveryCache.get(remoteName);
    if (cached) {
      return cached;
    }

    const cachePath = this.getCachePath(remoteName);
    const config = await this.getSkilltreeConfig(remoteName);
    const discovered: DiscoveredSkill[] = [];

    if (config.discovery === 'explicit' && config.paths) {
      // Only look in explicit paths
      for (const searchPath of config.paths) {
        await this.discoverInPath(
          cachePath,
          path.join(cachePath, searchPath),
          config,
          discovered
        );
      }
    } else if (config.discovery === 'hybrid' && config.paths) {
      // Look in explicit paths first
      for (const searchPath of config.paths) {
        await this.discoverInPath(
          cachePath,
          path.join(cachePath, searchPath),
          config,
          discovered
        );
      }
      // Then scan entire repo
      await this.scanForSkills(cachePath, cachePath, config, discovered);
    } else {
      // Default: scan entire repo
      await this.scanForSkills(cachePath, cachePath, config, discovered);
    }

    this.discoveryCache.set(remoteName, discovered);
    return discovered;
  }

  /**
   * Discover skills in a specific path (may be a directory or file)
   */
  private async discoverInPath(
    repoRoot: string,
    searchPath: string,
    config: SkilltreeConfig,
    discovered: DiscoveredSkill[]
  ): Promise<void> {
    try {
      const stat = await fs.promises.stat(searchPath);

      if (stat.isFile()) {
        // Direct file path
        if (isSkillFile(path.basename(searchPath), config.skillFilePatterns)) {
          const id = this.deriveSkillId(repoRoot, searchPath);
          if (!discovered.some(d => d.id === id)) {
            discovered.push({
              id,
              filePath: searchPath,
              directory: path.dirname(searchPath),
            });
          }
        }
      } else if (stat.isDirectory()) {
        // Directory - look for skill files or subdirectories
        await this.scanForSkills(repoRoot, searchPath, config, discovered);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  /**
   * Recursively scan a directory for skill files
   */
  private async scanForSkills(
    repoRoot: string,
    dir: string,
    config: SkilltreeConfig,
    discovered: DiscoveredSkill[]
  ): Promise<void> {
    const relativePath = path.relative(repoRoot, dir);

    // Check exclusions
    if (relativePath && shouldExclude(relativePath, config.exclude || [])) {
      return;
    }

    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });

      // First, check for skill files in this directory
      for (const entry of entries) {
        if (entry.isFile() && isSkillFile(entry.name, config.skillFilePatterns)) {
          const filePath = path.join(dir, entry.name);
          const id = this.deriveSkillId(repoRoot, filePath);

          if (!discovered.some(d => d.id === id)) {
            discovered.push({
              id,
              filePath,
              directory: dir,
            });
          }
        }
      }

      // Then recurse into subdirectories
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          await this.scanForSkills(
            repoRoot,
            path.join(dir, entry.name),
            config,
            discovered
          );
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  /**
   * Derive a skill ID from its file path
   *
   * Strategy:
   * 1. If skill is in a directory, use the directory name
   * 2. If skill file is named like "foo.skill.md", use "foo"
   * 3. Otherwise, use relative path without extension
   */
  private deriveSkillId(repoRoot: string, filePath: string): string {
    const dir = path.dirname(filePath);
    const filename = path.basename(filePath);
    const dirName = path.basename(dir);

    // If in a dedicated skill directory (not repo root)
    if (dir !== repoRoot) {
      // Check if this is a pattern like "skillname.skill.md"
      const skillMatch = filename.match(/^(.+)\.skill\.md$/i);
      if (skillMatch) {
        return skillMatch[1];
      }

      // Standard case: use directory name as skill ID
      // Unless it's a common directory name like "skills"
      const commonDirs = ['skills', 'skill', 'playbooks', 'recipes'];
      if (!commonDirs.includes(dirName.toLowerCase())) {
        return dirName;
      }
    }

    // Fall back to relative path-based ID
    const relativePath = path.relative(repoRoot, filePath);
    const withoutExt = relativePath.replace(/\.(skill\.)?md$/i, '');
    return withoutExt.replace(/[\/\\]/g, '-');
  }

  /**
   * Get the path to write new skills to
   */
  private async getWritePath(remoteName: string): Promise<string> {
    const cachePath = this.getCachePath(remoteName);
    const config = await this.getSkilltreeConfig(remoteName);

    // If explicit paths are configured, use the first one
    if (config.paths && config.paths.length > 0) {
      return path.join(cachePath, config.paths[0]);
    }

    // Check for common skill directories
    const commonDirs = ['skills', 'skill', 'playbooks', '.skills'];
    for (const dir of commonDirs) {
      const dirPath = path.join(cachePath, dir);
      if (fs.existsSync(dirPath)) {
        return dirPath;
      }
    }

    // Default to 'skills/' directory
    const defaultPath = path.join(cachePath, 'skills');
    await fs.promises.mkdir(defaultPath, { recursive: true });
    return defaultPath;
  }

  /**
   * Count skills in a remote's cache
   */
  private async countSkillsInCache(name: string): Promise<number> {
    try {
      const discovered = await this.discoverSkills(name);
      return discovered.length;
    } catch {
      return 0;
    }
  }

  /**
   * Invalidate caches for a remote (call after fetch/clone)
   */
  private invalidateCaches(remoteName: string): void {
    this.configCache.delete(remoteName);
    this.discoveryCache.delete(remoteName);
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
