/**
 * scrape command - Discover skills from GitHub sources
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';

export const scrapeCommand = new Command('scrape')
  .description('Scrape skills from GitHub sources')
  .argument('[url]', 'Repository or awesome-list URL')
  .option('-d, --discover', 'Discover from default sources')
  .option('-f, --force', 'Force scrape even if no changes detected')
  .option('--standalone', 'Use standalone skillindexer CLI')
  .action(async (url: string | undefined, options: {
    discover?: boolean;
    force?: boolean;
    standalone?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // For now, delegate to the standalone skillindexer CLI
    // In the future, this will use the integrated IndexerService

    if (!globalOpts.quiet) {
      printInfo('Delegating to skillindexer CLI...');
      printInfo('(Integrated scraping coming in a future release)');
      printInfo('');
    }

    const args = ['scrape'];
    if (url) args.push(url);
    if (options.discover) args.push('--discover');
    if (options.force) args.push('--force');

    try {
      await runSkillIndexer(args, globalOpts.quiet ?? false);
    } catch (err) {
      printError((err as Error).message);
      printWarning('');
      printWarning('If skillindexer is not installed, you can:');
      printWarning('  1. cd scraper && npm install && npm run build');
      printWarning('  2. npm link (in scraper directory)');
      printWarning('');
      printWarning('Or use the export/import workflow:');
      printWarning('  skillindexer scrape --discover');
      printWarning('  skillindexer export-skilltree -o skills.json');
      printWarning('  skill-tree import skills.json');
      process.exit(1);
    }
  });

/**
 * Run the skillindexer CLI as a subprocess
 */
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
