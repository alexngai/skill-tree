#!/usr/bin/env node
/**
 * Skills Indexer CLI
 */

import { Command } from 'commander';
import ora from 'ora';
import pc from 'picocolors';
import { mkdir } from 'fs/promises';
import { dirname } from 'path';
import * as readline from 'readline';

import { loadConfig, getConfig } from './config.js';
import { createDatabase } from './database/index.js';
import { ScraperService } from './scraper/index.js';
import { IndexerService, TaxonomyManager, RelationshipDetector } from './indexer/index.js';
import { logger, setLogLevel } from './utils/index.js';
import { exportSkills } from './compat/index.js';
import type { SkillSource, DatabaseAdapter, RawSkill, IndexedSkill, TaxonomyTree } from './types/index.js';

const VERSION = '0.1.0';

// Initialize database lazily
let db: DatabaseAdapter | null = null;

async function getDatabase(): Promise<DatabaseAdapter> {
  if (!db) {
    const config = getConfig();
    await mkdir(dirname(config.database.path), { recursive: true });
    db = createDatabase(config.database);
    await db.connect();
    await db.migrate();
  }
  return db;
}

/**
 * Interactive tree browser
 */
interface TreeItem {
  node: TaxonomyTree;
  depth: number;
  expanded: boolean;
  parent?: TreeItem;
}

async function runInteractiveTreeBrowser(
  database: DatabaseAdapter,
  taxonomy: TaxonomyManager,
  initialTree: TaxonomyTree
): Promise<void> {
  // Flatten tree into navigable items
  const items: TreeItem[] = [];
  let selectedIndex = 0;
  let currentPath: string[] = [];

  function flattenTree(tree: TaxonomyTree, depth: number, parent?: TreeItem): void {
    const item: TreeItem = { node: tree, depth, expanded: depth === 0, parent };
    items.push(item);

    if (item.expanded && tree.children.length > 0) {
      for (const child of tree.children) {
        flattenTree(child, depth + 1, item);
      }
    }
  }

  function rebuildItems(): void {
    items.length = 0;
    flattenTree(initialTree, 0);
  }

  function render(): void {
    // Clear screen
    process.stdout.write('\x1B[2J\x1B[H');

    console.log(pc.bold(pc.cyan('Taxonomy Browser')));
    console.log(pc.dim('Use ↑/↓ to navigate, Enter to expand/collapse, s to show skills, q to quit\n'));

    if (currentPath.length > 0) {
      console.log(pc.dim(`Path: ${currentPath.join(' > ')}\n`));
    }

    // Calculate visible window
    const maxVisible = Math.min(process.stdout.rows - 8, items.length);
    let startIndex = Math.max(0, selectedIndex - Math.floor(maxVisible / 2));
    const endIndex = Math.min(items.length, startIndex + maxVisible);

    if (endIndex - startIndex < maxVisible) {
      startIndex = Math.max(0, endIndex - maxVisible);
    }

    for (let i = startIndex; i < endIndex; i++) {
      const item = items[i]!;
      const indent = '  '.repeat(item.depth);
      const isSelected = i === selectedIndex;

      const hasChildren = item.node.children.length > 0;
      const prefix = hasChildren ? (item.expanded ? '▼' : '▶') : '•';
      const skillCount = item.node.node.skillCount > 0
        ? pc.dim(` (${item.node.node.skillCount} skills)`)
        : '';

      let line = `${indent}${prefix} ${item.node.node.name}${skillCount}`;

      if (isSelected) {
        line = pc.bgBlue(pc.white(line));
      }

      console.log(line);
    }

    // Show scroll indicators
    if (startIndex > 0) {
      console.log(pc.dim('\n  ↑ more above'));
    }
    if (endIndex < items.length) {
      console.log(pc.dim('  ↓ more below'));
    }
  }

  async function showSkillsForNode(item: TreeItem): Promise<void> {
    const skills = await database.getSkillsInNode(item.node.node.id);

    process.stdout.write('\x1B[2J\x1B[H');
    console.log(pc.bold(pc.cyan(`Skills in: ${item.node.node.name}`)));
    console.log(pc.dim('Press any key to return\n'));

    if (skills.length === 0) {
      console.log(pc.dim('No skills in this category.'));
    } else {
      for (const skill of skills.slice(0, 20)) {
        console.log(`${pc.green('•')} ${pc.bold(skill.name)}`);
        console.log(`  ${pc.dim(skill.description.substring(0, 60))}...`);
        console.log();
      }
      if (skills.length > 20) {
        console.log(pc.dim(`... and ${skills.length - 20} more`));
      }
    }

    // Wait for keypress
    await new Promise<void>((resolve) => {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.once('data', () => {
        process.stdin.setRawMode(false);
        resolve();
      });
    });
  }

  rebuildItems();
  render();

  // Setup keyboard input
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  return new Promise((resolve) => {
    const handleKey = async (key: string): Promise<void> => {
      // Handle special keys
      if (key === '\u001B[A') {
        // Up arrow
        selectedIndex = Math.max(0, selectedIndex - 1);
        render();
      } else if (key === '\u001B[B') {
        // Down arrow
        selectedIndex = Math.min(items.length - 1, selectedIndex + 1);
        render();
      } else if (key === '\r' || key === '\n') {
        // Enter - toggle expand/collapse
        const item = items[selectedIndex];
        if (item && item.node.children.length > 0) {
          item.expanded = !item.expanded;
          rebuildItems();
          // Try to keep selection on same node
          const newIndex = items.findIndex(i => i.node.node.id === item.node.node.id);
          if (newIndex !== -1) {
            selectedIndex = newIndex;
          }
          render();
        }
      } else if (key === 's' || key === 'S') {
        // Show skills
        const item = items[selectedIndex];
        if (item) {
          process.stdin.removeListener('data', handleKey);
          await showSkillsForNode(item);
          process.stdin.on('data', handleKey);
          render();
        }
      } else if (key === 'q' || key === 'Q' || key === '\u0003') {
        // Quit (q or Ctrl+C)
        process.stdin.setRawMode(false);
        process.stdout.write('\x1B[2J\x1B[H');
        resolve();
      }
    };

    process.stdin.on('data', handleKey);
  });
}

