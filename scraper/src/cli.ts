#!/usr/bin/env node
/**
 * Skills Indexer CLI
 */

import { Command } from 'commander';
import ora from 'ora';
import pc from 'picocolors';
import { mkdir } from 'fs/promises';
import { dirname } from 'path';

import { loadConfig, getConfig } from './config.js';
import { createDatabase } from './database/index.js';
import { ScraperService } from './scraper/index.js';
import { IndexerService } from './indexer/index.js';
import { logger, setLogLevel } from './utils/index.js';
import { exportSkills } from './compat/index.js';
import type { SkillSource, DatabaseAdapter, RawSkill, IndexedSkill } from './types/index.js';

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

// Tree command
program
  .command('tree')
  .description('Browse the taxonomy tree')
  .argument('[path]', 'Subtree path (e.g., "Development/Python")')
  .action(async (path?: string) => {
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

      const lines = taxonomy.formatTree(tree);
      console.log(lines.join('\n'));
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
