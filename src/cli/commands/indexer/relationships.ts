/**
 * relationships command - Detect relationships between skills
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';

export const relationshipsCommand = new Command('relationships')
  .description('Detect relationships between indexed skills')
  .option('-s, --skill <id>', 'Detect relationships for specific skill')
  .option('--use-ai', 'Use AI for relationship reasoning (slower, more accurate)')
  .option('--clear', 'Clear existing relationships before detection')
  .action(async (options: {
    skill?: string;
    useAi?: boolean;
    clear?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    if (!globalOpts.quiet) {
      printInfo('Delegating to skillindexer CLI...');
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
