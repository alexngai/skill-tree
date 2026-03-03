/**
 * loadout profile - Switch to a named profile
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printSuccess, printInfo } from '../../utils/output.js';

interface ProfileOptions extends GlobalOptions {
  list?: boolean;
}

export const profileSubcommand = new Command('profile')
  .description('Switch to a named skill profile')
  .argument('[name]', 'Profile name (e.g. debugging, security, code-review)')
  .option('--list', 'List available profiles')
  .action(async (name: string | undefined, options: ProfileOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as ProfileOptions;

    try {
      const { server, save } = await createLoadoutServer(globalOpts);

      if (options.list || !name) {
        const profiles = server.getProfiles();
        if (globalOpts.json) {
          console.log(JSON.stringify({ profiles }));
          return;
        }
        printInfo('Available profiles:');
        for (const p of profiles) {
          console.log(`  ${p}`);
        }
        return;
      }

      await server.setLoadoutFromProfile(name);
      save();

      if (globalOpts.json) {
        console.log(JSON.stringify(server.agentListLoadout()));
        return;
      }

      const state = server.getState();
      printSuccess(`Switched to "${name}" profile (${state.available.size} skills)`);
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
