/**
 * loadout render - Render the current loadout as a system prompt
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printInfo } from '../../utils/output.js';

interface RenderOptions extends GlobalOptions {
  format?: string;
}

export const renderSubcommand = new Command('render')
  .description('Render the current loadout as a system prompt (XML or Markdown)')
  .option('--format <format>', 'Output format: xml or markdown', 'xml')
  .action(async (options: RenderOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as RenderOptions;

    try {
      const { server } = await createLoadoutServer(globalOpts);
      const state = server.getState();

      if (state.available.size === 0) {
        printInfo('Loadout is empty. Nothing to render.');
        return;
      }

      const output = await server.renderSystemPrompt();
      console.log(output);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
