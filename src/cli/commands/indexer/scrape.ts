/**
 * scrape command - Discover skills from GitHub sources
 */

import { Command } from 'commander';
import { spawn } from 'child_process';
import { printError, printInfo, printSuccess, printWarning } from '../../utils/output.js';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { getSkillBank } from '../../utils/skillbank.js';
import { IndexerService, createIntegratedIndexer, type SkillSource } from '../../../services/indexer.js';

export const scrapeCommand = new Command('scrape')
  .description('Scrape skills from GitHub sources')
  .argument('[url]', 'Repository or awesome-list URL')
  .option('-d, --discover', 'Discover from default sources')
  .option('-f, --force', 'Force scrape even if no changes detected')
  .option('--standalone', 'Use standalone skillindexer CLI (fallback)')
  .option('--import', 'Auto-import scraped skills into skill-tree', true)
  .action(async (url: string | undefined, options: {
    discover?: boolean;
    force?: boolean;
    standalone?: boolean;
    import?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    // If standalone mode or no URL and no discover flag, use subprocess
    if (options.standalone) {
      await runStandaloneMode(url, options, globalOpts);
      return;
    }

    // Try to use integrated IndexerService
    try {
      const skillBank = await getSkillBank(globalOpts);
      const indexer = createIntegratedIndexer(skillBank, {
        githubToken: process.env.GITHUB_TOKEN,
        anthropicApiKey: process.env.ANTHROPIC_API_KEY,
      });

      // Determine sources
      let sources: SkillSource[];
      if (url) {
        sources = [{
          type: url.includes('awesome') ? 'awesome-list' : 'repository',
          url,
        }];
      } else if (options.discover) {
        sources = indexer.getDefaultSources();
      } else {
        printError('Please provide a URL or use --discover to scrape from default sources');
        process.exit(1);
      }

      if (!globalOpts.quiet) {
        printInfo(`Scraping ${sources.length} source(s)...`);
        for (const source of sources) {
          printInfo(`  - ${source.url} (${source.type})`);
        }
        printInfo('');
      }

      // Run the scrape
      const result = await indexer.scrape(sources, { force: options.force });

      // Output results
      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else if (!globalOpts.quiet) {
        printSuccess('Scrape completed');
        console.log(`  Discovered: ${result.discovered}`);
        console.log(`  Scraped: ${result.scraped}`);
        console.log(`  Unchanged: ${result.unchanged}`);
        console.log(`  Skipped: ${result.skipped}`);
        console.log(`  Failed: ${result.failed}`);

        if (result.errors.length > 0) {
          printWarning('\nErrors:');
          for (const error of result.errors) {
            console.log(`  - ${error}`);
          }
        }
      }

      // Auto-import if requested
      if (options.import && result.scraped > 0) {
        if (!globalOpts.quiet) {
          printInfo('\nImporting scraped skills into skill-tree...');
        }

        try {
          const importResult = await indexer.importFromIndexerDb({ status: 'indexed' });

          if (!globalOpts.quiet) {
            printSuccess(`Imported ${importResult.imported} skills`);
            if (importResult.failed > 0) {
              printWarning(`Failed to import ${importResult.failed} skills`);
            }
          }
        } catch (err) {
          printWarning(`Auto-import failed: ${(err as Error).message}`);
          printInfo('You can manually import with: skill-tree import');
        }
      }

      await indexer.close();
    } catch (err) {
      const errorMessage = (err as Error).message;

      // If the service isn't available, fall back to subprocess
      if (errorMessage.includes('Scraper not available') || errorMessage.includes('not found')) {
        printWarning('IndexerService not available, falling back to standalone CLI...');
        await runStandaloneMode(url, options, globalOpts);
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
  url: string | undefined,
  options: { discover?: boolean; force?: boolean },
  globalOpts: GlobalOptions
): Promise<void> {
  if (!globalOpts.quiet) {
    printInfo('Using standalone skillindexer CLI...');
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
}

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
