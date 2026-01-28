/**
 * versions command - Show version history
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatVersionHistory, printError, printInfo } from '../utils/output.js';

export const versionsCommand = new Command('versions')
  .description('Show version history for a skill')
  .argument('<id>', 'Skill ID')
  .action(async (id: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const versions = await skillBank.getVersionHistory(id);

      if (versions.length === 0) {
        printInfo(`No version history found for: ${id}`);
        return;
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(versions, null, 2));
        return;
      }

      console.log(formatVersionHistory(versions));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
