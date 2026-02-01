/**
 * taxonomy command - Browse the skill taxonomy tree
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';

export const taxonomyCommand = new Command('taxonomy')
  .description('Browse the taxonomy tree')
  .argument('[path]', 'Subtree path (e.g., "Development/Python")')
  .option('-i, --interactive', 'Interactive browsing mode')
  .action(async (path: string | undefined, options: { interactive?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    if (!globalOpts.quiet) {
      printInfo('Delegating to skillindexer CLI...');
      printInfo('');
    }

    const args = ['tree'];
    if (path) args.push(path);
    if (options.interactive) args.push('--interactive');

    try {
      await runSkillIndexer(args, globalOpts.quiet ?? false);
    } catch (err) {
      printError((err as Error).message);
      printWarning('');
      printWarning('Make sure skillindexer is installed and has indexed skills.');
      printWarning('Run: skill-tree index scrape --discover && skill-tree index classify');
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
