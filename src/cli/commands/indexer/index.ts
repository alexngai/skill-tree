/**
 * Indexer command group - skill discovery and classification
 */

import { Command } from 'commander';
import { scrapeCommand } from './scrape.js';
import { classifyCommand } from './classify.js';
import { taxonomyCommand } from './taxonomy.js';
import { relationshipsCommand } from './relationships.js';
import { indexerStatsCommand } from './stats.js';
import { syncCommand } from './sync.js';

export const indexerCommand = new Command('index')
  .description('Skill indexer - discover and classify skills from GitHub')
  .addCommand(scrapeCommand)
  .addCommand(classifyCommand)
  .addCommand(taxonomyCommand)
  .addCommand(relationshipsCommand)
  .addCommand(indexerStatsCommand)
  .addCommand(syncCommand);
