/**
 * import command - Import skills from JSON
 */

import { Command } from 'commander';
import * as fs from 'fs';
import type { Skill } from '../../types.js';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printWarning, printInfo } from '../utils/output.js';
import { parseIndexerExport, isLikelyIndexerFormat } from '../../import/index.js';

export const importCommand = new Command('import')
  .description('Import skills from JSON file')
  .argument('<file>', 'JSON file to import')
  .option('--from-indexer', 'Import from skill-indexer export format')
  .option('--auto-detect', 'Auto-detect format (default: true)', true)
  .action(async (file: string, options: { fromIndexer?: boolean; autoDetect?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      // Read and parse file
      if (!fs.existsSync(file)) {
        printError(`File not found: ${file}`);
        process.exit(1);
      }

      const content = fs.readFileSync(file, 'utf-8');
      let skills: Skill[];

      // Determine if this is an indexer export
      const isIndexerFormat = options.fromIndexer || (options.autoDetect !== false && isLikelyIndexerFormat(content));

      if (isIndexerFormat) {
        // Convert from indexer format
        if (!globalOpts.quiet) {
          printInfo('Detected skill-indexer format, converting...');
        }

        try {
          const { skills: converted, stats, exportMetadata } = parseIndexerExport(content);
          skills = converted;

          if (!globalOpts.quiet) {
            printInfo(`Converted ${stats.total} skills (${stats.withStructuredContent} with structured content)`);
            if (exportMetadata) {
              printInfo(`Original export from: ${exportMetadata.exportedAt}`);
            }
          }
        } catch (err) {
          printError(`Failed to parse indexer export: ${(err as Error).message}`);
          process.exit(1);
        }
      } else {
        // Standard skill-tree format
        try {
          const parsed = JSON.parse(content);
          skills = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          printError('Invalid JSON file');
          process.exit(1);
        }

        // Restore date objects for skill-tree format
        for (const skill of skills) {
          skill.createdAt = new Date(skill.createdAt);
          skill.updatedAt = new Date(skill.updatedAt);
          if (skill.metrics.lastUsed) {
            skill.metrics.lastUsed = new Date(skill.metrics.lastUsed);
          }
          if (skill.source?.importedAt) {
            skill.source.importedAt = new Date(skill.source.importedAt);
          }
          if (skill.externalSource?.scrapedAt) {
            skill.externalSource.scrapedAt = new Date(skill.externalSource.scrapedAt);
          }
        }
      }

      const skillBank = await createSkillBankFromOptions(globalOpts);
      const result = await skillBank.importSkills(skills);

      if (globalOpts.json) {
        console.log(JSON.stringify({
          ...result,
          format: isIndexerFormat ? 'indexer' : 'skill-tree',
        }, null, 2));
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
