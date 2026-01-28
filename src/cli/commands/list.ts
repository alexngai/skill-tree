/**
 * list command - List all skills
 */

import { Command } from 'commander';
import type { SkillStatus } from '../../types.js';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { formatSkillLine, printError, printInfo } from '../utils/output.js';
import { getSkillPath } from '../utils/skillbank.js';

interface ListOptions extends GlobalOptions {
  status?: string;
  tag?: string;
  author?: string;
}

export const listCommand = new Command('list')
  .description('List all skills')
  .option('-s, --status <status>', 'Filter by status (active, draft, deprecated, experimental)')
  .option('-t, --tag <tag>', 'Filter by tag')
  .option('-a, --author <author>', 'Filter by author')
  .action(async (options: ListOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);

      // Build filter
      const filter: {
        status?: SkillStatus[];
        tags?: string[];
        author?: string;
      } = {};

      if (options.status) {
        filter.status = [options.status as SkillStatus];
      }
      if (options.tag) {
        filter.tags = [options.tag];
      }
      if (options.author) {
        filter.author = options.author;
      }

      const skills = await skillBank.listSkills(
        Object.keys(filter).length > 0 ? filter : undefined
      );

      if (globalOpts.json) {
        console.log(JSON.stringify(skills, null, 2));
        return;
      }

      if (skills.length === 0) {
        printInfo(`No skills found in ${getSkillPath(globalOpts)}`);
        return;
      }

      if (!globalOpts.quiet) {
        printInfo(`Skills in ${getSkillPath(globalOpts)}:\n`);
      }

      for (const skill of skills) {
        console.log(formatSkillLine(skill));
      }

      if (!globalOpts.quiet) {
        console.log();
        printInfo(`${skills.length} skill(s)`);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
