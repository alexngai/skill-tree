/**
 * Remote Store
 *
 * Persists remote configurations to disk in .skillbank/remotes.json.
 * Provides CRUD operations for managing federated remote repositories.
 */

import * as fs from 'fs';
import * as path from 'path';
import type {
  FederatedRemoteConfig,
  PersistedRemotes,
  RemoteState,
} from './types.js';

/**
 * Default file name for persisted remotes
 */
const REMOTES_FILE = 'remotes.json';

/**
 * Options for creating a RemoteStore
 */
export interface RemoteStoreOptions {
  /** Base path for the skill bank (where .skillbank/ will be created) */
  basePath: string;
}

/**
 * RemoteStore manages persisted remote configurations.
 *
 * Storage location: {basePath}/.skillbank/remotes.json
 */
export class RemoteStore {
  private basePath: string;
  private configDir: string;
  private configPath: string;
  private remotes: Map<string, FederatedRemoteConfig> = new Map();
  private initialized = false;

  constructor(options: RemoteStoreOptions) {
    this.basePath = options.basePath;
    this.configDir = path.join(this.basePath, '.skillbank');
    this.configPath = path.join(this.configDir, REMOTES_FILE);
  }

  /**
   * Initialize the store, loading existing configuration
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Ensure .skillbank directory exists
    await fs.promises.mkdir(this.configDir, { recursive: true });

    // Load existing configuration if present
    if (fs.existsSync(this.configPath)) {
      await this.load();
    }

    this.initialized = true;
  }

  /**
   * Ensure store is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('RemoteStore not initialized. Call initialize() first.');
    }
  }

  /**
   * Load remotes from disk
   */
  private async load(): Promise<void> {
    try {
      const content = await fs.promises.readFile(this.configPath, 'utf-8');
      const data: PersistedRemotes = JSON.parse(content);

      // Validate version
      if (data.version !== 1) {
        throw new Error(`Unsupported remotes file version: ${data.version}`);
      }

      // Load remotes, re-validating each so a planted/edited remotes.json
      // can't inject bad names, urls, or branch values.
      this.remotes.clear();
      for (const [name, config] of Object.entries(data.remotes)) {
        if (!this.isValidRemoteName(name)) {
          console.warn(`Skipping remote with invalid name in remotes.json: ${name}`);
          continue;
        }
        try {
          this.validateConfig(config);
        } catch (err) {
          console.warn(
            `Skipping invalid remote "${name}" from remotes.json: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
          continue;
        }
        this.remotes.set(name, config);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
      // File doesn't exist, start with empty remotes
      this.remotes.clear();
    }
  }

  /**
   * Save remotes to disk
   */
  private async save(): Promise<void> {
    const data: PersistedRemotes = {
      version: 1,
      remotes: Object.fromEntries(this.remotes),
      updatedAt: new Date().toISOString(),
    };

    const content = JSON.stringify(data, null, 2);
    await fs.promises.writeFile(this.configPath, content, 'utf-8');
  }

  /**
   * Add a remote
   */
  async addRemote(name: string, config: FederatedRemoteConfig): Promise<void> {
    this.ensureInitialized();

    // Validate name
    if (!this.isValidRemoteName(name)) {
      throw new Error(
        `Invalid remote name: ${name}. Use lowercase letters, numbers, and hyphens.`
      );
    }

    // Check for duplicates
    if (this.remotes.has(name)) {
      throw new Error(`Remote already exists: ${name}`);
    }

    // Validate config
    this.validateConfig(config);

    // Set defaults
    const normalizedConfig: FederatedRemoteConfig = {
      ...config,
      branch: config.branch || 'main',
      skillsPath: config.skillsPath || 'skills/',
      localCache: config.localCache || path.join(this.basePath, '.remotes', name),
    };

    this.remotes.set(name, normalizedConfig);
    await this.save();
  }

  /**
   * Remove a remote
   */
  async removeRemote(name: string): Promise<boolean> {
    this.ensureInitialized();

    if (!this.remotes.has(name)) {
      return false;
    }

    this.remotes.delete(name);
    await this.save();
    return true;
  }

  /**
   * Get a remote configuration
   */
  getRemote(name: string): FederatedRemoteConfig | undefined {
    this.ensureInitialized();
    return this.remotes.get(name);
  }

  /**
   * Check if a remote exists
   */
  hasRemote(name: string): boolean {
    this.ensureInitialized();
    return this.remotes.has(name);
  }

  /**
   * List all remote names
   */
  listRemotes(): string[] {
    this.ensureInitialized();
    return Array.from(this.remotes.keys());
  }

  /**
   * List all remotes with their configurations
   */
  listRemotesWithConfig(): Array<{ name: string; config: FederatedRemoteConfig }> {
    this.ensureInitialized();
    return Array.from(this.remotes.entries()).map(([name, config]) => ({
      name,
      config,
    }));
  }

  /**
   * Update a remote configuration
   */
  async updateRemote(
    name: string,
    updates: Partial<FederatedRemoteConfig>
  ): Promise<void> {
    this.ensureInitialized();

    const existing = this.remotes.get(name);
    if (!existing) {
      throw new Error(`Remote not found: ${name}`);
    }

    const updated: FederatedRemoteConfig = {
      ...existing,
      ...updates,
    };

    this.validateConfig(updated);
    this.remotes.set(name, updated);
    await this.save();
  }

  /**
   * Get the local cache path for a remote
   */
  getCachePath(name: string): string {
    this.ensureInitialized();

    const config = this.remotes.get(name);
    if (!config) {
      throw new Error(`Remote not found: ${name}`);
    }

    return config.localCache || path.join(this.basePath, '.remotes', name);
  }

  /**
   * Validate a remote name
   */
  private isValidRemoteName(name: string): boolean {
    return /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(name);
  }

  /**
   * Validate remote configuration
   */
  private validateConfig(config: FederatedRemoteConfig): void {
    if (!config.url) {
      throw new Error('Remote URL is required');
    }

    if (!['read-only', 'read-write'].includes(config.access)) {
      throw new Error(`Invalid access level: ${config.access}`);
    }

    // Validate URL format (basic check)
    if (!this.isValidUrl(config.url)) {
      throw new Error(`Invalid remote URL: ${config.url}`);
    }

    // Validate branch name if provided (defense-in-depth against arg/metachar injection)
    if (config.branch !== undefined && !/^[A-Za-z0-9._/-]+$/.test(config.branch)) {
      throw new Error(`Invalid branch name: ${config.branch}`);
    }
  }

  /**
   * Basic URL validation
   */
  private isValidUrl(url: string): boolean {
    // Defense-in-depth: reject shell/control metacharacters and whitespace,
    // even though git ops no longer run through a shell.
    if (/[$`;|&<>()\s]/.test(url) || url.includes('\n') || url.includes('\r')) {
      return false;
    }

    // Git SSH URL (scp-like syntax): git@host:path
    if (url.match(/^git@[^:]+:.+/)) {
      return true;
    }

    // Explicit ssh:// URL
    if (url.startsWith('ssh://')) {
      return true;
    }

    // HTTPS URL
    if (url.match(/^https?:\/\/.+/)) {
      return true;
    }

    // Local path
    if (url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) {
      return true;
    }

    return false;
  }
}

/**
 * Create a RemoteStore instance
 */
export function createRemoteStore(options: RemoteStoreOptions): RemoteStore {
  return new RemoteStore(options);
}
