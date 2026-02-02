/**
 * SkillBank initialization for CLI
 */

import { SkillBank } from '../../skill-bank.js';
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
 * Create and initialize a SkillBank from CLI options
 */
export async function createSkillBankFromOptions(options: GlobalOptions): Promise<SkillBank> {
  const skillPath = resolveSkillPath(options.path);

  // Ensure the directory exists
  ensureDir(skillPath);

  const skillBank = new SkillBank({
    storage: {
      type: 'filesystem',
      basePath: skillPath,
      openSkillsCompatible: true,
    },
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
