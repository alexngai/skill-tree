/**
 * activate command - Mark skill as active
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess } from '../utils/output.js';

export const activateCommand = new Command('activate')
  .description('Mark a skill as active')
  .argument('<id>', 'Skill ID')
  .action(async (id: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skill = await skillBank.getSkill(id);

      if (!skill) {
        printError(`Skill not found: ${id}`);
        process.exit(1);
      }

      skill.status = 'active';
      skill.updatedAt = new Date();
      await skillBank.saveSkill(skill);

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      printSuccess(`Activated: ${id} (v${skill.version})`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
