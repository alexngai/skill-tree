/**
 * import command - Import skills from JSON
 */

import { Command } from 'commander';
import * as fs from 'fs';
import type { Skill } from '../../types.js';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printWarning } from '../utils/output.js';

export const importCommand = new Command('import')
  .description('Import skills from JSON file')
  .argument('<file>', 'JSON file to import')
  .action(async (file: string, options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      // Read and parse file
      if (!fs.existsSync(file)) {
        printError(`File not found: ${file}`);
        process.exit(1);
      }

      const content = fs.readFileSync(file, 'utf-8');
      let skills: Skill[];

      try {
        skills = JSON.parse(content);
        if (!Array.isArray(skills)) {
          skills = [skills];
        }
      } catch {
        printError('Invalid JSON file');
        process.exit(1);
      }

      // Restore date objects
      for (const skill of skills) {
        skill.createdAt = new Date(skill.createdAt);
        skill.updatedAt = new Date(skill.updatedAt);
        if (skill.metrics.lastUsed) {
          skill.metrics.lastUsed = new Date(skill.metrics.lastUsed);
        }
        if (skill.source?.importedAt) {
          skill.source.importedAt = new Date(skill.source.importedAt);
        }
      }

      const skillBank = await createSkillBankFromOptions(globalOpts);
      const result = await skillBank.importSkills(skills);

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      printSuccess(`Imported ${result.imported} skill(s)`);
      if (result.failed > 0) {
        printWarning(`Failed to import ${result.failed} skill(s)`);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
