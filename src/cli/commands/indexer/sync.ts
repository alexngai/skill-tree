/**
 * sync command - Sync indexed skills with SkillBank
 */

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawn } from 'child_process';
import { createSkillBankFromOptions, type GlobalOptions } from '../../utils/skillbank.js';
import { printError, printInfo, printSuccess, printWarning } from '../../utils/output.js';
import { parseIndexerExport } from '../../../import/index.js';

export const syncCommand = new Command('sync')
  .description('Sync indexed skills into SkillBank')
  .option('--export-path <path>', 'Path to indexer export file (auto-generated if not provided)')
  .option('--indexed-only', 'Only sync indexed skills (not raw)')
  .option('--dry-run', 'Show what would be synced without making changes')
  .action(async (options: {
    exportPath?: string;
    indexedOnly?: boolean;
    dryRun?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      let exportPath = options.exportPath;

      // If no export path provided, generate one
      if (!exportPath) {
        if (!globalOpts.quiet) {
          printInfo('Exporting skills from indexer...');
        }

        exportPath = path.join(os.tmpdir(), `skill-tree-sync-${Date.now()}.json`);

        const args = ['export-skilltree', '-o', exportPath, '-f', 'json'];
        if (options.indexedOnly) args.push('--indexed-only');

        await runSkillIndexer(args, true);

        if (!fs.existsSync(exportPath)) {
          printError('Failed to export skills from indexer');
          process.exit(1);
        }
      }

      // Read and parse the export
      if (!globalOpts.quiet) {
        printInfo(`Reading export from ${exportPath}...`);
      }

      const content = fs.readFileSync(exportPath, 'utf-8');
      const { skills, stats } = parseIndexerExport(content);

      if (!globalOpts.quiet) {
        printInfo(`Found ${stats.total} skills (${stats.withStructuredContent} with structured content)`);
      }

      if (options.dryRun) {
        console.log('');
        console.log('Would import the following skills:');
        for (const skill of skills.slice(0, 20)) {
          console.log(`  - ${skill.id} (${skill.name})`);
        }
        if (skills.length > 20) {
          console.log(`  ... and ${skills.length - 20} more`);
        }
        return;
      }

      // Import into SkillBank
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const result = await skillBank.importSkills(skills);

      // Clean up temp file
      if (!options.exportPath && exportPath) {
        try {
          fs.unlinkSync(exportPath);
        } catch {
          // Ignore cleanup errors
        }
      }

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      printSuccess(`Synced ${result.imported} skills into SkillBank`);
      if (result.failed > 0) {
        printWarning(`Failed to sync ${result.failed} skills`);
      }
    } catch (err) {
      printError((err as Error).message);
      process.exit(1);
    }
  });

async function runSkillIndexer(args: string[], quiet: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('skillindexer', args, {
      stdio: quiet ? 'pipe' : 'inherit',
      shell: true,
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to run skillindexer: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`skillindexer exited with code ${code}`));
      }
    });
  });
}
