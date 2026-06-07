#!/usr/bin/env node
/**
 * skill-tree CLI
 * Management tool for agent skills
 */

import { Command } from 'commander';
import { VERSION } from '../index.js';
import { loadConfig, getConfigPath } from '../config/index.js';
import { listCommand } from './commands/list.js';
import { showCommand } from './commands/show.js';
import { searchCommand } from './commands/search.js';
import { statsCommand } from './commands/stats.js';
import { versionsCommand } from './commands/versions.js';
import { diffCommand } from './commands/diff.js';
import { rollbackCommand } from './commands/rollback.js';
import { forkCommand } from './commands/fork.js';
import { deprecateCommand } from './commands/deprecate.js';
import { activateCommand } from './commands/activate.js';
import { deleteCommand } from './commands/delete.js';
import { exportCommand } from './commands/export.js';
import { importCommand } from './commands/import.js';
import { indexerCommand } from './commands/indexer/index.js';
import { configCommand } from './commands/config.js';
import { syncCommand } from './commands/sync.js';
import { readCommand } from './commands/read.js';
import { materializeCommand } from './commands/materialize.js';
import { loadoutCommand } from './commands/loadout/index.js';
import { skillnetCommand } from './commands/skillnet.js';

const program = new Command();

// Load configuration
const config = loadConfig();

program
  .name('skill-tree')
  .description('Management CLI for agent skills')
  .version(VERSION)
  .option('-p, --path <dir>', 'Skills directory path', config.storage.path)
  .option('-c, --config <file>', 'Config file path', getConfigPath())
  .option('--json', 'Output as JSON', config.cli.output_format === 'json')
  .option('-q, --quiet', 'Suppress non-essential output', config.cli.quiet)
  .option('--no-color', 'Disable colored output', !config.cli.color);

// Register commands
program.addCommand(listCommand);
program.addCommand(showCommand);
program.addCommand(searchCommand);
program.addCommand(statsCommand);
program.addCommand(versionsCommand);
program.addCommand(diffCommand);
program.addCommand(rollbackCommand);
program.addCommand(forkCommand);
program.addCommand(deprecateCommand);
program.addCommand(activateCommand);
program.addCommand(deleteCommand);
program.addCommand(exportCommand);
program.addCommand(importCommand);
program.addCommand(indexerCommand);
program.addCommand(configCommand);
program.addCommand(syncCommand);
program.addCommand(readCommand);
program.addCommand(materializeCommand);
program.addCommand(loadoutCommand);
program.addCommand(skillnetCommand);

// Parse and execute
program.parse();
