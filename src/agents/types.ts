/**
 * AGENTS.md Integration Types
 */

import type { Skill } from '../types.js';

/**
 * Format for skill descriptions in AGENTS.md
 */
export type SkillFormat = 'xml' | 'markdown' | 'json';

/**
 * Configuration for AGENTS.md generation
 */
export interface AgentsGeneratorConfig {
  /** Output format for skills (default: 'xml') */
  format?: SkillFormat;
  /** Include skill IDs as data attributes (default: true) */
  includeIds?: boolean;
  /** Include version information (default: true) */
  includeVersions?: boolean;
  /** Include trigger conditions (default: true) */
  includeTriggers?: boolean;
  /** Include examples (default: true) */
  includeExamples?: boolean;
  /** Maximum examples per skill (default: 3) */
  maxExamples?: number;
  /** Group skills by tags (default: false) */
  groupByTags?: boolean;
  /** Custom header content */
  header?: string;
  /** Custom footer content */
  footer?: string;
  /** Filter skills to include */
  filter?: SkillSelector;
}

/**
 * Skill selector for filtering which skills to include
 */
export interface SkillSelector {
  /** Include only these skill IDs */
  ids?: string[];
  /** Include skills with any of these tags */
  tags?: string[];
  /** Include skills matching this status */
  status?: ('active' | 'experimental')[];
  /** Minimum success rate to include */
  minSuccessRate?: number;
  /** Maximum number of skills to include */
  limit?: number;
}

/**
 * Parsed skill from AGENTS.md
 */
export interface ParsedAgentSkill {
  /** Skill ID (if present) */
  id?: string;
  /** Skill name */
  name: string;
  /** Skill description */
  description: string;
  /** Problem this skill solves */
  problem?: string;
  /** Solution steps */
  solution?: string;
  /** Verification steps */
  verification?: string;
  /** Additional notes */
  notes?: string;
  /** Trigger conditions */
  triggers?: string[];
  /** Tags extracted from content */
  tags?: string[];
  /** Version (if present) */
  version?: string;
  /** Examples */
  examples?: Array<{
    scenario: string;
    before?: string;
    after?: string;
  }>;
  /** Raw content block */
  rawContent: string;
}

/**
 * Result of parsing AGENTS.md
 */
export interface ParsedAgentsFile {
  /** Header content before skills */
  header?: string;
  /** Parsed skills */
  skills: ParsedAgentSkill[];
  /** Footer content after skills */
  footer?: string;
  /** Warnings during parsing */
  warnings: string[];
}

/**
 * Sync result
 */
export interface SyncResult {
  /** Skills added to bank */
  added: string[];
  /** Skills updated in bank */
  updated: string[];
  /** Skills removed (in bank but not in AGENTS.md) */
  removed: string[];
  /** Skills unchanged */
  unchanged: string[];
  /** Warnings/issues */
  warnings: string[];
}

/**
 * Default configuration
 */
export const DEFAULT_AGENTS_CONFIG: Required<Omit<AgentsGeneratorConfig, 'header' | 'footer' | 'filter'>> = {
  format: 'xml',
  includeIds: true,
  includeVersions: true,
  includeTriggers: true,
  includeExamples: true,
  maxExamples: 3,
  groupByTags: false,
};
