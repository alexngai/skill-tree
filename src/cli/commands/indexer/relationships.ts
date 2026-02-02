/**
 * relationships command - Detect relationships between skills
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printSuccess, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { getSkillBank } from '../../utils/skillbank.js';
import { createIntegratedIndexer } from '../../../services/indexer.js';

export const relationshipsCommand = new Command('relationships')
  .description('Detect relationships between indexed skills')
  .option('-s, --skill <id>', 'Detect relationships for specific skill')
  .option('--use-ai', 'Use AI for relationship reasoning (slower, more accurate)')
  .option('--clear', 'Clear existing relationships before detection')
  .option('--standalone', 'Use standalone skillindexer CLI (fallback)')
  .action(async (options: {
    skill?: string;
    useAi?: boolean;
    clear?: boolean;
    standalone?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // If standalone mode or AI mode (which requires scraper), use subprocess
    if (options.standalone || options.useAi) {
      await runStandaloneMode(options, globalOpts);
      return;
    }

    // Try to use integrated IndexerService
    try {
      const skillBank = await getSkillBank(globalOpts);
      const indexer = createIntegratedIndexer(skillBank);

      if (!globalOpts.quiet) {
        if (options.skill) {
          printInfo(`Detecting relationships for skill: ${options.skill}`);
        } else {
          printInfo('Detecting relationships between all skills...');
        }
        printInfo('');
      }

      // Run relationship detection
      const result = await indexer.detectRelationships({
        skillId: options.skill,
        useAi: options.useAi,
      });

      // Output results
      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else if (!globalOpts.quiet) {
        printSuccess('Relationship detection completed');
        console.log(`  Detected: ${result.detected}`);
        console.log(`  Skipped: ${result.skipped}`);

        if (result.errors.length > 0) {
          printWarning('\nErrors:');
          for (const error of result.errors) {
            console.log(`  - ${error}`);
          }
        }
      }

      await indexer.close();
    } catch (err) {
      const errorMessage = (err as Error).message;

      // If the service isn't available, fall back to subprocess
      if (errorMessage.includes('not available') || errorMessage.includes('not found')) {
        printWarning('IndexerService not available, falling back to standalone CLI...');
        await runStandaloneMode(options, globalOpts);
        return;
      }

      printError(errorMessage);
      process.exit(1);
    }
  });

/**
 * Run in standalone mode using the skillindexer CLI subprocess
 */
async function runStandaloneMode(
  options: { skill?: string; useAi?: boolean; clear?: boolean },
  globalOpts: GlobalOptions
): Promise<void> {
  if (!globalOpts.quiet) {
    printInfo('Using standalone skillindexer CLI...');
    printInfo('');
  }

  const args = ['detect-relationships'];
  if (options.skill) args.push('--skill', options.skill);
  if (options.useAi) args.push('--use-ai');
  if (options.clear) args.push('--clear');

  try {
    await runSkillIndexer(args, globalOpts.quiet ?? false);
  } catch (err) {
    printError((err as Error).message);
    printWarning('');
    printWarning('Make sure skillindexer is installed and has indexed skills.');
    process.exit(1);
  }
}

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
