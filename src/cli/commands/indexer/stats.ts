/**
 * stats command - Show indexer statistics
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';

export const indexerStatsCommand = new Command('stats')
  .description('Show indexer database statistics')
  .action(async (_options: unknown, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    if (!globalOpts.quiet) {
      printInfo('Delegating to skillindexer CLI...');
      printInfo('');
    }

    try {
      await runSkillIndexer(['stats'], globalOpts.quiet ?? false);
    } catch (err) {
      printError((err as Error).message);
      printWarning('');
      printWarning('Make sure skillindexer is installed.');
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