// Create CLI program
const program = new Command()
  .name('skillindexer')
  .description('AI-powered GitHub skills indexer')
  .version(VERSION)
  .option('-v, --verbose', 'Enable verbose output')
  .option('-q, --quiet', 'Minimal output')
  .hook('preAction', (thisCommand) => {
    const opts = thisCommand.opts() as { verbose?: boolean; quiet?: boolean };
    if (opts.verbose) setLogLevel('debug');
    if (opts.quiet) setLogLevel('error');
  });

// Scrape command
program
  .command('scrape')
  .description('Scrape skills from GitHub sources')
  .argument('[url]', 'Repository or awesome-list URL')
  .option('-d, --discover', 'Discover from default sources')
  .option('-f, --force', 'Force scrape even if no changes detected')
  .action(async (url?: string, options?: { discover?: boolean; force?: boolean }) => {
    const spinner = ora('Initializing...').start();

    try {
      loadConfig();
      const config = getConfig();
      const database = await getDatabase();

      const scraper = new ScraperService(database, {
        githubToken: config.github.token,
        cacheEnabled: config.cache.enabled,
        cacheDir: config.cache.directory,
        cacheTtlSeconds: config.cache.ttlSeconds,
        requestDelayMs: config.scraper.requestDelayMs,
        maxRetries: config.scraper.maxRetries,
      });

      await scraper.init();

      let sources: SkillSource[];

      if (url) {
        // Determine source type
        const isAwesomeList =
          url.includes('awesome') || url.includes('list');
        sources = [
          {
            type: isAwesomeList ? 'awesome-list' : 'repository',
            url,
          },
        ];
      } else if (options?.discover) {
        // Use default sources
        sources = config.sources.map((url) => ({
          type: 'awesome-list' as const,
          url,
        }));
      } else {
        spinner.fail('Please provide a URL or use --discover');
        process.exit(1);
      }

      spinner.text = `Scraping ${sources.length} source(s)...`;

      const results = await scraper.scrapeAll(sources, { force: options?.force });

      let totalDiscovered = 0;
      let totalScraped = 0;
      let totalSkipped = 0;
      let totalFailed = 0;
      let totalUnchanged = 0;

      for (const [sourceUrl, result] of results) {
        if (result.unchanged) {
          totalUnchanged++;
          logger.info(`${sourceUrl}: unchanged`);
          continue;
        }

        totalDiscovered += result.discovered;
        totalScraped += result.scraped;
        totalSkipped += result.skipped;
        totalFailed += result.failed;

        if (result.errors.length > 0) {
          logger.warn(`Errors from ${sourceUrl}:`);
          result.errors.forEach((e) => logger.warn(`  - ${e}`));
        }
      }

      const unchangedMsg = totalUnchanged > 0 ? `, ${totalUnchanged} unchanged` : '';
      spinner.succeed(
        `Scraped ${totalScraped} skills (${totalDiscovered} discovered, ${totalSkipped} existing, ${totalFailed} failed${unchangedMsg})`
      );
    } catch (err) {
      spinner.fail(`Scrape failed: ${err}`);
      process.exit(1);
    }
  });

