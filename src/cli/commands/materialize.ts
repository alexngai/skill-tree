/**
 * materialize command - One-shot materialization of skills to agent-discoverable paths
 *
 * Usage:
 *   skill-tree materialize --paths .claude/skills,.agent/skills --agents-md ./AGENTS.md
 *
 * Creates symlinks (or copies) from standard discovery paths into .skilltree/skills/
 * and generates AGENTS.md. Useful for CI, scripting, and manual invocation.
 *
 * Note: If you also use "skill-tree sync" for AGENTS.md, avoid pointing both at
 * the same file. The materializer uses <!-- SKILLTREE_START/END --> markers to
 * own its section and won't clobber other content, but the sync command overwrites
 * the entire file.
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError, printSuccess, printInfo, printWarning } from '../utils/output.js';
import { Materializer } from '../../materialization/materializer.js';
import type { MaterializationConfig } from '../../types.js';

interface MaterializeOptions extends GlobalOptions {
  paths?: string;
  agentsMd?: string;
  format?: 'xml' | 'markdown' | 'json';
  mode?: 'symlink' | 'copy';
  watch?: boolean;
}

export const materializeCommand = new Command('materialize')
  .description('Materialize skills to agent-discoverable paths')
  .option('--paths <dirs>', 'Comma-separated target directories (e.g. .claude/skills,.agent/skills)')
  .option('--agents-md <path>', 'Path to write AGENTS.md')
  .option('--format <format>', 'AGENTS.md format: xml, markdown, json', 'xml')
  .option('--mode <mode>', 'Materialization mode: symlink or copy', 'symlink')
  .option('-w, --watch', 'Watch for changes and re-materialize')
  .action(async (options: MaterializeOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      if (!options.paths && !options.agentsMd) {
        printError('Specify at least --paths or --agents-md');
        console.log('');
        printInfo('Examples:');
        console.log('  skill-tree materialize --paths .claude/skills,.agent/skills');
        console.log('  skill-tree materialize --agents-md ./AGENTS.md');
        console.log('  skill-tree materialize --paths .claude/skills --agents-md ./AGENTS.md --mode copy');
        process.exit(1);
      }

      const skillBank = await createSkillBankFromOptions(globalOpts);
      const storage = skillBank.getStorage();

      // Resolve basePath from the skill bank's storage
      const basePath = (globalOpts.path || '.');

      const symlinkPaths = options.paths
        ? options.paths.split(',').map((p: string) => p.trim()).filter(Boolean)
        : [];

      const config: MaterializationConfig = {
        enabled: true,
        mode: options.mode as 'symlink' | 'copy' ?? 'symlink',
        symlinkPaths,
        agentsMdPath: options.agentsMd,
        agentsMdFormat: options.format as 'xml' | 'markdown' | 'json' ?? 'xml',
        debounceMs: 500,
      };

      const materializer = new Materializer(storage, basePath, config);

      // Run one-shot materialization
      await materializer.initialize();

      const skills = await storage.listSkills();
      printSuccess(`Materialized ${skills.length} skill(s)`);

      if (symlinkPaths.length > 0) {
        const modeLabel = config.mode === 'copy' ? 'Copied' : 'Symlinked';
        for (const p of symlinkPaths) {
          printInfo(`${modeLabel} to: ${p}`);
        }
      }

      if (options.agentsMd) {
        printInfo(`AGENTS.md written to: ${options.agentsMd}`);
      }

      // Watch mode
      if (options.watch) {
        printInfo('Watching for changes... (Ctrl+C to stop)');
        printWarning(
          'Note: Only detects changes to .skilltree/skills/. ' +
          'Changes via the SkillBank API are handled automatically when materialization is enabled in config.'
        );
        materializer.watch();

        // Keep process alive
        await new Promise<void>((resolve) => {
          process.on('SIGINT', () => {
            materializer.shutdown();
            resolve();
          });
        });
      } else {
        materializer.shutdown();
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
