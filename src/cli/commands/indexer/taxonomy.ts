/**
 * taxonomy command - Browse the skill taxonomy tree
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { getSkillBank } from '../../utils/skillbank.js';
import { createIntegratedIndexer, type TaxonomyNode } from '../../../services/indexer.js';

export const taxonomyCommand = new Command('taxonomy')
  .description('Browse the taxonomy tree')
  .argument('[path]', 'Subtree path (e.g., "Development/Python")')
  .option('-i, --interactive', 'Interactive browsing mode')
  .option('--standalone', 'Use standalone skillindexer CLI (fallback)')
  .action(async (pathArg: string | undefined, options: { interactive?: boolean; standalone?: boolean }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // Interactive mode requires standalone CLI
    if (options.interactive || options.standalone) {
      await runStandaloneMode(pathArg, options, globalOpts);
      return;
    }

    // Try to use integrated IndexerService
    try {
      const skillBank = await getSkillBank(globalOpts);
      const indexer = createIntegratedIndexer(skillBank);

      // Parse path argument
      const rootPath = pathArg ? pathArg.split('/').filter(Boolean) : undefined;

      // Get taxonomy tree
      const tree = await indexer.getTaxonomyTree(rootPath);

      // Output results
      if (globalOpts.json) {
        console.log(JSON.stringify(tree, null, 2));
      } else {
        printTaxonomyTree(tree, 0);
      }

      await indexer.close();
    } catch (err) {
      const errorMessage = (err as Error).message;

      // If the service isn't available, fall back to subprocess
      if (errorMessage.includes('not available') || errorMessage.includes('not found')) {
        printWarning('IndexerService not available, falling back to standalone CLI...');
        await runStandaloneMode(pathArg, options, globalOpts);
        return;
      }

      printError(errorMessage);
      process.exit(1);
    }
  });

/**
 * Print taxonomy tree recursively
 */
function printTaxonomyTree(node: TaxonomyNode, indent: number): void {
  const prefix = '  '.repeat(indent);
  const countStr = node.skillCount > 0 ? ` (${node.skillCount})` : '';

  if (indent === 0) {
    console.log(`${node.name}${countStr}`);
  } else {
    console.log(`${prefix}├─ ${node.name}${countStr}`);
  }

  for (const child of node.children) {
    printTaxonomyTree(child, indent + 1);
  }
}

/**
 * Run in standalone mode using the skillindexer CLI subprocess
 */
async function runStandaloneMode(
  pathArg: string | undefined,
  options: { interactive?: boolean },
  globalOpts: GlobalOptions
): Promise<void> {
  if (!globalOpts.quiet) {
    printInfo('Using standalone skillindexer CLI...');
    printInfo('');
  }

  const args = ['tree'];
  if (pathArg) args.push(pathArg);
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
