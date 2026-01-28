/**
 * diff command - Compare two versions
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatDiff, printError } from '../utils/output.js';

export const diffCommand = new Command('diff')
  .description('Compare two versions of a skill')
  .argument('<id>', 'Skill ID')
  .argument('<version-a>', 'First version')
  .argument('<version-b>', 'Second version')
  .action(async (id: string, versionA: string, versionB: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const diff = await skillBank.compareVersions(id, versionA, versionB);

      if (globalOpts.json) {
        console.log(JSON.stringify(diff, null, 2));
        return;
      }

      console.log(formatDiff(diff.versionA, diff.versionB, diff.changes));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
