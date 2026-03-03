/**
 * loadout collapse - Collapse an expanded skill back to summary
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';

export const collapseSubcommand = new Command('collapse')
  .description('Collapse an expanded skill back to summary')
  .argument('<id>', 'Skill ID to collapse')
  .action(async (id: string, _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);
      const collapsed = server.collapseSkill(id);

      if (!collapsed) {
        printError(`Skill "${id}" is not expanded`);
        process.exit(1);
      }

      save();

      if (globalOpts.json) {
        console.log(JSON.stringify({ collapsed: true }));
        return;
      }

      printSuccess(`Collapsed "${id}"`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
