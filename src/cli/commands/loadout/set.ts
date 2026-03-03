/**
 * loadout set - Set loadout from criteria
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess } from '../../utils/output.js';
import type { LoadoutCriteria } from '../../../serving/types.js';

interface SetOptions extends GlobalOptions {
  tags?: string;
  task?: string;
  maxSkills?: string;
}

export const setSubcommand = new Command('set')
  .description('Set loadout from criteria (tags, task description, etc.)')
  .option('--tags <tags>', 'Comma-separated tags to match')
  .option('--task <description>', 'Task description for semantic matching')
  .option('--max-skills <n>', 'Maximum number of skills')
  .action(async (options: SetOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as SetOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);

      const criteria: LoadoutCriteria = {};
      if (options.tags) {
        criteria.tags = options.tags.split(',').map(t => t.trim());
      }
      if (options.task) {
        criteria.taskDescription = options.task;
      }
      if (options.maxSkills) {
        criteria.maxSkills = parseInt(options.maxSkills, 10);
      }

      await server.setLoadout(criteria);
      save();

      const state = server.getState();

      if (globalOpts.json) {
        console.log(JSON.stringify(server.agentListLoadout()));
        return;
      }

      printSuccess(`Loadout set (${state.available.size} skills)`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
