/**
 * loadout remove - Remove skills from the loadout
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';

export const removeSubcommand = new Command('remove')
  .description('Remove skills from the loadout')
  .argument('<ids...>', 'Skill IDs to remove')
  .action(async (ids: string[], _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);
      server.removeSkills(ids);
      save();

      if (globalOpts.json) {
        console.log(JSON.stringify({ removed: ids }));
        return;
      }

      printSuccess(`Removed ${ids.length} skill(s) from loadout`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
