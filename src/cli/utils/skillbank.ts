/**
 * SkillBank initialization for CLI
 */

import { SkillBank } from '../../skill-bank.js';
import type { MaterializationConfig } from '../../types.js';
import { loadConfig } from '../../config/index.js';
import { resolveSkillPath, ensureDir } from './paths.js';

/**
 * Global options passed to all commands
 */
export interface GlobalOptions {
  path?: string;
  json?: boolean;
  quiet?: boolean;
}

/**
 * Build MaterializationConfig from the global config file settings
 */
function getMaterializationConfig(): MaterializationConfig | undefined {
  const config = loadConfig();
  const mat = config.materialization;
  if (!mat?.enabled) return undefined;

  return {
    enabled: true,
    mode: mat.mode ?? 'symlink',
    symlinkPaths: mat.symlink_paths?.length ? mat.symlink_paths : undefined,
    agentsMdPath: mat.agents_md_path || undefined,
    agentsMdFormat: mat.agents_md_format ?? 'xml',
    debounceMs: mat.debounce_ms ?? 500,
  };
}

/**
 * Create and initialize a SkillBank from CLI options
 */
export async function createSkillBankFromOptions(options: GlobalOptions): Promise<SkillBank> {
  const skillPath = resolveSkillPath(options.path);

  // Ensure the directory exists
  ensureDir(skillPath);

  const skillBank = new SkillBank({
    storage: {
      basePath: skillPath,
      openSkillsCompatible: true,
    },
    materialization: getMaterializationConfig(),
  });

  await skillBank.initialize();

  return skillBank;
}

/**
 * Get the resolved skill path for display
 */
export function getSkillPath(options: GlobalOptions): string {
  return resolveSkillPath(options.path);
}

/**
 * Alias for createSkillBankFromOptions
 * Used by indexer commands for consistent naming
 */
export const getSkillBank = createSkillBankFromOptions;
