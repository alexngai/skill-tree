/**
 * .skilltree Directory Structure
 *
 * Defines the format for .skilltree directories that can exist
 * at the root of any repository to declare it as a skill repository.
 *
 * Structure:
 *   .skilltree/
 *     config.json     <- optional configuration
 *     skills/         <- default skills location (or custom paths in config)
 *       skill-id/
 *         SKILL.md
 */

import * as fs from 'fs';
import * as path from 'path';

/**
 * Resolve the skilltree directory name for a given repo root.
 * Priority: SKILL_TREE_PROJECT_DIR env var > .swarm/skilltree exists > .skilltree
 */
export function resolveSkilltreeDir(repoRoot: string): string {
  const envDir = process.env.SKILL_TREE_PROJECT_DIR;
  if (envDir) return path.join(repoRoot, envDir);
  const swarmDir = path.join(repoRoot, '.swarm', 'skilltree');
  if (fs.existsSync(swarmDir)) return swarmDir;
  return path.join(repoRoot, '.skilltree');
}

/**
 * .skilltree/config.json format
 */
export interface SkilltreeConfig {
  /** Config version (currently 1) */
  version: 1;

  /**
   * How to discover skills in this repo
   * - 'default': Look in .skilltree/skills/ only
   * - 'explicit': Use only the paths listed in `paths` (relative to .skilltree/)
   * - 'scan': Scan .skilltree/ directory for SKILL.md files
   */
  discovery?: 'default' | 'explicit' | 'scan';

  /**
   * Explicit paths to skill directories (relative to .skilltree/)
   * Default: ['skills']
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
   * Skill file patterns to recognize
   * Default: ['SKILL.md', 'skill.md']
   */
  skillFilePatterns?: string[];
}

/**
 * Default config when no config.json exists
 */
export const DEFAULT_CONFIG: SkilltreeConfig = {
  version: 1,
  discovery: 'default',
  paths: ['skills'],
  exclude: [
    'node_modules',
    '.git',
    '.cache',
    'dist',
    'build',
    'coverage',
  ],
  skillFilePatterns: ['SKILL.md', 'skill.md'],
};

/**
 * Check if a directory has a .skilltree directory
 */
