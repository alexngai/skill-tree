/**
 * classify command - Classify skills using AI
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printSuccess, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { getSkillBank } from '../../utils/skillbank.js';
import { createIntegratedIndexer } from '../../../services/indexer.js';

export const classifyCommand = new Command('classify')
  .description('Classify unindexed skills using AI')
  .option('-s, --skill <id>', 'Classify specific skill by ID')
  .option('--all', 'Re-classify all skills (including already indexed)')
  .option('--standalone', 'Use standalone skillindexer CLI (fallback)')
  .action(async (options: { skill?: string; all?: boolean; standalone?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // Check for API key
    if (!process.env.ANTHROPIC_API_KEY) {
      printError('ANTHROPIC_API_KEY environment variable is required');
      process.exit(1);
    }

    // If standalone mode, use subprocess
    if (options.standalone) {
      await runStandaloneMode(options, globalOpts);
      return;
    }

    // Try to use integrated IndexerService
    try {
      const skillBank = await getSkillBank(globalOpts);
      const indexer = createIntegratedIndexer(skillBank, {
        anthropicApiKey: process.env.ANTHROPIC_API_KEY,
      });

      if (!globalOpts.quiet) {
        if (options.skill) {
          printInfo(`Classifying skill: ${options.skill}`);
        } else if (options.all) {
          printInfo('Re-classifying all skills...');
        } else {
          printInfo('Classifying unindexed skills...');
        }
        printInfo('');
      }

      // Run classification
      const result = await indexer.classify({
        skillId: options.skill,
        all: options.all,
      });

      // Output results
      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else if (!globalOpts.quiet) {
        printSuccess('Classification completed');
        console.log(`  Indexed: ${result.indexed}`);
        console.log(`  Skipped: ${result.skipped}`);
        console.log(`  Failed: ${result.failed}`);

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
  options: { skill?: string; all?: boolean },
  globalOpts: GlobalOptions
): Promise<void> {
  if (!globalOpts.quiet) {
    printInfo('Using standalone skillindexer CLI...');
    printInfo('');
  }

  const args = ['index'];
  if (options.skill) args.push('--skill', options.skill);
  if (options.all) args.push('--all');

  try {
    await runSkillIndexer(args, globalOpts.quiet ?? false);
  } catch (err) {
    printError((err as Error).message);
    printWarning('');
    printWarning('Make sure skillindexer is installed and ANTHROPIC_API_KEY is set.');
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
