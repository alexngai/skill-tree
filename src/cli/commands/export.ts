/**
 * export command - Export all skills to JSON
 */

import { Command } from 'commander';
import * as fs from 'fs';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printInfo } from '../utils/output.js';

interface ExportOptions extends GlobalOptions {
  output?: string;
}

export const exportCommand = new Command('export')
  .description('Export all skills to JSON')
  .option('-o, --output <file>', 'Output file path (defaults to stdout)')
  .action(async (options: ExportOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const skills = await skillBank.exportAll();

      const json = JSON.stringify(skills, null, 2);

      if (options.output) {
        fs.writeFileSync(options.output, json, 'utf-8');
        if (!globalOpts.quiet) {
          printSuccess(`Exported ${skills.length} skill(s) to ${options.output}`);
        }
      } else {
        console.log(json);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