// Index command
program
  .command('index')
  .description('Index unclassified skills using AI')
  .option('-s, --skill <id>', 'Index specific skill by ID')
  .option('--all', 'Re-index all skills (including already indexed)')
  .action(async (options: { skill?: string; all?: boolean }) => {
    const spinner = ora('Initializing...').start();

    try {
      loadConfig();
      const config = getConfig();
      const database = await getDatabase();

      const indexer = new IndexerService(database, {
        anthropicApiKey: config.anthropic.apiKey,
        claudeModel: config.anthropic.model,
        batchSize: config.indexer.batchSize,
        concurrency: config.indexer.concurrency,
        minConfidence: config.indexer.minConfidence,
      });

      if (options.skill) {
        spinner.text = `Indexing skill ${options.skill}...`;
        await indexer.reindexSkill(options.skill);
        spinner.succeed(`Indexed skill ${options.skill}`);
      } else {
        spinner.text = 'Indexing all unclassified skills...';
        const result = await indexer.indexAll();
        spinner.succeed(
          `Indexed ${result.indexed} skills (${result.failed} failed, ${result.skipped} skipped)`
        );

        if (result.errors.length > 0) {
          console.log('\nErrors:');
          result.errors.forEach((e) => console.log(`  ${pc.red('•')} ${e}`));
        }
      }
    } catch (err) {
      spinner.fail(`Index failed: ${err}`);
      process.exit(1);
    }
  });

// Detect relationships command
program
  .command('detect-relationships')
  .description('Detect relationships between indexed skills')
  .option('-s, --skill <id>', 'Detect relationships for specific skill')
  .option('--use-ai', 'Use AI for relationship reasoning (slower, more accurate)')
  .option('--clear', 'Clear existing relationships before detection')
  .action(async (options: { skill?: string; useAi?: boolean; clear?: boolean }) => {
    const spinner = ora('Initializing...').start();

    try {
      loadConfig();
      const config = getConfig();
      const database = await getDatabase();

      const detector = new RelationshipDetector(database, {
        apiKey: config.anthropic.apiKey,
        model: config.anthropic.model,
        useAI: options.useAi,
        minConfidence: 0.5,
      });

      if (options.skill) {
        spinner.text = `Detecting relationships for skill ${options.skill}...`;

        // Get the skill
        const skill = await database.getSkill(options.skill) || await database.getSkillBySlug(options.skill);
        if (!skill) {
          spinner.fail(`Skill not found: ${options.skill}`);
          process.exit(1);
        }

        // Clear existing if requested
        if (options.clear) {
          const cleared = await detector.clearRelationships(skill.id);
          logger.info(`Cleared ${cleared} existing relationships`);
        }

        // Get all indexed skills for comparison
        const allSkills = await database.listSkills({ status: ['indexed'] });

        const detected = await detector.detectForSkill(skill, allSkills);
        spinner.succeed(`Detected ${detected} new relationships for ${skill.name}`);

        // Show the relationships
        const relationships = await detector.getRelationshipsWithSkills(skill.id);
        if (relationships.length > 0) {
          console.log(`\n${pc.bold('Relationships:')}`);
          for (const rel of relationships) {
            const direction = rel.sourceSkillId === skill.id ? '→' : '←';
            const typeColor =
              rel.type === 'depends_on' ? pc.red :
              rel.type === 'extends' ? pc.green :
              rel.type === 'alternative' ? pc.yellow :
              pc.blue;

            console.log(`  ${direction} ${typeColor(`[${rel.type}]`)} ${rel.relatedSkill.name}`);
            console.log(`    ${pc.dim(rel.reasoning)}`);
          }
        }
      } else {
        spinner.text = 'Detecting relationships for all indexed skills...';

        // Clear all relationships if requested
        if (options.clear) {
          const skills = await database.listSkills({ status: ['indexed'] });
          let cleared = 0;
          for (const skill of skills) {
            cleared += await detector.clearRelationships(skill.id);
          }
          logger.info(`Cleared ${cleared} existing relationships`);
        }

        const result = await detector.detectAll();

        spinner.succeed(
          `Detected ${result.detected} relationships (${result.skipped} skills skipped)`
        );

        if (result.errors.length > 0) {
          console.log(`\n${pc.yellow('Errors:')}`);
          result.errors.slice(0, 10).forEach(e => console.log(`  ${pc.dim('•')} ${e}`));
          if (result.errors.length > 10) {
            console.log(pc.dim(`  ... and ${result.errors.length - 10} more errors`));
          }
        }
      }
    } catch (err) {
      spinner.fail(`Relationship detection failed: ${err}`);
      process.exit(1);
    }
  });

