/**
 * sync command - Bidirectional sync for imported skills
 */

import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawn } from 'child_process';
import { getSkillBank, type GlobalOptions } from '../../utils/skillbank.js';
import { printError, printInfo, printSuccess, printWarning } from '../../utils/output.js';
import { parseIndexerExport } from '../../../import/index.js';
import { createSyncService, type ConflictResolution } from '../../../services/sync.js';

export const syncCommand = new Command('sync')
  .description('Sync imported skills with remote sources')
  .option('--status', 'Show sync status for all imported skills')
  .option('--pull', 'Pull remote changes for skills that need updates')
  .option('--dry-run', 'Preview changes without making them')
  .option('--force', 'Force sync even for conflicting skills')
  .option('--resolve <strategy>', 'Conflict resolution: local, remote, manual', 'manual')
  .option('--skill <id>', 'Sync specific skill only')
  .option('--import', 'Import from indexer export (legacy mode)')
  .option('--export-path <path>', 'Path to indexer export file (for --import)')
  .option('--indexed-only', 'Only sync indexed skills (for --import)')
  .action(async (options: {
    status?: boolean;
    pull?: boolean;
    dryRun?: boolean;
    force?: boolean;
    resolve?: string;
    skill?: string;
    import?: boolean;
    exportPath?: string;
    indexedOnly?: boolean;
  }, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      // Legacy import mode
      if (options.import) {
        await runLegacyImport(options, globalOpts);
        return;
      }

      const skillBank = await getSkillBank(globalOpts);
      const syncService = createSyncService(skillBank, {
        githubToken: process.env.GITHUB_TOKEN,
        conflictResolution: options.resolve as ConflictResolution,
      });

      await syncService.initialize();

      // Show status
      if (options.status) {
        if (!globalOpts.quiet) {
          printInfo('Checking sync status...');
        }

        const results = await syncService.checkForUpdates();
        const summary = await syncService.getStatusSummary();

        if (globalOpts.json) {
          console.log(JSON.stringify({ results, summary }, null, 2));
          return;
        }

        console.log('');
        console.log('Sync Status Summary');
        console.log('='.repeat(40));
        console.log(`  Total imported skills: ${summary.total}`);
        console.log(`  Synced:                ${summary.synced}`);
        console.log(`  Local modified:        ${summary.localModified}`);
        console.log(`  Remote modified:       ${summary.remoteModified}`);
        console.log(`  Conflicts:             ${summary.conflicts}`);
        console.log(`  Never synced:          ${summary.neverSynced}`);

        if (summary.lastCheck) {
          console.log(`  Last check:            ${summary.lastCheck.toISOString()}`);
        }

        // Show details for non-synced skills
        const needsAction = results.filter(r => r.status !== 'synced');
        if (needsAction.length > 0) {
          console.log('');
          console.log('Skills needing attention:');
          for (const result of needsAction) {
            const icon = result.status === 'conflict' ? '⚠️' :
                        result.status === 'remote-modified' ? '↓' :
                        result.status === 'local-modified' ? '↑' : '?';
            console.log(`  ${icon} ${result.skillName} (${result.skillId})`);
            console.log(`      Status: ${result.status}`);
            console.log(`      Local version: ${result.localVersion}`);
            if (result.remoteVersion) {
              console.log(`      Remote version: ${result.remoteVersion}`);
            }
          }
        }

        return;
      }

      // Pull remote changes
      if (options.pull) {
        if (!globalOpts.quiet) {
          if (options.dryRun) {
            printInfo('Checking for remote changes (dry run)...');
          } else {
            printInfo('Pulling remote changes...');
          }
        }

        const pullResult = await syncService.pullRemoteChanges({
          skillIds: options.skill ? [options.skill] : undefined,
          conflictResolution: options.force ? 'remote' : options.resolve as ConflictResolution,
          dryRun: options.dryRun,
        });

        if (globalOpts.json) {
          console.log(JSON.stringify(pullResult, null, 2));
          return;
        }

        if (options.dryRun) {
          console.log('');
          console.log('Would pull the following updates:');
          console.log(`  Skills to update: ${pullResult.pulled}`);
          console.log(`  Skipped: ${pullResult.skipped}`);
          console.log(`  Conflicts: ${pullResult.conflicts}`);
        } else {
          printSuccess('Sync completed');
          console.log(`  Pulled: ${pullResult.pulled}`);
          console.log(`  Skipped: ${pullResult.skipped}`);
          console.log(`  Conflicts: ${pullResult.conflicts}`);

          if (pullResult.updates.length > 0) {
            console.log('');
            console.log('Updated skills:');
            for (const update of pullResult.updates) {
              console.log(`  - ${update.skillId}: ${update.previousVersion} -> ${update.newVersion}`);
            }
          }
        }

        if (pullResult.errors.length > 0) {
          printWarning('\nErrors:');
          for (const error of pullResult.errors) {
            console.log(`  - ${error}`);
          }
        }

        return;
      }

      // Default: show help
      printInfo('Usage:');
      console.log('  skill-tree index sync --status    Show sync status');
      console.log('  skill-tree index sync --pull      Pull remote changes');
      console.log('  skill-tree index sync --import    Import from indexer export');
      console.log('');
      console.log('Options:');
      console.log('  --dry-run              Preview changes');
      console.log('  --force                Force sync for conflicts');
      console.log('  --resolve <strategy>   Conflict resolution: local, remote, manual');
      console.log('  --skill <id>           Sync specific skill');
    } catch (err) {
      printError((err as Error).message);
      process.exit(1);
    }
  });

