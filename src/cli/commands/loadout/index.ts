/**
 * Loadout command group - manage skill loadouts for agent sessions
 */

import { Command } from 'commander';
import { listSubcommand } from './list.js';
import { searchSubcommand } from './search.js';
import { addSubcommand } from './add.js';
import { removeSubcommand } from './remove.js';
import { profileSubcommand } from './profile.js';
import { setSubcommand } from './set.js';
import { expandSubcommand } from './expand.js';
import { collapseSubcommand } from './collapse.js';
import { useSubcommand } from './use.js';
import { getSubcommand } from './get.js';
import { renderSubcommand } from './render.js';
import { clearSubcommand } from './clear.js';
import { browseSubcommand } from './browse.js';

export const loadoutCommand = new Command('loadout')
  .description('Manage skill loadouts for agent sessions')
  .addCommand(listSubcommand)
  .addCommand(searchSubcommand)
  .addCommand(addSubcommand)
  .addCommand(removeSubcommand)
  .addCommand(profileSubcommand)
  .addCommand(setSubcommand)
  .addCommand(expandSubcommand)
  .addCommand(collapseSubcommand)
  .addCommand(useSubcommand)
  .addCommand(getSubcommand)
  .addCommand(renderSubcommand)
  .addCommand(clearSubcommand)
  .addCommand(browseSubcommand);
