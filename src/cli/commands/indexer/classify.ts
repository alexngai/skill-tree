/**
 * classify command - Classify skills using AI
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';

export const classifyCommand = new Command('classify')
  .description('Classify unindexed skills using AI')
  .option('-s, --skill <id>', 'Classify specific skill by ID')
  .option('--all', 'Re-classify all skills (including already indexed)')
  .action(async (options: { skill?: string; all?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    if (!globalOpts.quiet) {
      printInfo('Delegating to skillindexer CLI...');
      printInfo('(Integrated classification coming in a future release)');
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
