/**
 * loadout get - Get details about a specific skill in the loadout
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError } from '../../utils/output.js';
import { formatSkillDetail } from '../../utils/output.js';

export const getSubcommand = new Command('get')
  .description('Get details about a skill in the loadout')
  .argument('<id>', 'Skill ID')
  .action(async (id: string, _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server } = await createLoadoutServer(globalOpts);
      const state = server.getState();
      const skill = state.available.get(id);

      if (!skill) {
        printError(`Skill "${id}" not found in loadout`);
        process.exit(1);
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      console.log(formatSkillDetail(skill));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
