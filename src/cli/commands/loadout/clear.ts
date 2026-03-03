/**
 * loadout clear - Clear the current loadout state
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { clearState } from '../../../serving/state-persistence.js';
import { resolveSkillPath } from '../../utils/paths.js';
import { printError, printSuccess, printInfo } from '../../utils/output.js';

export const clearSubcommand = new Command('clear')
  .description('Clear the current loadout state')
  .action(async (_options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillPath = resolveSkillPath(globalOpts.path);
      const cleared = clearState(skillPath);

      if (globalOpts.json) {
        console.log(JSON.stringify({ cleared }));
        return;
      }

      if (cleared) {
        printSuccess('Loadout state cleared');
      } else {
        printInfo('No loadout state to clear');
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
