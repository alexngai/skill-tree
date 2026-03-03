/**
 * loadout list - List skills in the current loadout
 */

import { Command } from 'commander';
import type { GlobalOptions } from '../../utils/skillbank.js';
import { createLoadoutServer } from '../../utils/loadout-server.js';
import { printError, printInfo } from '../../utils/output.js';

interface ListOptions extends GlobalOptions {
  filter?: string;
}

export const listSubcommand = new Command('list')
  .description('List skills in the current loadout')
  .option('-f, --filter <filter>', 'Filter: all, expanded, available, pending', 'all')
  .action(async (options: ListOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as ListOptions;

    try {
      const { server } = await createLoadoutServer(globalOpts);
      const view = server.agentListLoadout();
      const filter = options.filter || 'all';

      if (globalOpts.json) {
        const output = filter === 'pending'
          ? { pending: view.pending }
          : filter === 'expanded'
            ? { available: view.available.filter(s => s.expanded), profiles: view.profiles }
            : filter === 'available'
              ? { available: view.available.filter(s => !s.expanded), profiles: view.profiles }
              : view;
        console.log(JSON.stringify(output, null, 2));
        return;
      }

      let skills = view.available;
      if (filter === 'expanded') skills = skills.filter(s => s.expanded);
      if (filter === 'available') skills = skills.filter(s => !s.expanded);

      if (filter === 'pending') {
        if (view.pending.length === 0) {
          printInfo('No pending skill requests');
        } else {
          for (const id of view.pending) {
            console.log(`  ○ ${id}`);
          }
        }
        return;
      }

      if (skills.length === 0) {
        printInfo('Loadout is empty. Use "skill-tree loadout add" or "skill-tree loadout profile" to add skills.');
        return;
      }

      for (const skill of skills) {
        const state = skill.expanded ? '▸' : '·';
        const tags = skill.tags.length > 0 ? ` [${skill.tags.join(', ')}]` : '';
        console.log(`  ${state} ${skill.id} - ${skill.name}${tags}`);
      }

      if (!globalOpts.quiet) {
        console.log();
        printInfo(`${skills.length} skill(s) in loadout`);
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
