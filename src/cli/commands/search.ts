/**
 * search command - Search skills by text
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatSkillLine, printError, printInfo } from '../utils/output.js';

export const searchCommand = new Command('search')
  .description('Search skills by text')
  .argument('<query>', 'Search query')
  .action(async (query: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skills = await skillBank.searchSkills(query);

      if (globalOpts.json) {
        console.log(JSON.stringify(skills, null, 2));
        return;
      }

      if (skills.length === 0) {
        printInfo(`No skills found matching "${query}"`);
        return;
      }

      if (!globalOpts.quiet) {
        printInfo(`Results for "${query}":\n`);
      }

      for (const skill of skills) {
        console.log(formatSkillLine(skill));
      }

      if (!globalOpts.quiet) {
        console.log();
        printInfo(`${skills.length} result(s)`);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
