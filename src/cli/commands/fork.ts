/**
 * fork command - Fork a skill to create a variant
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess } from '../utils/output.js';

interface ForkOptions extends GlobalOptions {
  newId: string;
  reason: string;
  name?: string;
  fromVersion?: string;
}

export const forkCommand = new Command('fork')
  .description('Fork a skill to create a variant')
  .argument('<id>', 'Skill ID to fork from')
  .requiredOption('--new-id <id>', 'ID for the new forked skill')
  .requiredOption('--reason <reason>', 'Reason for forking')
  .option('--name <name>', 'Name for the forked skill')
  .option('--from-version <version>', 'Version to fork from (defaults to latest)')
  .action(async (id: string, options: ForkOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const forked = await skillBank.forkSkill(id, {
        newId: options.newId,
        newName: options.name,
        reason: options.reason,
        fromVersion: options.fromVersion,
      });

      if (globalOpts.json) {
        console.log(JSON.stringify(forked, null, 2));
        return;
      }

      printSuccess(`Forked ${id} → ${forked.id} (v${forked.version})`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
