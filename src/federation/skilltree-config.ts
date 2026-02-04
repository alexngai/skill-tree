/**
 * .skilltree Configuration
 *
 * Defines the format for .skilltree config files that can exist
 * at the root of any repository to declare skill locations.
 *
 * Supports multiple discovery modes:
 * 1. Explicit paths - list specific directories containing skills
 * 2. Glob patterns - match skill locations with patterns
 * 3. Auto-discovery - scan entire repo for SKILL.md files
 */

import * as fs from 'fs';
import * as path from 'path';

/**
 * .skilltree config file format
 */
export interface SkilltreeConfig {
  /** Config version (currently 1) */
  version: 1;

  /**
   * How to discover skills in this repo
   * - 'explicit': Use only the paths listed in `paths`
   * - 'scan': Scan entire repo for SKILL.md files
   * - 'hybrid': Use explicit paths, but also scan for additional skills
   */
  discovery?: 'explicit' | 'scan' | 'hybrid';

  /**
   * Explicit paths to skill directories or individual SKILL.md files
   * Supports glob patterns like 'packages/* /skills'
   */
  paths?: string[];

  /**
   * Directories to exclude when scanning
   */
  exclude?: string[];

  /**
   * Namespace prefix for skills from this repo (optional)
   */
  namespace?: string;

  /**
   * Minimum skill file name (default: SKILL.md)
   * Can also recognize: skill.md, *.skill.md
   */
  skillFilePatterns?: string[];
}

/**
 * Default config when no .skilltree file exists
 */
export const DEFAULT_CONFIG: SkilltreeConfig = {
  version: 1,
  discovery: 'scan',
  exclude: [
    'node_modules',
    '.git',
    '.remotes',
    'dist',
    'build',
    'coverage',
    '.next',
    '.nuxt',
    'vendor',
    '__pycache__',
    '.venv',
    'venv',
  ],
  skillFilePatterns: ['SKILL.md', 'skill.md'],
};

/**
 * Parse a .skilltree config file
 */
export function parseSkilltreeConfig(content: string): SkilltreeConfig {
  // Support both JSON and simple YAML-like format
  const trimmed = content.trim();

  if (trimmed.startsWith('{')) {
    // JSON format
    const parsed = JSON.parse(trimmed);
    return validateConfig(parsed);
  }

  // Simple line-based format
  const config: SkilltreeConfig = { version: 1 };
  const lines = trimmed.split('\n');

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) continue;

    const [key, ...valueParts] = trimmedLine.split(':');
    const value = valueParts.join(':').trim();

    switch (key.trim()) {
      case 'version':
        config.version = parseInt(value) as 1;
        break;
      case 'discovery':
        config.discovery = value as 'explicit' | 'scan' | 'hybrid';
        break;
      case 'namespace':
        config.namespace = value;
        break;
      case 'path':
      case 'paths':
        config.paths = config.paths || [];
        if (value.startsWith('[')) {
          config.paths.push(...JSON.parse(value));
        } else {
          config.paths.push(value);
        }
        break;
      case 'exclude':
        config.exclude = config.exclude || [];
        if (value.startsWith('[')) {
          config.exclude.push(...JSON.parse(value));
        } else {
          config.exclude.push(value);
        }
        break;
    }
  }

  return validateConfig(config);
}

/**
 * Validate and normalize a config
 */
function validateConfig(config: Partial<SkilltreeConfig>): SkilltreeConfig {
  if (config.version !== 1) {
    throw new Error(`Unsupported .skilltree version: ${config.version}`);
  }

  return {
    ...DEFAULT_CONFIG,
    ...config,
    exclude: [...(DEFAULT_CONFIG.exclude || []), ...(config.exclude || [])],
    skillFilePatterns: config.skillFilePatterns || DEFAULT_CONFIG.skillFilePatterns,
  };
}

/**
 * Load .skilltree config from a repository root
 */
export async function loadSkilltreeConfig(repoRoot: string): Promise<SkilltreeConfig> {
  const configPaths = [
    path.join(repoRoot, '.skilltree'),
    path.join(repoRoot, '.skilltree.json'),
    path.join(repoRoot, 'skilltree.config.json'),
  ];

  for (const configPath of configPaths) {
    try {
      const content = await fs.promises.readFile(configPath, 'utf-8');
      return parseSkilltreeConfig(content);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }

  // No config file found, use defaults (scan mode)
  return DEFAULT_CONFIG;
}

/**
 * Check if a file matches skill file patterns
 */
export function isSkillFile(filename: string, patterns: string[] = DEFAULT_CONFIG.skillFilePatterns!): boolean {
  const lower = filename.toLowerCase();

  for (const pattern of patterns) {
    if (pattern.includes('*')) {
      // Simple glob matching for *.skill.md pattern
      const regex = new RegExp(
        '^' + pattern.toLowerCase().replace(/\*/g, '.*') + '$'
      );
      if (regex.test(lower)) return true;
    } else {
      if (lower === pattern.toLowerCase()) return true;
    }
  }

  return false;
}

/**
 * Check if a path should be excluded
 */
export function shouldExclude(relativePath: string, excludePatterns: string[]): boolean {
  const parts = relativePath.split(path.sep);

  for (const part of parts) {
    if (excludePatterns.includes(part)) {
      return true;
    }
  }

  return false;
}
