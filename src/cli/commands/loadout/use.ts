/**
 * loadout use - Mark a skill as being used (auto-expands)
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';
import { formatSkillDetail } from '../../utils/output.js';

export const useSubcommand = new Command('use')
  .description('Mark a skill as being used (auto-expands and records usage)')
  .argument('<id>', 'Skill ID to use')
  .action(async (id: string, _options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);

      server.recordUsage(id);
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

      printSuccess(`Using "${id}"`);
      console.log();
      console.log(formatSkillDetail(skill));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
