/**
 * delete command - Delete a skill
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printWarning } from '../utils/output.js';

interface DeleteOptions extends GlobalOptions {
  force?: boolean;
  version?: string;
}

export const deleteCommand = new Command('delete')
  .description('Delete a skill')
  .argument('<id>', 'Skill ID')
  .option('-f, --force', 'Skip confirmation')
  .option('-v, --version <version>', 'Delete specific version only')
  .action(async (id: string, options: DeleteOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);

      // Check if skill exists
      const skill = await skillBank.getSkill(id, options.version);
      if (!skill) {
        printError(`Skill not found: ${id}${options.version ? `@${options.version}` : ''}`);
        process.exit(1);
      }

      if (!options.force) {
        printWarning(`This will permanently delete ${id}${options.version ? `@${options.version}` : ' and all versions'}`);
        printWarning('Use --force to confirm');
        process.exit(1);
      }

      const deleted = await skillBank.deleteSkill(id, options.version);

      if (!deleted) {
        printError(`Failed to delete: ${id}`);
        process.exit(1);
      }

      if (globalOpts.json) {
        console.log(JSON.stringify({ deleted: true, id, version: options.version }));
        return;
      }

      printSuccess(`Deleted: ${id}${options.version ? `@${options.version}` : ''}`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