export async function hasSkilltreeDir(repoRoot: string): Promise<boolean> {
  const skilltreeDir = resolveSkilltreeDir(repoRoot);
  try {
    const stat = await fs.promises.stat(skilltreeDir);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Get the .skilltree directory path
 */
export function getSkilltreeDir(repoRoot: string): string {
  return resolveSkilltreeDir(repoRoot);
}

/**
 * Get the skills directory path (where skills are stored)
 */
export function getSkillsDir(repoRoot: string, config?: SkilltreeConfig): string {
  const skilltreeDir = getSkilltreeDir(repoRoot);
  const paths = config?.paths || DEFAULT_CONFIG.paths!;
  return path.join(skilltreeDir, paths[0]);
}

/**
 * Parse a config.json file
 */
export function parseSkilltreeConfig(content: string): SkilltreeConfig {
  const parsed = JSON.parse(content);
  return validateConfig(parsed);
}

/**
 * Validate and normalize a config
 */
function validateConfig(config: Partial<SkilltreeConfig>): SkilltreeConfig {
  if (config.version && config.version !== 1) {
    throw new Error(`Unsupported .skilltree config version: ${config.version}`);
  }

  return {
    version: 1,
    discovery: config.discovery || DEFAULT_CONFIG.discovery,
    paths: config.paths || DEFAULT_CONFIG.paths,
    exclude: [...(DEFAULT_CONFIG.exclude || []), ...(config.exclude || [])],
    skillFilePatterns: config.skillFilePatterns || DEFAULT_CONFIG.skillFilePatterns,
    namespace: config.namespace,
  };
}

/**
 * Load .skilltree/config.json from a repository root
 */
export async function loadSkilltreeConfig(repoRoot: string): Promise<SkilltreeConfig> {
  const configPath = path.join(getSkilltreeDir(repoRoot), 'config.json');

  try {
    const content = await fs.promises.readFile(configPath, 'utf-8');
    return parseSkilltreeConfig(content);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      // No config file, use defaults
      return { ...DEFAULT_CONFIG };
    }
    throw error;
  }
}

/**
 * Initialize a .skilltree directory structure
 */
export async function initSkilltreeDir(
  repoRoot: string,
  config?: Partial<SkilltreeConfig>
): Promise<void> {
  const skilltreeDir = getSkilltreeDir(repoRoot);
  const fullConfig = validateConfig(config || {});

  // Create .skilltree directory
  await fs.promises.mkdir(skilltreeDir, { recursive: true });

  // Create skills directory
  const skillsDir = getSkillsDir(repoRoot, fullConfig);
  await fs.promises.mkdir(skillsDir, { recursive: true });

  // Create .cache directory for SQLite index
  const cacheDir = path.join(skilltreeDir, '.cache');
  await fs.promises.mkdir(cacheDir, { recursive: true });

  // Write .gitignore to exclude cache from version control
  const gitignorePath = path.join(skilltreeDir, '.gitignore');
  try {
    const existing = await fs.promises.readFile(gitignorePath, 'utf-8');
    if (!existing.includes('.cache')) {
      await fs.promises.writeFile(
        gitignorePath,
        existing.trimEnd() + '\n.cache/\n',
        'utf-8'
      );
    }
  } catch {
    // No existing .gitignore — create one
    await fs.promises.writeFile(gitignorePath, '.cache/\n', 'utf-8');
  }

  // Write config.json if custom config provided
  if (config && Object.keys(config).length > 0) {
    const configPath = path.join(skilltreeDir, 'config.json');
    await fs.promises.writeFile(
      configPath,
      JSON.stringify(fullConfig, null, 2),
      'utf-8'
    );
  }
}

/**
 * Check if a file matches skill file patterns
 */
export function isSkillFile(
  filename: string,
  patterns: string[] = DEFAULT_CONFIG.skillFilePatterns!
): boolean {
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

/**
 * Discovered skill location
 */
export interface DiscoveredSkill {
  /** Skill ID (derived from path) */
  id: string;
  /** Full path to the SKILL.md file */
  filePath: string;
  /** Directory containing the skill */
  directory: string;
}

/**
 * Discover all skills in a .skilltree directory
 */
export async function discoverSkills(repoRoot: string): Promise<DiscoveredSkill[]> {
  const skilltreeDir = getSkilltreeDir(repoRoot);
  const config = await loadSkilltreeConfig(repoRoot);
  const discovered: DiscoveredSkill[] = [];

  // Check if .skilltree directory exists
  if (!(await hasSkilltreeDir(repoRoot))) {
    return discovered;
  }

  if (config.discovery === 'scan') {
    // Scan entire .skilltree directory
    await scanForSkills(skilltreeDir, skilltreeDir, config, discovered);
  } else {
    // Look in explicit paths (default or configured)
    const paths = config.paths || DEFAULT_CONFIG.paths!;
    for (const searchPath of paths) {
      const fullPath = path.join(skilltreeDir, searchPath);
      await scanForSkills(skilltreeDir, fullPath, config, discovered);
    }
  }

  return discovered;
}

/**
 * Recursively scan a directory for skill files
 */
async function scanForSkills(
  skilltreeDir: string,
  dir: string,
  config: SkilltreeConfig,
  discovered: DiscoveredSkill[]
): Promise<void> {
  const relativePath = path.relative(skilltreeDir, dir);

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
        const id = deriveSkillId(skilltreeDir, filePath);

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
        await scanForSkills(
          skilltreeDir,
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
 * Handles namespaced skills like @team/skill-id which create nested directories:
 *   .skilltree/skills/@team/skill-id/SKILL.md -> @team/skill-id
 */
export function deriveSkillId(skilltreeDir: string, filePath: string): string {
  const dir = path.dirname(filePath);
  const filename = path.basename(filePath);
  const dirName = path.basename(dir);
  const parentDir = path.dirname(dir);
  const parentDirName = path.basename(parentDir);

  // If in a dedicated skill directory (not .skilltree root)
  if (dir !== skilltreeDir) {
    // Check if this is a pattern like "skillname.skill.md"
    const skillMatch = filename.match(/^(.+)\.skill\.md$/i);
    if (skillMatch) {
      // Check if in a namespace directory (starts with @)
      if (parentDirName.startsWith('@')) {
        return `${parentDirName}/${skillMatch[1]}`;
      }
      return skillMatch[1];
    }

    // Check if in a namespace directory (parent starts with @)
    // e.g., .skilltree/skills/@team/skill-id/SKILL.md
    if (parentDirName.startsWith('@')) {
      return `${parentDirName}/${dirName}`;
    }

    // Standard case: use directory name as skill ID
    // Unless it's a common directory name like "skills"
    const commonDirs = ['skills', 'skill', 'playbooks', 'recipes'];
    if (!commonDirs.includes(dirName.toLowerCase())) {
      return dirName;
    }
  }

  // Fall back to relative path-based ID
  const relativePath = path.relative(skilltreeDir, filePath);
  const withoutExt = relativePath.replace(/\.(skill\.)?md$/i, '');
  return withoutExt.replace(/[\/\\]/g, '-');
}
