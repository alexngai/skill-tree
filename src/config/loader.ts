/**
 * Configuration Loader
 * Loads and merges configuration from files and environment variables
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  SkillTreeConfig,
  PartialSkillTreeConfig,
  DEFAULT_CONFIG,
} from './types.js';

/**
 * Environment variable mappings
 */
const ENV_MAPPINGS: Record<string, string> = {
  GITHUB_TOKEN: 'indexer.github_token',
  ANTHROPIC_API_KEY: 'indexer.anthropic_key',
  SKILL_TREE_STORAGE_PATH: 'storage.path',
  SKILL_TREE_OUTPUT_FORMAT: 'cli.output_format',
  SKILL_TREE_QUIET: 'cli.quiet',
  SKILL_TREE_NO_COLOR: 'cli.color',
};

/**
 * Get the default config directory path
 */
export function getConfigDir(): string {
  return path.join(os.homedir(), '.skill-tree');
}

/**
 * Get the default config file path
 */
export function getConfigPath(): string {
  return path.join(getConfigDir(), 'config.yaml');
}

/**
 * Expand ~ to home directory in paths
 */
export function expandPath(filePath: string): string {
  if (filePath.startsWith('~/')) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  if (filePath.startsWith('~')) {
    return path.join(os.homedir(), filePath.slice(1));
  }
  return filePath;
}

/**
 * Substitute environment variables in a string
 * Supports ${VAR} and $VAR syntax
 */
export function substituteEnvVars(value: string): string {
  // Handle ${VAR} syntax
  let result = value.replace(/\$\{([^}]+)\}/g, (_, varName) => {
    return process.env[varName] || '';
  });

  // Handle $VAR syntax (not followed by {)
  result = result.replace(/\$([A-Z_][A-Z0-9_]*)/gi, (_, varName) => {
    return process.env[varName] || '';
  });

  return result;
}

/**
 * Recursively substitute environment variables in an object
 */
function substituteEnvVarsInObject<T>(obj: T): T {
  if (typeof obj === 'string') {
    return substituteEnvVars(obj) as T;
  }
  if (Array.isArray(obj)) {
    return obj.map(item => substituteEnvVarsInObject(item)) as T;
  }
  if (obj !== null && typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = substituteEnvVarsInObject(value);
    }
    return result as T;
  }
  return obj;
}

/**
 * Set a nested property using dot notation
 */
function setNestedProperty(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let current = obj;

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!(part in current)) {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }

  current[parts[parts.length - 1]] = value;
}

/**
 * Deep merge two objects
 */
function deepMerge<T extends Record<string, unknown>>(target: T, source: Partial<T>): T {
  const result = { ...target };

  for (const key of Object.keys(source) as (keyof T)[]) {
    const sourceValue = source[key];
    const targetValue = result[key];

    if (
      sourceValue !== undefined &&
      typeof sourceValue === 'object' &&
      sourceValue !== null &&
      !Array.isArray(sourceValue) &&
      typeof targetValue === 'object' &&
      targetValue !== null &&
      !Array.isArray(targetValue)
    ) {
      result[key] = deepMerge(
        targetValue as Record<string, unknown>,
        sourceValue as Record<string, unknown>
      ) as T[keyof T];
    } else if (sourceValue !== undefined) {
      result[key] = sourceValue as T[keyof T];
    }
  }

  return result;
}

/**
 * Parse YAML-like config (simple implementation)
 * For full YAML support, consider using js-yaml package
 */
export function parseSimpleYaml(content: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = content.split('\n');
  const stack: { indent: number; obj: Record<string, unknown> }[] = [{ indent: -1, obj: result }];

  for (const line of lines) {
    // Skip empty lines and comments
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    // Calculate indentation
    const indent = line.search(/\S/);

    // Pop stack until we find parent
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    const parent = stack[stack.length - 1].obj;

    // Parse key: value or key:
    const colonIndex = trimmed.indexOf(':');
    if (colonIndex === -1) continue;

    const key = trimmed.slice(0, colonIndex).trim();
    let value = trimmed.slice(colonIndex + 1).trim();

    if (value === '') {
      // Nested object
      const newObj: Record<string, unknown> = {};
      parent[key] = newObj;
      stack.push({ indent, obj: newObj });
    } else if (value.startsWith('[') && value.endsWith(']')) {
      // Inline array
      const items = value.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean);
      parent[key] = items.map(item => {
        // Remove quotes if present
        if ((item.startsWith('"') && item.endsWith('"')) ||
            (item.startsWith("'") && item.endsWith("'"))) {
          return item.slice(1, -1);
        }
        // Parse numbers and booleans
        if (item === 'true') return true;
        if (item === 'false') return false;
        const num = Number(item);
        if (!isNaN(num)) return num;
        return item;
      });
    } else {
      // Scalar value
      // Remove quotes if present
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      // Parse booleans and numbers
      if (value === 'true') {
        parent[key] = true;
      } else if (value === 'false') {
        parent[key] = false;
      } else {
        const num = Number(value);
        if (!isNaN(num) && value !== '') {
          parent[key] = num;
        } else {
          parent[key] = value;
        }
      }
    }
  }

  return result;
}

/**
 * Load configuration from file
 */
