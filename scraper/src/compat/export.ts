/**
 * Export skills to various formats for skill-tree consumption
 */

import { writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { convertToSkillTree, convertManyToSkillTree, type SkillTreeSkill, type ConversionOptions } from './converter.js';
import type { RawSkill, IndexedSkill } from '../types/skill.js';
import { logger } from '../utils/logger.js';

/**
 * Export options
 */
export interface ExportOptions extends ConversionOptions {
  /** Output format */
  format?: 'json' | 'yaml' | 'directory';
  /** Output path (file or directory) */
  outputPath: string;
  /** Whether to include conversion metadata */
  includeMetadata?: boolean;
  /** Pretty print JSON */
  prettyPrint?: boolean;
  /** Filter to only indexed skills */
  indexedOnly?: boolean;
  /** Minimum confidence threshold for indexed skills */
  minConfidence?: number;
}

/**
 * Export result
 */
export interface ExportResult {
  success: boolean;
  outputPath: string;
  skillCount: number;
  errors: string[];
  warnings: string[];
  stats: {
    withStructuredContent: number;
    withWarnings: number;
  };
}

/**
 * Export skills to JSON file
 */
export async function exportSkillsToJson(
  skills: (RawSkill | IndexedSkill)[],
  options: ExportOptions
): Promise<ExportResult> {
  const {
    outputPath,
    includeMetadata = true,
    prettyPrint = true,
    indexedOnly = false,
    minConfidence,
    ...conversionOptions
  } = options;

  const errors: string[] = [];
  const warnings: string[] = [];

  // Filter skills if needed
  let filteredSkills = skills;
  if (indexedOnly) {
    filteredSkills = skills.filter(s => s.status === 'indexed');
    logger.info(`Filtered to ${filteredSkills.length} indexed skills`);
  }
  if (minConfidence !== undefined) {
    filteredSkills = filteredSkills.filter(s => {
      if ('confidence' in s) {
        return s.confidence >= minConfidence;
      }
      return false;
    });
    logger.info(`Filtered to ${filteredSkills.length} skills with confidence >= ${minConfidence}`);
  }

  // Convert skills
  const { skills: converted, results, stats } = convertManyToSkillTree(
    filteredSkills,
    conversionOptions
  );

  // Collect warnings from conversions
  for (let i = 0; i < results.length; i++) {
    const result = results[i]!;
    if (result.warnings.length > 0) {
      warnings.push(`${converted[i]!.id}: ${result.warnings.join(', ')}`);
    }
  }

  // Build output object
  const output = includeMetadata
    ? {
        exportedAt: new Date().toISOString(),
        version: '1.0.0',
        format: 'skill-tree',
        count: converted.length,
        stats,
        skills: converted,
      }
    : converted;

  // Ensure directory exists
  await mkdir(dirname(outputPath), { recursive: true });

  // Write file
  try {
    const content = prettyPrint
      ? JSON.stringify(output, null, 2)
      : JSON.stringify(output);
    await writeFile(outputPath, content, 'utf-8');
    logger.info(`Exported ${converted.length} skills to ${outputPath}`);
  } catch (error) {
    errors.push(`Failed to write file: ${error}`);
    return {
      success: false,
      outputPath,
      skillCount: 0,
      errors,
      warnings,
      stats,
    };
  }

  return {
    success: true,
    outputPath,
    skillCount: converted.length,
    errors,
    warnings,
    stats,
  };
}

/**
 * Export skills to YAML file
 * Requires yaml package (optional dependency)
 */
export async function exportSkillsToYaml(
  skills: (RawSkill | IndexedSkill)[],
  options: ExportOptions
): Promise<ExportResult> {
  const {
    outputPath,
    includeMetadata = true,
    indexedOnly = false,
    minConfidence,
    ...conversionOptions
  } = options;

  const errors: string[] = [];
  const warnings: string[] = [];

  // Try to import yaml
  let yaml: typeof import('yaml');
  try {
    yaml = await import('yaml');
  } catch {
    errors.push('yaml package not installed. Run: npm install yaml');
    return {
      success: false,
      outputPath,
      skillCount: 0,
      errors,
      warnings,
      stats: { withStructuredContent: 0, withWarnings: 0 },
    };
  }

  // Filter skills if needed
  let filteredSkills = skills;
  if (indexedOnly) {
    filteredSkills = skills.filter(s => s.status === 'indexed');
  }
  if (minConfidence !== undefined) {
    filteredSkills = filteredSkills.filter(s => {
      if ('confidence' in s) {
        return s.confidence >= minConfidence;
      }
      return false;
    });
  }

  // Convert skills
  const { skills: converted, results, stats } = convertManyToSkillTree(
    filteredSkills,
    conversionOptions
  );

  // Collect warnings
  for (let i = 0; i < results.length; i++) {
    const result = results[i]!;
    if (result.warnings.length > 0) {
      warnings.push(`${converted[i]!.id}: ${result.warnings.join(', ')}`);
    }
  }

  // Build output object
  const output = includeMetadata
    ? {
        exportedAt: new Date().toISOString(),
        version: '1.0.0',
        format: 'skill-tree',
        count: converted.length,
        stats,
        skills: converted,
      }
    : { skills: converted };

  // Ensure directory exists
  await mkdir(dirname(outputPath), { recursive: true });

  // Write file
  try {
    const content = yaml.stringify(output, {
      lineWidth: 120,
      defaultStringType: 'QUOTE_DOUBLE',
    });
    await writeFile(outputPath, content, 'utf-8');
    logger.info(`Exported ${converted.length} skills to ${outputPath}`);
  } catch (error) {
    errors.push(`Failed to write file: ${error}`);
    return {
      success: false,
      outputPath,
      skillCount: 0,
      errors,
      warnings,
      stats,
    };
  }

  return {
    success: true,
    outputPath,
    skillCount: converted.length,
    errors,
    warnings,
    stats,
  };
}

/**
 * Export skills to a directory (one file per skill)
 */
export async function exportSkillsToDirectory(
  skills: (RawSkill | IndexedSkill)[],
  options: ExportOptions
): Promise<ExportResult> {
  const {
    outputPath,
    format = 'json',
    prettyPrint = true,
    indexedOnly = false,
    minConfidence,
    ...conversionOptions
  } = options;

  const errors: string[] = [];
  const warnings: string[] = [];

  // Filter skills if needed
  let filteredSkills = skills;
  if (indexedOnly) {
    filteredSkills = skills.filter(s => s.status === 'indexed');
  }
  if (minConfidence !== undefined) {
    filteredSkills = filteredSkills.filter(s => {
      if ('confidence' in s) {
        return s.confidence >= minConfidence;
      }
      return false;
    });
  }

  // Ensure output directory exists
  await mkdir(outputPath, { recursive: true });

  let successCount = 0;
  let withStructuredContent = 0;
  let withWarningsCount = 0;

  for (const skill of filteredSkills) {
    const result = convertToSkillTree(skill, conversionOptions);

    if (result.hasStructuredContent) {
      withStructuredContent++;
    }
    if (result.warnings.length > 0) {
      withWarningsCount++;
      warnings.push(`${result.skill.id}: ${result.warnings.join(', ')}`);
    }

    // Determine file extension
    const ext = format === 'yaml' ? 'yaml' : 'json';
    const filePath = join(outputPath, `${result.skill.id}.${ext}`);

    try {
      let content: string;
      if (format === 'yaml') {
        const yaml = await import('yaml');
        content = yaml.stringify(result.skill, {
          lineWidth: 120,
          defaultStringType: 'QUOTE_DOUBLE',
        });
      } else {
        content = prettyPrint
          ? JSON.stringify(result.skill, null, 2)
          : JSON.stringify(result.skill);
      }

      await writeFile(filePath, content, 'utf-8');
      successCount++;
    } catch (error) {
      errors.push(`Failed to write ${filePath}: ${error}`);
    }
  }

  logger.info(`Exported ${successCount} skills to ${outputPath}/`);

  // Write index file
  const indexPath = join(outputPath, `index.${format === 'yaml' ? 'yaml' : 'json'}`);
  const indexContent = {
    exportedAt: new Date().toISOString(),
    version: '1.0.0',
    format: 'skill-tree',
    count: successCount,
    skills: filteredSkills.map(s => ({
      id: s.slug,
      name: s.displayName || s.name,
      file: `${s.slug}.${format === 'yaml' ? 'yaml' : 'json'}`,
    })),
  };

  try {
    if (format === 'yaml') {
      const yaml = await import('yaml');
      await writeFile(indexPath, yaml.stringify(indexContent), 'utf-8');
    } else {
      await writeFile(
        indexPath,
        prettyPrint ? JSON.stringify(indexContent, null, 2) : JSON.stringify(indexContent),
        'utf-8'
      );
    }
  } catch (error) {
    warnings.push(`Failed to write index file: ${error}`);
  }

  return {
    success: errors.length === 0,
    outputPath,
    skillCount: successCount,
    errors,
    warnings,
    stats: {
      withStructuredContent,
      withWarnings: withWarningsCount,
    },
  };
}

/**
 * High-level export function that chooses the right exporter
 */
export async function exportSkills(
  skills: (RawSkill | IndexedSkill)[],
  options: ExportOptions
): Promise<ExportResult> {
  const format = options.format || 'json';

  switch (format) {
    case 'json':
      return exportSkillsToJson(skills, options);
    case 'yaml':
      return exportSkillsToYaml(skills, options);
    case 'directory':
      return exportSkillsToDirectory(skills, options);
    default:
      return {
        success: false,
        outputPath: options.outputPath,
        skillCount: 0,
        errors: [`Unknown format: ${format}`],
        warnings: [],
        stats: { withStructuredContent: 0, withWarnings: 0 },
      };
  }
}
