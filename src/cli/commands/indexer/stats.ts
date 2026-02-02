/**
 * stats command - Show indexer statistics
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { getSkillBank } from '../../utils/skillbank.js';
import { createIntegratedIndexer } from '../../../services/indexer.js';

export const indexerStatsCommand = new Command('stats')
  .description('Show indexer database statistics')
  .option('--standalone', 'Use standalone skillindexer CLI (fallback)')
  .action(async (options: { standalone?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // If standalone mode, use subprocess
    if (options.standalone) {
      await runStandaloneMode(globalOpts);
      return;
    }

    // Try to use integrated IndexerService
    try {
      const skillBank = await getSkillBank(globalOpts);
      const indexer = createIntegratedIndexer(skillBank);

      // Get stats
      const stats = await indexer.getStats();

      // Output results
      if (globalOpts.json) {
        console.log(JSON.stringify(stats, null, 2));
      } else {
        console.log('Skill-Tree Statistics');
        console.log('=' .repeat(40));
        console.log('');
        console.log('Skills:');
        console.log(`  Total:      ${stats.totalSkills}`);
        console.log(`  Indexed:    ${stats.indexedSkills}`);
        console.log(`  Draft:      ${stats.rawSkills}`);
        console.log(`  Deprecated: ${stats.failedSkills}`);
        console.log('');
        console.log('Taxonomy:');
        console.log(`  Nodes:      ${stats.taxonomyNodes}`);
        console.log('');
        console.log('Relationships:');
        console.log(`  Total:      ${stats.relationships}`);
        console.log('');
        console.log('Sources:');
        console.log(`  Unique:     ${stats.sources}`);
      }

      await indexer.close();
    } catch (err) {
      const errorMessage = (err as Error).message;

      // If the service isn't available, fall back to subprocess
      if (errorMessage.includes('not available') || errorMessage.includes('not found')) {
        printWarning('IndexerService not available, falling back to standalone CLI...');
        await runStandaloneMode(globalOpts);
        return;
      }

      printError(errorMessage);
      process.exit(1);
    }
  });

/**
 * Run in standalone mode using the skillindexer CLI subprocess
 */
async function runStandaloneMode(globalOpts: GlobalOptions): Promise<void> {
  if (!globalOpts.quiet) {
    printInfo('Using standalone skillindexer CLI...');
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
