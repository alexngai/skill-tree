/**
 * deprecate command - Mark skill as deprecated
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess } from '../utils/output.js';

export const deprecateCommand = new Command('deprecate')
  .description('Mark a skill as deprecated')
  .argument('<id>', 'Skill ID')
  .action(async (id: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skill = await skillBank.deprecateSkill(id);

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      printSuccess(`Deprecated: ${id} (v${skill.version})`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
