/**
 * loadout expand - Expand a skill to see full content
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';
import { formatSkillDetail } from '../../utils/output.js';

export const expandSubcommand = new Command('expand')
  .description('Expand a skill to see its full content')
  .argument('<id>', 'Skill ID to expand')
  .action(async (id: string, _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);
      const expanded = server.expandSkill(id);

      if (!expanded) {
        printError(`Skill "${id}" not found in loadout`);
        process.exit(1);
      }

      save();

      const skill = server.getState().available.get(id)!;

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      printSuccess(`Expanded "${id}"`);
      console.log();
      console.log(formatSkillDetail(skill));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
