/**
 * loadout browse - Browse the skill catalog by category
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printInfo } from '../../utils/output.js';

export const browseSubcommand = new Command('browse')
  .description('Browse the skill catalog by category')
  .argument('[path]', 'Category path to browse (e.g., Development/Python)')
  .action(async (pathArg: string | undefined, _options: Record<string, unknown>, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const { server } = await createLoadoutServer(globalOpts);
      const path = pathArg ? pathArg.split('/').filter(Boolean) : undefined;
      const output = await server.agentBrowseCatalog(path);

      if (globalOpts.json) {
        console.log(JSON.stringify({ path: path ?? [], output }, null, 2));
        return;
      }

      if (!output) {
        printInfo('No catalog data available.');
        return;
      }

      console.log(output);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
