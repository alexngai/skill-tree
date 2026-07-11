/**
 * Config Command
 * View and manage skill-tree configuration
 */

import { Command } from 'commander';
import * as fs from 'fs';
import {
  loadConfig,
  getConfigPath,
  getConfigDir,
  ConfigLoader,
  expandPath,
  DEFAULT_CONFIG,
} from '../../config/index.js';

export const configCommand = new Command('config')
  .description('View and manage configuration');

/**
 * Show current configuration
 */
configCommand
  .command('show')
  .description('Show current configuration')
  .option('--path <path>', 'Path to specific config value (e.g., storage.path)')
  .action((options) => {
    const globalOpts = configCommand.parent?.opts() || {};
    const configPath = globalOpts.config as string | undefined;
    const loader = new ConfigLoader(configPath);
    const config = loader.load();

    if (options.path) {
      const value = loader.get(options.path);
      if (value === undefined) {
        console.error(`Config path not found: ${options.path}`);
        process.exit(1);
      }
      if (globalOpts.json) {
        console.log(JSON.stringify(value, null, 2));
      } else {
        console.log(value);
      }
    } else {
      if (globalOpts.json) {
        console.log(JSON.stringify(config, null, 2));
      } else {
        console.log('Current Configuration:');
        console.log('='.repeat(40));
        console.log(`Config file: ${expandPath(configPath || getConfigPath())}`);
        console.log('');
        printConfig(config, 0);
      }
    }
  });

/**
 * Initialize configuration file
 */
configCommand
  .command('init')
  .description('Create default configuration file')
  .option('-f, --force', 'Overwrite existing config file')
  .action((options) => {
    const globalOpts = configCommand.parent?.opts() || {};
    const configPath = expandPath((globalOpts.config as string) || getConfigPath());

    if (fs.existsSync(configPath) && !options.force) {
      console.error(`Config file already exists: ${configPath}`);
      console.error('Use --force to overwrite');
      process.exit(1);
    }

    const loader = new ConfigLoader(configPath);
    loader.createDefaultConfigFile();

    if (!(globalOpts.quiet ?? false)) {
      console.log(`Created config file: ${configPath}`);
    }
  });

/**
 * Show config file path
 */
configCommand
  .command('path')
  .description('Show configuration file path')
  .action(() => {
    const globalOpts = configCommand.parent?.opts() || {};
    const configPath = (globalOpts.config as string) || getConfigPath();
    console.log(expandPath(configPath));
  });

/**
 * Edit configuration file
 */
configCommand
  .command('edit')
  .description('Open configuration file in editor')
  .action(() => {
    const globalOpts = configCommand.parent?.opts() || {};
    const configPath = expandPath((globalOpts.config as string) || getConfigPath());

    // Ensure config exists
    if (!fs.existsSync(configPath)) {
      const loader = new ConfigLoader(configPath);
      loader.createDefaultConfigFile();
    }

    const editor = process.env.EDITOR || process.env.VISUAL || 'nano';

    // Import child_process dynamically to avoid issues
    import('child_process')
      .then(({ spawn }) => {
        // Split a multi-word editor command (e.g. EDITOR="code -w") so we can run
        // without a shell. Passing shell:true would let a crafted $EDITOR/$VISUAL
        // inject arbitrary commands.
        const [editorCmd, ...editorArgs] = editor.trim().split(/\s+/);
        const child = spawn(editorCmd, [...editorArgs, configPath], {
          stdio: 'inherit',
        });

        child.on('exit', (code) => {
          process.exit(code || 0);
        });
      })
      .catch((error) => {
        console.error('Failed to open editor:', error.message);
        process.exit(1);
      });
  });

/**
 * Show defaults
 */
configCommand
  .command('defaults')
  .description('Show default configuration values')
  .action(() => {
    const globalOpts = configCommand.parent?.opts() || {};

    if (globalOpts.json) {
      console.log(JSON.stringify(DEFAULT_CONFIG, null, 2));
    } else {
      console.log('Default Configuration:');
      console.log('='.repeat(40));
      printConfig(DEFAULT_CONFIG, 0);
    }
  });

/**
 * Validate configuration
 */
configCommand
  .command('validate')
  .description('Validate configuration file')
  .action(() => {
    const globalOpts = configCommand.parent?.opts() || {};
    const configPath = expandPath((globalOpts.config as string) || getConfigPath());

    if (!fs.existsSync(configPath)) {
      console.error(`Config file not found: ${configPath}`);
      process.exit(1);
    }

    try {
      const loader = new ConfigLoader(configPath);
      const config = loader.load();

      // Check required fields
      const errors: string[] = [];

      if (!config.storage.path) {
        errors.push('storage.path is required');
      }

      if (config.indexer.min_confidence < 0 || config.indexer.min_confidence > 1) {
        errors.push('indexer.min_confidence must be between 0 and 1');
      }
      if (config.indexer.batch_size < 1) {
        errors.push('indexer.batch_size must be at least 1');
      }

      if (config.matching.similarity_threshold < 0 || config.matching.similarity_threshold > 1) {
        errors.push('matching.similarity_threshold must be between 0 and 1');
      }

      if (errors.length > 0) {
        console.error('Configuration errors:');
        for (const error of errors) {
          console.error(`  - ${error}`);
        }
        process.exit(1);
      }

      if (!(globalOpts.quiet ?? false)) {
        console.log('Configuration is valid');
      }
    } catch (error) {
      console.error('Failed to parse config file:', (error as Error).message);
      process.exit(1);
    }
  });

/**
 * Print config object with indentation
 */
function printConfig(obj: unknown, indent: number): void {
  const prefix = '  '.repeat(indent);

  if (typeof obj !== 'object' || obj === null) {
    console.log(`${prefix}${obj}`);
    return;
  }

  if (Array.isArray(obj)) {
    if (obj.length === 0) {
      console.log(`${prefix}[]`);
    } else {
      for (const item of obj) {
        console.log(`${prefix}- ${item}`);
      }
    }
    return;
  }

  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      console.log(`${prefix}${key}:`);
      printConfig(value, indent + 1);
    } else if (Array.isArray(value)) {
      console.log(`${prefix}${key}:`);
      printConfig(value, indent + 1);
    } else {
      const displayValue = value === undefined ? '(not set)' : value;
      console.log(`${prefix}${key}: ${displayValue}`);
    }
  }
}
