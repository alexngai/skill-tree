/**
 * Format detection for skill imports
 */

import type { IndexerSkill, IndexerExport } from './converter.js';

/**
 * Detected format types
 */
export type ImportFormat = 'skill-tree' | 'indexer' | 'indexer-export' | 'unknown';

/**
 * Detection result
 */
export interface FormatDetectionResult {
  format: ImportFormat;
  confidence: number;
  details?: string;
}

/**
 * Check if object looks like a skill-tree Skill
 */
function isSkillTreeSkill(obj: unknown): boolean {
  if (typeof obj !== 'object' || obj === null) return false;
  const skill = obj as Record<string, unknown>;

  // Required skill-tree fields
  return (
    typeof skill.id === 'string' &&
    typeof skill.name === 'string' &&
    typeof skill.version === 'string' &&
    typeof skill.problem === 'string' &&
    typeof skill.solution === 'string' &&
    Array.isArray(skill.triggerConditions) &&
    typeof skill.metrics === 'object'
  );
}

/**
 * Check if object looks like an indexer skill
 */
function isIndexerSkill(obj: unknown): boolean {
  if (typeof obj !== 'object' || obj === null) return false;
  const skill = obj as Record<string, unknown>;

  // Indexer-specific fields
  return (
    typeof skill.slug === 'string' &&
    typeof skill.sourceRepo === 'string' &&
    typeof skill.sourcePath === 'string' &&
    typeof skill.sourceUrl === 'string' &&
    typeof skill.content === 'string' &&
    typeof skill.scrapedAt === 'string' &&
    (skill.status === 'raw' || skill.status === 'indexed' || skill.status === 'failed')
  );
}

/**
 * Check if object is an indexer export wrapper
 */
function isIndexerExport(obj: unknown): boolean {
  if (typeof obj !== 'object' || obj === null) return false;
  const exp = obj as Record<string, unknown>;

  return (
    typeof exp.exportedAt === 'string' &&
    Array.isArray(exp.skills)
  );
}

/**
 * Detect the format of parsed JSON content
 */
export function detectFormat(data: unknown): FormatDetectionResult {
  // Handle arrays
  if (Array.isArray(data)) {
    if (data.length === 0) {
      return { format: 'unknown', confidence: 0, details: 'Empty array' };
    }

    const first = data[0];

    // Check indexer format first (more specific)
    if (isIndexerSkill(first)) {
      return { format: 'indexer', confidence: 0.95, details: 'Array of indexer skills' };
    }

    // Check skill-tree format
    if (isSkillTreeSkill(first)) {
      return { format: 'skill-tree', confidence: 0.95, details: 'Array of skill-tree skills' };
    }

    return { format: 'unknown', confidence: 0.3, details: 'Array of unknown objects' };
  }

  // Handle objects
  if (typeof data === 'object' && data !== null) {
    // Check indexer export wrapper
    if (isIndexerExport(data)) {
      return { format: 'indexer-export', confidence: 0.98, details: 'Indexer export with metadata' };
    }

    // Single skill
    if (isIndexerSkill(data)) {
      return { format: 'indexer', confidence: 0.9, details: 'Single indexer skill' };
    }

    if (isSkillTreeSkill(data)) {
      return { format: 'skill-tree', confidence: 0.9, details: 'Single skill-tree skill' };
    }
  }

  return { format: 'unknown', confidence: 0, details: 'Unrecognized format' };
}

/**
 * Detect format from raw JSON string
 */
export function detectFormatFromString(content: string): FormatDetectionResult {
  try {
    const data = JSON.parse(content);
    return detectFormat(data);
  } catch {
    return { format: 'unknown', confidence: 0, details: 'Invalid JSON' };
  }
}

/**
 * Check if content is likely an indexer export (for CLI auto-detection)
 */
export function isLikelyIndexerFormat(content: string): boolean {
  const result = detectFormatFromString(content);
  return result.format === 'indexer' || result.format === 'indexer-export';
}
