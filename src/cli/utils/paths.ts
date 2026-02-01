/**
 * Path resolution for skill directories
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/**
 * Default skill directory search paths (in priority order)
 */
const DEFAULT_PATHS = [
  '.claude/skills',      // Project local (Claude)
  '.agent/skills',       // Project local (universal)
  '~/.claude/skills',    // User global (Claude)
  '~/.agent/skills',     // User global (universal)
];

/**
 * Expand ~ to home directory
 */
function expandHome(p: string): string {
  if (p.startsWith('~/')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

/**
 * Check if a directory exists
 */
function dirExists(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolve the skill directory path
 *
 * Priority:
 * 1. Explicit --path flag
 * 2. SKILL_TREE_PATH environment variable
 * 3. First existing default path
 * 4. Create .claude/skills if nothing exists
 */
export function resolveSkillPath(explicitPath?: string): string {
  // 1. Explicit path takes priority
  if (explicitPath) {
    const resolved = expandHome(explicitPath);
    return path.resolve(resolved);
  }

  // 2. Environment variable
  const envPath = process.env.SKILL_TREE_PATH;
  if (envPath) {
    return path.resolve(expandHome(envPath));
  }

  // 3. Find first existing default path
  for (const defaultPath of DEFAULT_PATHS) {
    const resolved = path.resolve(expandHome(defaultPath));
    if (dirExists(resolved)) {
      return resolved;
    }
  }

  // 4. Default to .claude/skills (will be created if needed)
  return path.resolve('.claude/skills');
}

/**
 * Ensure a directory exists
 */
export function ensureDir(dir: string): void {
  if (!dirExists(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Get all potential skill paths that exist
 */
export function findExistingSkillPaths(): string[] {
  const existing: string[] = [];

  for (const defaultPath of DEFAULT_PATHS) {
    const resolved = path.resolve(expandHome(defaultPath));
    if (dirExists(resolved)) {
      existing.push(resolved);
    }
  }

  return existing;
}
