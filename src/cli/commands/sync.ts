/**
 * sync command - Multi-agent skill synchronization
 */

import { Command } from 'commander';
import * as path from 'path';
import * as fs from 'fs';
import type { GlobalOptions } from '../utils/skillbank.js';
import { printError, printInfo, printSuccess, printWarning } from '../utils/output.js';
import { getSkillPath } from '../utils/skillbank.js';
import {
  GitSyncAdapter,
  createDefaultSyncConfig,
  type SyncConfig,
  type SkillConflict,
} from '../../sync/index.js';

// Path to sync config file
function getSyncConfigPath(basePath: string): string {
  return path.join(basePath, '.skillbank', 'sync-config.json');
}

// Load sync config
async function loadSyncConfig(basePath: string): Promise<SyncConfig | null> {
  const configPath = getSyncConfigPath(basePath);
  try {
    const content = await fs.promises.readFile(configPath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
}

// Save sync config
async function saveSyncConfig(basePath: string, config: SyncConfig): Promise<void> {
  const configPath = getSyncConfigPath(basePath);
  await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
  await fs.promises.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
}

// Create the sync adapter
async function createSyncAdapter(
  basePath: string,
  globalOpts: GlobalOptions
): Promise<GitSyncAdapter | null> {
  const config = await loadSyncConfig(basePath);

  if (!config) {
    printError('Sync not configured. Run "skill-tree sync init" first.');
    return null;
  }

  const adapter = new GitSyncAdapter({
    repoPath: basePath,
    config,
  });

  await adapter.initialize();
  return adapter;
}

// ===========================================================================
// Main sync command
// ===========================================================================

export const syncCommand = new Command('sync')
  .description('Multi-agent skill synchronization')
  .addCommand(initCommand())
  .addCommand(statusCommand())
  .addCommand(pullCommand())
  .addCommand(pushCommand())
  .addCommand(conflictsCommand())
  .addCommand(resolveCommand());

// ===========================================================================
// sync init
// ===========================================================================

function initCommand(): Command {
  return new Command('init')
    .description('Initialize sync configuration')
    .requiredOption('-r, --remote <url>', 'Remote repository URL')
    .requiredOption('-a, --agent <id>', 'Agent ID (slug format)')
    .option('-b, --branch <branch>', 'Branch to sync with', 'main')
    .option('-n, --name <name>', 'Agent name (human-readable)')
    .option('-e, --env <environment>', 'Environment (production, staging, etc.)')
    .action(async (options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        // Check if already configured
        const existing = await loadSyncConfig(basePath);
        if (existing) {
          printWarning('Sync already configured. Overwriting...');
        }

        // Create config
        const config = createDefaultSyncConfig(options.remote, options.agent, {
          branch: options.branch,
          agentName: options.name,
          environment: options.env,
        });

        // Verify it's a git repo
        const gitDir = path.join(basePath, '.git');
        if (!fs.existsSync(gitDir)) {
          printError(`Not a git repository: ${basePath}`);
          printInfo('Initialize a git repository first with: git init');
          process.exit(1);
        }

        // Save config
        await saveSyncConfig(basePath, config);

        printSuccess('Sync configured successfully!');
        console.log();
        printInfo(`Remote: ${options.remote}`);
        printInfo(`Branch: ${options.branch}`);
        printInfo(`Agent ID: ${options.agent}`);
        if (options.name) {
          printInfo(`Agent Name: ${options.name}`);
        }
        if (options.env) {
          printInfo(`Environment: ${options.env}`);
        }
        console.log();
        printInfo('Run "skill-tree sync pull" to fetch skills from remote.');
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}

// ===========================================================================
// sync status
// ===========================================================================

function statusCommand(): Command {
  return new Command('status')
    .description('Show sync status')
    .action(async (_options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        const adapter = await createSyncAdapter(basePath, globalOpts);
        if (!adapter) return;

        const status = await adapter.status();

        if (globalOpts.json) {
          console.log(JSON.stringify(status, null, 2));
          return;
        }

        console.log();
        printInfo(`Branch: ${status.branch}`);
        printInfo(`Remote: ${status.remoteUrl}`);
        console.log();

        if (!status.connected) {
          printWarning('Not connected to remote');
        } else {
          if (status.localAhead > 0) {
            printWarning(`Your branch is ahead by ${status.localAhead} commit(s)`);
          }
          if (status.remoteBehind > 0) {
            printWarning(`Your branch is behind by ${status.remoteBehind} commit(s)`);
          }
          if (status.localAhead === 0 && status.remoteBehind === 0) {
            printSuccess('Up to date with remote');
          }
        }

        if (status.modifiedSkills.length > 0) {
          console.log();
          printInfo(`Modified skills (${status.modifiedSkills.length}):`);
          for (const skillId of status.modifiedSkills) {
            console.log(`  - ${skillId}`);
          }
        }

        if (status.pendingConflicts > 0) {
          console.log();
          printWarning(`Pending conflicts: ${status.pendingConflicts}`);
          printInfo('Run "skill-tree sync conflicts" to see details');
        }

        if (status.lastSync) {
          console.log();
          printInfo(`Last sync: ${status.lastSync.toLocaleString()}`);
        }
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}

// ===========================================================================
// sync pull
// ===========================================================================

function pullCommand(): Command {
  return new Command('pull')
    .description('Pull skills from remote')
    .option('-s, --skills <ids>', 'Specific skill IDs (comma-separated)')
    .option('-f, --force', 'Force overwrite local changes')
    .option('-d, --dry-run', 'Preview changes without applying')
    .action(async (options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        const adapter = await createSyncAdapter(basePath, globalOpts);
        if (!adapter) return;

        const skillIds = options.skills?.split(',').map((s: string) => s.trim());

        if (options.dryRun) {
          printInfo('Dry run - no changes will be applied');
          console.log();
        }

        const result = await adapter.pull({
          skillIds,
          force: options.force,
          dryRun: options.dryRun,
        });

        if (globalOpts.json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }

        // Report results
        if (result.pulled.length === 0 && result.conflicts.length === 0) {
          printSuccess('Already up to date');
          return;
        }

        if (result.pulled.length > 0) {
          console.log();
          printSuccess(`Pulled ${result.pulled.length} skill(s):`);
          for (const change of result.pulled) {
            const icon =
              change.changeType === 'added'
                ? '+'
                : change.changeType === 'deleted'
                ? '-'
                : '~';
            console.log(`  ${icon} ${change.skillId}`);
          }
        }

        if (result.autoMerged.length > 0) {
          console.log();
          printInfo(`Auto-merged ${result.autoMerged.length} skill(s):`);
          for (const merge of result.autoMerged) {
            console.log(`  ~ ${merge.skillId}`);
          }
        }

        if (result.conflicts.length > 0) {
          console.log();
          printWarning(`Conflicts (${result.conflicts.length}):`);
          for (const conflict of result.conflicts) {
            console.log(`  ! ${conflict.skillId}`);
            for (const field of conflict.conflictingFields) {
              console.log(`    - ${field}`);
            }
          }
          console.log();
          printInfo('Run "skill-tree sync conflicts" to resolve');
        }

        if (result.errors.length > 0) {
          console.log();
          printError(`Errors (${result.errors.length}):`);
          for (const err of result.errors) {
            console.log(`  - ${err.skillId || 'general'}: ${err.message}`);
          }
        }
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}

// ===========================================================================
// sync push
// ===========================================================================

function pushCommand(): Command {
  return new Command('push')
    .description('Push skills to remote')
    .option('-s, --skills <ids>', 'Specific skill IDs (comma-separated)')
    .option('-m, --message <msg>', 'Custom commit message')
    .option('-f, --force', 'Force push (overwrites remote)')
    .action(async (options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        const adapter = await createSyncAdapter(basePath, globalOpts);
        if (!adapter) return;

        const skillIds = options.skills?.split(',').map((s: string) => s.trim());

        if (options.force) {
          printWarning('Force push enabled - this may overwrite remote changes!');
        }

        const result = await adapter.push({
          skillIds,
          message: options.message,
          force: options.force,
        });

        if (globalOpts.json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }

        // Report results
        if (result.pushed.length === 0 && result.errors.length === 0) {
          printInfo('Nothing to push');
          return;
        }

        if (result.pushed.length > 0) {
          console.log();
          printSuccess(`Pushed ${result.pushed.length} skill(s):`);
          for (const change of result.pushed) {
            const icon = change.changeType === 'added' ? '+' : '~';
            console.log(`  ${icon} ${change.skillId}`);
          }
        }

        if (result.errors.length > 0) {
          console.log();
          if (result.errors.some((e) => e.type === 'conflict')) {
            printWarning('Push rejected - remote has changes');
            printInfo('Run "skill-tree sync pull" first, then try again');
          } else {
            printError(`Errors (${result.errors.length}):`);
            for (const err of result.errors) {
              console.log(`  - ${err.skillId || 'general'}: ${err.message}`);
            }
          }
        }
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}

// ===========================================================================
// sync conflicts
// ===========================================================================

function conflictsCommand(): Command {
  return new Command('conflicts')
    .description('List pending conflicts')
    .option('-v, --verbose', 'Show detailed conflict information')
    .action(async (options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        const adapter = await createSyncAdapter(basePath, globalOpts);
        if (!adapter) return;

        const conflicts = await adapter.listConflicts();

        if (globalOpts.json) {
          console.log(JSON.stringify(conflicts, null, 2));
          return;
        }

        if (conflicts.length === 0) {
          printSuccess('No pending conflicts');
          return;
        }

        console.log();
        printWarning(`${conflicts.length} conflict(s) pending resolution:`);
        console.log();

        for (const conflict of conflicts) {
          console.log(`  ${conflict.skillId}`);
          console.log(`    Detected: ${conflict.detectedAt.toLocaleString()}`);
          console.log(`    Local version: ${conflict.localVersion.version}`);
          console.log(`    Remote version: ${conflict.remoteVersion.version}`);
          console.log(`    Conflicting fields:`);
          for (const field of conflict.conflictingFields) {
            console.log(`      - ${field}`);
          }

          if (options.verbose && conflict.fieldConflicts.length > 0) {
            console.log(`    Details:`);
            for (const fc of conflict.fieldConflicts) {
              console.log(`      ${fc.field}: ${fc.reason}`);
            }
          }

          if (conflict.suggestedResolution) {
            console.log(
              `    Suggested resolution available (confidence: ${Math.round(conflict.confidence * 100)}%)`
            );
          }

          console.log();
        }

        printInfo('To resolve a conflict:');
        console.log('  skill-tree sync resolve <skill-id> --accept-local');
        console.log('  skill-tree sync resolve <skill-id> --accept-remote');
        console.log('  skill-tree sync resolve <skill-id> --accept-merged');
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}

// ===========================================================================
// sync resolve
// ===========================================================================

function resolveCommand(): Command {
  return new Command('resolve')
    .description('Resolve a conflict')
    .argument('<skill-id>', 'Skill ID to resolve')
    .option('-l, --accept-local', 'Accept local version')
    .option('-r, --accept-remote', 'Accept remote version')
    .option('-m, --accept-merged', 'Accept auto-merged suggestion')
    .action(async (skillId: string, options, command: Command) => {
      const globalOpts = command.optsWithGlobals() as GlobalOptions;
      const basePath = getSkillPath(globalOpts);

      try {
        const adapter = await createSyncAdapter(basePath, globalOpts);
        if (!adapter) return;

        // Determine resolution strategy
        let strategy: 'accept-local' | 'accept-remote' | 'accept-merged';

        if (options.acceptLocal) {
          strategy = 'accept-local';
        } else if (options.acceptRemote) {
          strategy = 'accept-remote';
        } else if (options.acceptMerged) {
          strategy = 'accept-merged';
        } else {
          printError('Specify a resolution strategy:');
          console.log('  --accept-local   Keep your local version');
          console.log('  --accept-remote  Accept the remote version');
          console.log('  --accept-merged  Accept the auto-merged suggestion');
          process.exit(1);
          return;
        }

        await adapter.resolveConflict(skillId, { strategy });

        printSuccess(`Resolved conflict for ${skillId} using ${strategy}`);
        printInfo('The resolved version has been staged. Run "skill-tree sync push" when ready.');
      } catch (error) {
        printError((error as Error).message);
        process.exit(1);
      }
    });
}