// Tree command
program
  .command('tree')
  .description('Browse the taxonomy tree')
  .argument('[path]', 'Subtree path (e.g., "Development/Python")')
  .option('-i, --interactive', 'Interactive browsing mode')
  .action(async (path?: string, options?: { interactive?: boolean }) => {
    try {
      loadConfig();
      const database = await getDatabase();

      const indexer = new IndexerService(database, {
        anthropicApiKey: '',
        claudeModel: '',
        batchSize: 10,
        concurrency: 3,
        minConfidence: 0.7,
      });

      const taxonomy = indexer.getTaxonomyManager();
      const rootPath = path ? path.split('/') : undefined;
      const tree = await taxonomy.getTree(rootPath);

      if (tree.children.length === 0 && tree.node.name === 'Root') {
        console.log(pc.dim('No taxonomy categories yet. Run "skillindexer index" first.'));
        return;
      }

      if (options?.interactive) {
        // Interactive mode
        await runInteractiveTreeBrowser(database, taxonomy, tree);
      } else {
        // Static output
        const lines = taxonomy.formatTree(tree);
        console.log(lines.join('\n'));
      }
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// List command
program
  .command('list')
  .description('List all skills')
  .option('-s, --status <status>', 'Filter by status (raw, indexed, failed)')
  .option('-a, --author <author>', 'Filter by author')
  .option('-l, --limit <n>', 'Limit results', '20')
  .action(async (options: { status?: string; author?: string; limit?: string }) => {
    try {
      loadConfig();
      const database = await getDatabase();

      const filter = {
        status: options.status ? [options.status as 'raw' | 'indexed' | 'failed'] : undefined,
        author: options.author,
        limit: parseInt(options.limit || '20', 10),
      };

      const skills = await database.listSkills(filter);

      if (skills.length === 0) {
        console.log(pc.dim('No skills found.'));
        return;
      }

      console.log(`Found ${skills.length} skill(s):\n`);

      for (const skill of skills) {
        const status = skill.status === 'indexed'
          ? pc.green('●')
          : skill.status === 'failed'
          ? pc.red('●')
          : pc.yellow('●');

        console.log(`${status} ${pc.bold(skill.name)} (${skill.slug})`);
        console.log(`  ${pc.dim(skill.description.substring(0, 80))}...`);
        console.log(`  ${pc.dim(`Author: ${skill.author} | Source: ${skill.sourceRepo}`)}`);
        console.log();
      }
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// Show command
program
  .command('show')
  .description('Show skill details')
  .argument('<id>', 'Skill ID or slug')
  .action(async (id: string) => {
    try {
      loadConfig();
      const database = await getDatabase();

      let skill = await database.getSkill(id);
      if (!skill) {
        skill = await database.getSkillBySlug(id);
      }

      if (!skill) {
        console.error(pc.red(`Skill not found: ${id}`));
        process.exit(1);
      }

      console.log(pc.bold(`\n${skill.name}\n`));
      console.log(`${pc.dim('Slug:')} ${skill.slug}`);
      console.log(`${pc.dim('Author:')} ${skill.author}`);
      console.log(`${pc.dim('Version:')} ${skill.version}`);
      console.log(`${pc.dim('Status:')} ${skill.status}`);
      console.log(`${pc.dim('Source:')} ${skill.sourceUrl}`);

      // Cast to IndexedSkill to access optional indexed properties
      const indexedSkill = skill as IndexedSkill;
      if (indexedSkill.primaryPath) {
        console.log(`${pc.dim('Taxonomy:')} ${indexedSkill.primaryPath.join(' / ')}`);
      }

      if (indexedSkill.tags && indexedSkill.tags.length > 0) {
        console.log(`${pc.dim('Tags:')} ${indexedSkill.tags.join(', ')}`);
      }

      console.log(`\n${pc.dim('Description:')}`);
      console.log(skill.description);

      console.log(`\n${pc.dim('Content (preview):')}`);
      console.log(skill.content.substring(0, 500) + '...');
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// Search command
program
  .command('search')
  .description('Search skills')
  .argument('<query>', 'Search query')
  .option('-l, --limit <n>', 'Limit results', '10')
  .action(async (query: string, options: { limit?: string }) => {
    try {
      loadConfig();
      const database = await getDatabase();

      const limit = parseInt(options.limit || '10', 10);
      const results = await database.searchSkills(query, limit);

      if (results.length === 0) {
        console.log(pc.dim(`No skills found for "${query}"`));
        return;
      }

      console.log(`Found ${results.length} skill(s):\n`);

      for (const { skill } of results) {
        console.log(`${pc.bold(skill.name)} (${skill.slug})`);
        console.log(`  ${pc.dim(skill.description.substring(0, 80))}...`);
        console.log();
      }
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// Find command - advanced filtering
program
  .command('find')
  .description('Find skills with advanced filters')
  .option('-t, --tag <tags...>', 'Filter by tags (multiple allowed)')
  .option('-a, --author <author>', 'Filter by author')
  .option('-r, --repo <repo>', 'Filter by source repository')
  .option('-s, --status <status>', 'Filter by status (raw, indexed, failed)')
  .option('-c, --category <path>', 'Filter by taxonomy path (e.g., "Development/Python")')
  .option('-l, --limit <n>', 'Limit results', '20')
  .option('--json', 'Output as JSON')
  .action(async (options: {
    tag?: string[];
    author?: string;
    repo?: string;
    status?: string;
    category?: string;
    limit?: string;
    json?: boolean;
  }) => {
    try {
      loadConfig();
      const database = await getDatabase();

      // Build filter
      const filter = {
        status: options.status ? [options.status as 'raw' | 'indexed' | 'failed'] : undefined,
        author: options.author,
        sourceRepo: options.repo,
        tags: options.tag,
        limit: parseInt(options.limit || '20', 10),
      };

      let skills = await database.listSkills(filter);

      // Filter by category if specified
      if (options.category) {
        const categoryPath = options.category.split('/');
        skills = skills.filter(skill => {
          const indexed = skill as IndexedSkill;
          if (!indexed.primaryPath) return false;
          // Check if skill's primary path starts with the filter path
          return categoryPath.every((cat, i) =>
            indexed.primaryPath[i]?.toLowerCase() === cat.toLowerCase()
          );
        });
      }

      if (skills.length === 0) {
        if (options.json) {
          console.log(JSON.stringify([]));
        } else {
          console.log(pc.dim('No skills found matching filters.'));
        }
        return;
      }

      if (options.json) {
        console.log(JSON.stringify(skills, null, 2));
        return;
      }

      console.log(`Found ${skills.length} skill(s):\n`);

      for (const skill of skills) {
        const indexed = skill as IndexedSkill;
        const status = skill.status === 'indexed'
          ? pc.green('●')
          : skill.status === 'failed'
          ? pc.red('●')
          : pc.yellow('●');

        console.log(`${status} ${pc.bold(skill.name)} (${skill.slug})`);
        console.log(`  ${pc.dim(skill.description.substring(0, 70))}...`);
        console.log(`  ${pc.dim(`Author: ${skill.author} | Repo: ${skill.sourceRepo}`)}`);

        if (indexed.primaryPath) {
          console.log(`  ${pc.cyan('Category:')} ${indexed.primaryPath.join(' > ')}`);
        }

        if (indexed.tags && indexed.tags.length > 0) {
          console.log(`  ${pc.cyan('Tags:')} ${indexed.tags.slice(0, 5).join(', ')}`);
        }

        console.log();
      }
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// Stats command
program
  .command('stats')
  .description('Show database statistics')
  .action(async () => {
    try {
      loadConfig();
      const database = await getDatabase();

      const stats = await database.getStats();

      console.log(pc.bold('\nSkills Indexer Statistics\n'));
      console.log(`${pc.dim('Total Skills:')}     ${stats.totalSkills}`);
      console.log(`  ${pc.green('Indexed:')}        ${stats.indexedSkills}`);
      console.log(`  ${pc.yellow('Raw:')}            ${stats.rawSkills}`);
      console.log(`  ${pc.red('Failed:')}          ${stats.failedSkills}`);
      console.log(`${pc.dim('Taxonomy Nodes:')}   ${stats.taxonomyNodes}`);
      console.log(`${pc.dim('Placements:')}       ${stats.placements}`);
      console.log(`${pc.dim('Relationships:')}    ${stats.relationships}`);
      console.log(`${pc.dim('Sources:')}          ${stats.sources}`);
    } catch (err) {
      console.error(pc.red(`Error: ${err}`));
      process.exit(1);
    }
  });

// Export command
program
  .command('export')
  .description('Export database to JSON')
  .option('-o, --output <file>', 'Output file path', 'skills-export.json')
  .action(async (options: { output: string }) => {
    const spinner = ora('Exporting...').start();

    try {
      loadConfig();
      const database = await getDatabase();

      const skills = await database.listSkills();
      const tree = await database.getTaxonomyTree();
      const stats = await database.getStats();

      const exportData = {
        exportedAt: new Date().toISOString(),
        stats,
        taxonomy: tree,
        skills,
      };

      const { writeFile } = await import('fs/promises');
      await writeFile(options.output, JSON.stringify(exportData, null, 2));

      spinner.succeed(`Exported to ${options.output}`);
    } catch (err) {
      spinner.fail(`Export failed: ${err}`);
      process.exit(1);
    }
  });

// Export to skill-tree format
program
  .command('export-skilltree')
  .description('Export skills to skill-tree compatible format')
  .option('-o, --output <path>', 'Output path (file or directory)', 'skills-export.json')
  .option('-f, --format <format>', 'Output format (json, yaml, directory)', 'json')
  .option('--indexed-only', 'Only export indexed skills')
  .option('--min-confidence <n>', 'Minimum confidence threshold', '0.7')
  .option('--no-metadata', 'Exclude export metadata')
  .action(async (options: {
    output: string;
    format: string;
    indexedOnly?: boolean;
    minConfidence?: string;
    metadata?: boolean;
  }) => {
    const spinner = ora('Exporting to skill-tree format...').start();

    try {
      loadConfig();
      const database = await getDatabase();

      const skills = await database.listSkills({
        status: options.indexedOnly ? ['indexed'] : undefined,
      });

      if (skills.length === 0) {
        spinner.fail('No skills found to export');
        process.exit(1);
      }

      spinner.text = `Converting ${skills.length} skills...`;

      const result = await exportSkills(skills, {
        outputPath: options.output,
        format: options.format as 'json' | 'yaml' | 'directory',
        indexedOnly: options.indexedOnly,
        minConfidence: options.minConfidence ? parseFloat(options.minConfidence) : undefined,
        includeMetadata: options.metadata !== false,
        prettyPrint: true,
      });

      if (result.success) {
        spinner.succeed(
          `Exported ${result.skillCount} skills to ${result.outputPath}\n` +
          `  ${pc.dim('With structured content:')} ${result.stats.withStructuredContent}\n` +
          `  ${pc.dim('With warnings:')} ${result.stats.withWarnings}`
        );

        if (result.warnings.length > 0 && result.warnings.length <= 5) {
          console.log(`\n${pc.yellow('Warnings:')}`);
          result.warnings.forEach(w => console.log(`  ${pc.dim('•')} ${w}`));
        } else if (result.warnings.length > 5) {
          console.log(`\n${pc.yellow(`${result.warnings.length} warnings (showing first 5):`)}`);
          result.warnings.slice(0, 5).forEach(w => console.log(`  ${pc.dim('•')} ${w}`));
        }
      } else {
        spinner.fail(`Export failed:`);
        result.errors.forEach(e => console.error(`  ${pc.red('•')} ${e}`));
        process.exit(1);
      }
    } catch (err) {
      spinner.fail(`Export failed: ${err}`);
      process.exit(1);
    }
  });

// Parse and run
program.parse();
