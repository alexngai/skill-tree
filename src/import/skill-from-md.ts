/**
 * Generic SKILL.md → Skill converter.
 *
 * Source-agnostic: turns any OpenSkills SKILL.md document (plus optional fallback
 * metadata and provenance) into a skill-tree `Skill`. The SkillNet importer and the
 * local-directory importer both delegate here so id/tag/status resolution stays
 * consistent regardless of where the SKILL.md came from.
 */

import type { Skill, SkillStatus, SkillSource, ExternalSource } from '../types.js';
import { parseSkillMd, type ParsedSkillMd } from './skillmd.js';

const VALID_STATUSES: SkillStatus[] = ['draft', 'active', 'deprecated', 'experimental'];

/**
 * Convert a free-form string into a kebab-case skill id.
 */
export function slugify(input: string): string {
  return (
    input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'skill'
  );
}

/**
 * Options controlling how a SKILL.md is converted into a Skill.
 * Frontmatter values always take precedence; the `default*` fields are fallbacks.
 */
export interface SkillFromMdOptions {
  /** Explicit skill id (slugified). Falls back to frontmatter name, then defaultName. */
  id?: string;
  /** Fallback name when frontmatter has none. */
  defaultName?: string;
  /** Fallback description when frontmatter has none. */
  defaultDescription?: string;
  /** Fallback author when frontmatter has none. */
  defaultAuthor?: string;
  /** Fallback version when frontmatter has none (default '1.0.0'). */
  defaultVersion?: string;
  /** Status to use when frontmatter has no valid status (default 'active'). */
  defaultStatus?: SkillStatus;
  /** Extra tags to merge with frontmatter tags. */
  extraTags?: string[];
  /** Taxonomy path to attach. */
  taxonomyPath?: string[];
  /** Source provenance. */
  source?: SkillSource;
  /** External source provenance. */
  externalSource?: ExternalSource;
  /** Timestamp for createdAt/updatedAt (default now). */
  now?: Date;
}

/**
 * Result of converting a SKILL.md document.
 */
export interface SkillFromMdResult {
  skill: Skill;
  warnings: string[];
  parsed: ParsedSkillMd;
}

/**
 * Convert a raw SKILL.md document into a skill-tree Skill.
 */
export function skillFromSkillMd(
  content: string,
  options: SkillFromMdOptions = {},
): SkillFromMdResult {
  const warnings: string[] = [];
  const parsed = parseSkillMd(content);

  if (!parsed.hasFrontmatter) {
    warnings.push('SKILL.md has no YAML frontmatter; using fallback metadata');
  }
  if (!parsed.body) {
    warnings.push('SKILL.md body is empty; instructions will be empty');
  }

  const id = slugify(options.id || parsed.name || options.defaultName || 'skill');

  const tags = new Set<string>(parsed.tags);
  for (const tag of options.extraTags ?? []) {
    if (tag) tags.add(tag);
  }

  const status: SkillStatus =
    parsed.status && VALID_STATUSES.includes(parsed.status as SkillStatus)
      ? (parsed.status as SkillStatus)
      : options.defaultStatus ?? 'active';

  const now = options.now ?? new Date();

  const skill: Skill = {
    id,
    name: parsed.name || options.defaultName || id,
    version: parsed.version || options.defaultVersion || '1.0.0',
    description: parsed.description || options.defaultDescription || '',
    instructions: parsed.body,
    author: parsed.author || options.defaultAuthor || 'unknown',
    tags: Array.from(tags),
    createdAt: now,
    updatedAt: now,
    status,
    source: options.source,
    taxonomy:
      options.taxonomyPath && options.taxonomyPath.length > 0
        ? { primaryPath: options.taxonomyPath }
        : undefined,
    externalSource: options.externalSource,
  };

  return { skill, warnings, parsed };
}
