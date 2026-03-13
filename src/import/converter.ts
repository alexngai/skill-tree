/**
 * Converts skill indexer format to skill-tree format
 * Adapted from scraper/src/compat/converter.ts for direct use in skill-tree
 */

import type { Skill } from '../types.js';

/**
 * Indexer skill format (from scraper export)
 */
export interface IndexerSkill {
  id: string;
  slug: string;
  name: string;
  displayName?: string;
  sourceRepo: string;
  sourcePath: string;
  sourceUrl: string;
  author: string;
  description: string;
  content: string;
  version: string;
  homepage?: string;
  metadata?: Record<string, unknown>;
  status: 'raw' | 'indexed' | 'failed';
  indexedAt?: string;
  indexingError?: string;
  scrapedAt: string;
  updatedAt: string;
  publishedAt?: string;
  // Indexed skill fields
  primaryPath?: string[];
  secondaryPaths?: string[][];
  confidence?: number;
  classificationReasoning?: string;
  tags?: string[];
}

/**
 * Indexer export format (full export with metadata)
 */
export interface IndexerExport {
  exportedAt: string;
  stats?: {
    totalSkills: number;
    indexedSkills: number;
    rawSkills: number;
    failedSkills: number;
  };
  taxonomy?: unknown;
  skills: IndexerSkill[];
}


/**
 * Conversion result with warnings
 */
export interface ConversionResult {
  skill: Skill;
  warnings: string[];
  hasStructuredContent: boolean;
}

/**
 * Convert a single indexer skill to skill-tree format
 */
export function convertIndexerSkill(indexerSkill: IndexerSkill): ConversionResult {
  const warnings: string[] = [];

  // The markdown body becomes the instructions directly
  const instructions = indexerSkill.content || '';
  const hasStructuredContent = instructions.trim().length > 0;

  if (!hasStructuredContent) {
    warnings.push('No content found, instructions will be empty');
  }

  // Build tags array
  const tags: string[] = [...(indexerSkill.tags || [])];
  if (indexerSkill.sourceRepo) {
    const repoName = indexerSkill.sourceRepo.split('/').pop();
    if (repoName && !tags.includes(repoName)) {
      tags.push(repoName);
    }
  }

  // Map status
  const status = indexerSkill.status === 'indexed' ? 'active' :
                 indexerSkill.status === 'raw' ? 'draft' : 'draft';

  const skill: Skill = {
    id: indexerSkill.slug,
    name: indexerSkill.displayName || indexerSkill.name,
    version: indexerSkill.version,
    description: indexerSkill.description,
    instructions,
    author: indexerSkill.author,
    tags,
    createdAt: new Date(indexerSkill.scrapedAt),
    updatedAt: new Date(indexerSkill.updatedAt),
    status,
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
    source: {
      type: 'imported',
      location: indexerSkill.sourceUrl,
      importedAt: new Date(),
    },
    // Extended fields for indexed skills
    taxonomy: indexerSkill.primaryPath ? {
      primaryPath: indexerSkill.primaryPath,
      secondaryPaths: indexerSkill.secondaryPaths,
      confidence: indexerSkill.confidence,
    } : undefined,
    externalSource: {
      url: indexerSkill.sourceUrl,
      repo: indexerSkill.sourceRepo,
      scrapedAt: new Date(indexerSkill.scrapedAt),
    },
  };

  return { skill, warnings, hasStructuredContent };
}

/**
 * Convert multiple indexer skills to skill-tree format
 */
export function convertIndexerSkills(skills: IndexerSkill[]): {
  skills: Skill[];
  results: ConversionResult[];
  stats: {
    total: number;
    withStructuredContent: number;
    withWarnings: number;
  };
} {
  const results: ConversionResult[] = [];
  const converted: Skill[] = [];

  for (const skill of skills) {
    const result = convertIndexerSkill(skill);
    results.push(result);
    converted.push(result.skill);
  }

  return {
    skills: converted,
    results,
    stats: {
      total: results.length,
      withStructuredContent: results.filter(r => r.hasStructuredContent).length,
      withWarnings: results.filter(r => r.warnings.length > 0).length,
    },
  };
}

/**
 * Parse and convert an indexer export file
 */
export function parseIndexerExport(content: string): {
  skills: Skill[];
  stats: {
    total: number;
    withStructuredContent: number;
    withWarnings: number;
  };
  exportMetadata?: {
    exportedAt: string;
    originalStats?: IndexerExport['stats'];
  };
} {
  const data = JSON.parse(content);

  // Detect format: full export vs skill array
  let indexerSkills: IndexerSkill[];
  let exportMetadata: { exportedAt: string; originalStats?: IndexerExport['stats'] } | undefined;

  if (Array.isArray(data)) {
    // Direct array of skills
    indexerSkills = data;
  } else if (data.skills && Array.isArray(data.skills)) {
    // Full export format
    indexerSkills = data.skills;
    exportMetadata = {
      exportedAt: data.exportedAt,
      originalStats: data.stats,
    };
  } else {
    throw new Error('Invalid indexer export format: expected array or object with skills array');
  }

  const { skills, stats } = convertIndexerSkills(indexerSkills);
  return { skills, stats, exportMetadata };
}
