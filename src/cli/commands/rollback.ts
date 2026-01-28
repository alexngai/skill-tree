/**
 * rollback command - Rollback to a previous version
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess } from '../utils/output.js';

interface RollbackOptions extends GlobalOptions {
  to: string;
}

export const rollbackCommand = new Command('rollback')
  .description('Rollback a skill to a previous version')
  .argument('<id>', 'Skill ID')
  .requiredOption('--to <version>', 'Version to rollback to')
  .action(async (id: string, options: RollbackOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skill = await skillBank.rollbackSkill(id, options.to);

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      printSuccess(`Rolled back ${id} to v${options.to} (new version: v${skill.version})`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
