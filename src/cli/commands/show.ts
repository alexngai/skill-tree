/**
 * show command - Show skill details
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatSkillDetail, printError } from '../utils/output.js';

interface ShowOptions extends GlobalOptions {
  version?: string;
}

export const showCommand = new Command('show')
  .description('Show skill details')
  .argument('<id>', 'Skill ID')
  .option('-v, --version <version>', 'Show specific version')
  .action(async (id: string, options: ShowOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skill = await skillBank.getSkill(id, options.version);

      if (!skill) {
        printError(`Skill not found: ${id}${options.version ? `@${options.version}` : ''}`);
        process.exit(1);
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(skill, null, 2));
        return;
      }

      console.log(formatSkillDetail(skill));
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
