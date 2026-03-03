/**
 * loadout add - Add skills to the loadout
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';

export const addSubcommand = new Command('add')
  .description('Add skills to the loadout')
  .argument('<ids...>', 'Skill IDs to add')
  .action(async (ids: string[], _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);
      await server.addSkills(ids);
      save();

      if (globalOpts.json) {
        console.log(JSON.stringify({ added: ids }));
        return;
      }

      printSuccess(`Added ${ids.length} skill(s) to loadout`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
