/**
 * loadout search - Search for skills to add to loadout
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printInfo } from '../../utils/output.js';

interface SearchOptions extends GlobalOptions {
  limit?: string;
}

export const searchSubcommand = new Command('search')
  .description('Search for skills to add to the loadout')
  .argument('<query>', 'Search query')
  .option('-l, --limit <n>', 'Maximum results', '10')
  .action(async (query: string, options: SearchOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as SearchOptions;

    try {
      const { server } = await createLoadoutServer(globalOpts);
      const limit = parseInt(options.limit || '10', 10);
      const results = await server.agentSearchSkills(query, limit);

      if (globalOpts.json) {
        console.log(JSON.stringify(results, null, 2));
        return;
      }

      if (results.length === 0) {
        printInfo(`No skills found matching "${query}"`);
        return;
      }

      for (const skill of results) {
        const tags = skill.tags.length > 0 ? ` [${skill.tags.join(', ')}]` : '';
        console.log(`  ${skill.id} - ${skill.name}${tags}`);
        console.log(`    ${skill.description}`);
      }

      if (!globalOpts.quiet) {
        console.log();
        printInfo(`${results.length} result(s)`);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
