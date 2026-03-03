/**
 * SkillGraphServer initialization for CLI loadout commands
 */

import { FilesystemStorageAdapter } from '../../storage/filesystem.js';
import { SkillGraphServer } from '../../serving/graph-server.js';
import { loadState, saveState } from '../../serving/state-persistence.js';
import { resolveSkillPath, ensureDir } from './paths.js';
import type { GlobalOptions } from './skillbank.js';

export interface LoadoutServerContext {
  server: SkillGraphServer;
  skillPath: string;
  save: () => void;
}

/**
 * Create and initialize a SkillGraphServer from CLI options,
 * restoring any persisted loadout state.
 */
export async function createLoadoutServer(options: GlobalOptions): Promise<LoadoutServerContext> {
  const skillPath = resolveSkillPath(options.path);
  ensureDir(skillPath);

  const storage = new FilesystemStorageAdapter({ basePath: skillPath });
  await storage.initialize();

  const server = new SkillGraphServer(storage, {
    autoExpandRelated: false,
    maxExpanded: 10,
  });
  await server.initialize();

  // Restore persisted state
  const persisted = loadState(skillPath);
  if (persisted) {
    server.restoreState(persisted);
  }

  return {
    server,
    skillPath,
    save: () => saveState(skillPath, server.getState()),
  };
}
