/**
 * skillnet command - search and import skills from the SkillNet ecosystem
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printWarning, printInfo } from '../utils/output.js';
import {
  createSkillNetClient,
  type SkillNetSearchOptions,
} from '../../services/skillnet.js';

/**
 * Build a SkillNet client from environment configuration.
 */
function buildClient() {
  return createSkillNetClient({
    apiBaseUrl: process.env.SKILLNET_API_URL,
    githubToken: process.env.GITHUB_TOKEN,
    githubMirror: process.env.GITHUB_MIRROR,
  });
}

const searchSubcommand = new Command('search')
  .description('Search the SkillNet index (free, no API key)')
  .argument('<query>', 'Search query (keywords or natural language)')
  .option('-m, --mode <mode>', 'Search mode: keyword or vector', 'keyword')
  .option('-c, --category <category>', 'Category filter (Development, Research, ...)')
  .option('-l, --limit <n>', 'Results per page (max 50)', (v) => parseInt(v, 10))
  .option('--min-stars <n>', 'Minimum star count (keyword mode)', (v) => parseInt(v, 10))
  .option('--sort-by <field>', 'Sort by stars or recent (keyword mode)')
  .option('--threshold <n>', 'Similarity threshold 0-1 (vector mode)', (v) => parseFloat(v))
  .action(async (query: string, options: {
    mode?: 'keyword' | 'vector';
    category?: string;
    limit?: number;
    minStars?: number;
    sortBy?: 'stars' | 'recent';
    threshold?: number;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const client = buildClient();
      const searchOpts: SkillNetSearchOptions = {
        mode: options.mode,
        category: options.category,
        limit: options.limit,
        minStars: options.minStars,
        sortBy: options.sortBy,
        threshold: options.threshold,
      };

      const results = await client.search(query, searchOpts);

      if (globalOpts.json) {
        console.log(JSON.stringify(results, null, 2));
        return;
      }

      if (results.length === 0) {
        printInfo('No skills found.');
        return;
      }

      printInfo(`Found ${results.length} skill(s):\n`);
      for (const r of results) {
        console.log(`  ${r.skillName} ⭐${r.stars}${r.category ? ` [${r.category}]` : ''}`);
        if (r.skillDescription) console.log(`    ${r.skillDescription}`);
        console.log(`    ${r.skillUrl}`);
      }
    } catch (err) {
      printError((err as Error).message);
      process.exit(1);
    }
  });

const importSubcommand = new Command('import')
  .description('Import skills from SkillNet into the local skill bank')
  .argument('[query]', 'Search query to import matching skills')
  .option('-u, --url <url>', 'Import a single skill by its GitHub/SkillNet URL')
  .option('-m, --mode <mode>', 'Search mode: keyword or vector', 'keyword')
  .option('-c, --category <category>', 'Category filter')
  .option('-l, --limit <n>', 'Max skills to import', (v) => parseInt(v, 10), 5)
  .option('--min-stars <n>', 'Minimum star count', (v) => parseInt(v, 10))
  .option('--threshold <n>', 'Similarity threshold 0-1 (vector mode)', (v) => parseFloat(v))
  .action(async (query: string | undefined, options: {
    url?: string;
    mode?: 'keyword' | 'vector';
    category?: string;
    limit?: number;
    minStars?: number;
    threshold?: number;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    if (!query && !options.url) {
      printError('Provide a search query or --url to import a single skill');
      process.exit(1);
    }

    try {
      const client = buildClient();
      const bank = await createSkillBankFromOptions(globalOpts);

      // Single-URL import
      if (options.url) {
        const converted = await client.importSkill(options.url, bank);
        if (globalOpts.json) {
          console.log(JSON.stringify({ imported: 1, skill: converted.skill.id }, null, 2));
        } else {
          printSuccess(`Imported "${converted.skill.id}"`);
          for (const w of converted.warnings) printWarning(w);
        }
        return;
      }

      // Search-and-import
      if (!globalOpts.quiet) {
        printInfo(`Searching SkillNet for "${query}"...`);
      }
      const result = await client.importFromSearch(query as string, bank, {
        mode: options.mode,
        category: options.category,
        limit: options.limit,
        minStars: options.minStars,
        threshold: options.threshold,
      });

      if (globalOpts.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }

      printSuccess(`Imported ${result.imported} skill(s)`);
      if (result.failed > 0) {
        printWarning(`Failed to import ${result.failed} skill(s)`);
        for (const e of result.errors) printInfo(`  - ${e}`);
      }
    } catch (err) {
      printError((err as Error).message);
      process.exit(1);
    }
  });

export const skillnetCommand = new Command('skillnet')
  .description('Search and import skills from the SkillNet ecosystem')
  .addCommand(searchSubcommand)
  .addCommand(importSubcommand);
