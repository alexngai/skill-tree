/**
 * stats command - Show skill bank statistics
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatStats, printError } from '../utils/output.js';

export const statsCommand = new Command('stats')
  .description('Show skill bank statistics')
  .action(async (options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const stats = await skillBank.getStats();

      if (globalOpts.json) {
        console.log(JSON.stringify(stats, null, 2));
        return;
      }

      console.log(formatStats(stats));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
