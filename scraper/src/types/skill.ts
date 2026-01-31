/**
 * Skill types - representing parsed SKILL.md files
 */

/**
 * Raw skill as scraped from GitHub (before AI classification)
 */
export interface RawSkill {
  /** Generated UUID */
  id: string;
  /** URL-friendly identifier (from _meta.json or derived) */
  slug: string;
  /** Skill name from frontmatter */
  name: string;
  /** Display name from _meta.json */
  displayName?: string;

  // Source information
  /** Source repository (e.g., "openclaw/skills") */
  sourceRepo: string;
  /** Path within repository */
  sourcePath: string;
  /** Full GitHub URL */
  sourceUrl: string;
  /** Author (directory name or frontmatter) */
  author: string;

  // Content
  /** Description from frontmatter */
  description: string;
  /** Full markdown content (after frontmatter) */
  content: string;

  // Metadata
  /** Semantic version */
  version: string;
  /** Homepage URL from frontmatter */
  homepage?: string;
  /** Platform-specific metadata (e.g., clawdbot config) */
  metadata?: Record<string, unknown>;

  // State
  /** Processing status */
  status: SkillStatus;
  /** When skill was indexed */
  indexedAt?: Date;
  /** Error message if indexing failed */
  indexingError?: string;

  // Timestamps
  /** When skill was scraped */
  scrapedAt: Date;
  /** When record was last updated */
  updatedAt: Date;
  /** When skill was published (from _meta.json) */
  publishedAt?: Date;
}

export type SkillStatus = 'raw' | 'indexed' | 'failed';

/**
 * Skill with full indexing information
 */
export interface IndexedSkill extends RawSkill {
  status: 'indexed';
  indexedAt: Date;

  /** Primary taxonomy placement */
  primaryPath: string[];
  /** Secondary taxonomy placements */
  secondaryPaths: string[][];
  /** Classification confidence (0-1) */
  confidence: number;
  /** AI reasoning for classification */
  classificationReasoning: string;

  /** Detected tags */
  tags: string[];
}

/**
 * Skill frontmatter from SKILL.md
 */
export interface SkillFrontmatter {
  name: string;
  description: string;
  homepage?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Metadata from _meta.json
 */
export interface SkillMeta {
  owner: string;
  slug: string;
  displayName?: string;
  latest?: {
    version: string;
    publishedAt: number;
    commit?: string;
  };
  history?: Array<{
    version: string;
    publishedAt: number;
    commit?: string;
  }>;
}

/**
 * Filter options for listing skills
 */
export interface SkillFilter {
  status?: SkillStatus[];
  author?: string;
  sourceRepo?: string;
  tags?: string[];
  createdAfter?: Date;
  createdBefore?: Date;
  limit?: number;
  offset?: number;
}

/**
 * Search result with relevance score
 */
export interface SkillSearchResult {
  skill: RawSkill;
  score: number;
  highlights?: string[];
}