export function loadConfigFromFile(configPath: string): PartialSkillTreeConfig | null {
  const expandedPath = expandPath(configPath);

  if (!fs.existsSync(expandedPath)) {
    return null;
  }

  try {
    const content = fs.readFileSync(expandedPath, 'utf-8');
    const parsed = parseSimpleYaml(content);
    return substituteEnvVarsInObject(parsed) as PartialSkillTreeConfig;
  } catch (error) {
    console.error(`Warning: Failed to parse config file ${configPath}:`, error);
    return null;
  }
}

/**
 * Load configuration from environment variables
 */
export function loadConfigFromEnv(): PartialSkillTreeConfig {
  const config: Record<string, unknown> = {};

  for (const [envVar, configPath] of Object.entries(ENV_MAPPINGS)) {
    const value = process.env[envVar];
    if (value !== undefined) {
      // Special handling for boolean inversions
      if (envVar === 'SKILL_TREE_NO_COLOR') {
        setNestedProperty(config, configPath, value !== 'true' && value !== '1');
      } else if (envVar === 'SKILL_TREE_QUIET') {
        setNestedProperty(config, configPath, value === 'true' || value === '1');
      } else {
        setNestedProperty(config, configPath, value);
      }
    }
  }

  return config as PartialSkillTreeConfig;
}

/**
 * Configuration loader class
 */
export class ConfigLoader {
  private config: SkillTreeConfig;
  private configPath: string;
  private loaded: boolean = false;

  constructor(configPath?: string) {
    this.configPath = configPath || getConfigPath();
    this.config = { ...DEFAULT_CONFIG };
  }

  /**
   * Load configuration from all sources
   * Priority (highest to lowest):
   * 1. Environment variables
   * 2. Config file
   * 3. Default values
   */
  load(): SkillTreeConfig {
    if (this.loaded) {
      return this.config;
    }

    // Start with defaults
    let config = deepMerge({} as SkillTreeConfig, DEFAULT_CONFIG);

    // Apply file config
    const fileConfig = loadConfigFromFile(this.configPath);
    if (fileConfig) {
      config = deepMerge(config, fileConfig as Partial<SkillTreeConfig>);
    }

    // Apply environment variables (highest priority)
    const envConfig = loadConfigFromEnv();
    config = deepMerge(config, envConfig as Partial<SkillTreeConfig>);

    // Expand paths
    config.storage.path = expandPath(config.storage.path);

    this.config = config;
    this.loaded = true;

    return this.config;
  }

  /**
   * Get current configuration
   */
  getConfig(): SkillTreeConfig {
    if (!this.loaded) {
      return this.load();
    }
    return this.config;
  }

  /**
   * Override configuration with partial values
   */
  override(overrides: PartialSkillTreeConfig): SkillTreeConfig {
    this.config = deepMerge(this.getConfig(), overrides as Partial<SkillTreeConfig>);
    return this.config;
  }

  /**
   * Get a specific config value by path
   */
  get<T>(path: string): T | undefined {
    const parts = path.split('.');
    let current: unknown = this.getConfig();

    for (const part of parts) {
      if (current === null || typeof current !== 'object') {
        return undefined;
      }
      current = (current as Record<string, unknown>)[part];
    }

    return current as T;
  }

  /**
   * Check if config file exists
   */
  configFileExists(): boolean {
    return fs.existsSync(expandPath(this.configPath));
  }

  /**
   * Create default config file
   */
  createDefaultConfigFile(): void {
    const configDir = path.dirname(expandPath(this.configPath));

    // Ensure directory exists
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }

    const configContent = `# Skill Tree Configuration
# Generated by skill-tree

storage:
  # Path to .skilltree directory (skills stored as files, SQLite cache auto-generated)
  path: ~/.skill-tree

indexer:
  # GitHub token for API access (or use GITHUB_TOKEN env var)
  github_token: \${GITHUB_TOKEN}
  # Anthropic API key for classification (or use ANTHROPIC_API_KEY env var)
  anthropic_key: \${ANTHROPIC_API_KEY}
  sources: []
  batch_size: 10
  min_confidence: 0.7

matching:
  embedding_model: text-embedding-3-small
  similarity_threshold: 0.8

sync:
  auto_check: false
  check_interval_hours: 24
  conflict_resolution: prompt

cli:
  output_format: table
  color: true
  quiet: false

materialization:
  # Enable automatic materialization to agent-discoverable paths
  enabled: false
  # Mode: 'symlink' (default) or 'copy'
  mode: symlink
  # Directories to expose skills in (e.g. .claude/skills, .agent/skills)
  symlink_paths: []
  # Path to auto-generate AGENTS.md (empty = disabled)
  agents_md_path: ""
  # Format for AGENTS.md: xml, markdown, json
  agents_md_format: xml
  # Debounce interval in ms for batch updates
  debounce_ms: 500
`;

    fs.writeFileSync(expandPath(this.configPath), configContent);
  }
}

// Global config instance
let globalConfig: ConfigLoader | null = null;

/**
 * Get the global config loader instance
 */
export function getConfigLoader(configPath?: string): ConfigLoader {
  if (!globalConfig) {
    globalConfig = new ConfigLoader(configPath);
  }
  return globalConfig;
}

/**
 * Load and return the global configuration
 */
export function loadConfig(configPath?: string): SkillTreeConfig {
  return getConfigLoader(configPath).load();
}

/**
 * Reset the global config instance (useful for testing)
 */
export function resetConfig(): void {
  globalConfig = null;
}