/**
 * Legacy import mode using skillindexer export
 */
async function runLegacyImport(
  options: { exportPath?: string; indexedOnly?: boolean; dryRun?: boolean },
  globalOpts: GlobalOptions
): Promise<void> {
  let exportPath = options.exportPath;

  // If no export path provided, generate one
  if (!exportPath) {
    if (!globalOpts.quiet) {
      printInfo('Exporting skills from indexer...');
    }

    exportPath = path.join(os.tmpdir(), `skill-tree-sync-${Date.now()}.json`);

    const args = ['export-skilltree', '-o', exportPath, '-f', 'json'];
    if (options.indexedOnly) args.push('--indexed-only');

    await runSkillIndexer(args, true);

    if (!fs.existsSync(exportPath)) {
      printError('Failed to export skills from indexer');
      process.exit(1);
    }
  }

  // Read and parse the export
  if (!globalOpts.quiet) {
    printInfo(`Reading export from ${exportPath}...`);
  }

  const content = fs.readFileSync(exportPath, 'utf-8');
  const { skills, stats } = parseIndexerExport(content);

  if (!globalOpts.quiet) {
    printInfo(`Found ${stats.total} skills (${stats.withStructuredContent} with structured content)`);
  }

  if (options.dryRun) {
    console.log('');
    console.log('Would import the following skills:');
    for (const skill of skills.slice(0, 20)) {
      console.log(`  - ${skill.id} (${skill.name})`);
    }
    if (skills.length > 20) {
      console.log(`  ... and ${skills.length - 20} more`);
    }
    return;
  }

  // Import into SkillBank
  const skillBank = await getSkillBank(globalOpts);
  const result = await skillBank.importSkills(skills);

  // Clean up temp file
  if (!options.exportPath && exportPath) {
    try {
      fs.unlinkSync(exportPath);
    } catch {
      // Ignore cleanup errors
    }
  }

  if (globalOpts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  printSuccess(`Synced ${result.imported} skills into SkillBank`);
  if (result.failed > 0) {
    printWarning(`Failed to sync ${result.failed} skills`);
  }
}

async function runSkillIndexer(args: string[], quiet: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('skillindexer', args, {
      stdio: quiet ? 'pipe' : 'inherit',
      shell: true,
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to run skillindexer: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`skillindexer exited with code ${code}`));
      }
    });
  });
}
