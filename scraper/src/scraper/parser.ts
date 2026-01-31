/**
 * SKILL.md parser
 */

import matter from 'gray-matter';
import { v4 as uuid } from 'uuid';
import type { RawSkill, SkillFrontmatter, SkillMeta } from '../types/index.js';

/**
 * Parse SKILL.md content into a RawSkill
 */
export function parseSkillMd(
  content: string,
  options: {
    sourceRepo: string;
    sourcePath: string;
    sourceUrl: string;
    author: string;
    meta?: SkillMeta;
  }
): RawSkill {
  const { data, content: markdown } = matter(content);

  // Validate frontmatter
  const frontmatter = parseFrontmatter(data);

  // Generate slug from name or path
  const slug = generateSlug(frontmatter.name, options.author, options.meta?.slug);

  const now = new Date();

  return {
    id: uuid(),
    slug,
    name: frontmatter.name,
    displayName: options.meta?.displayName,
    sourceRepo: options.sourceRepo,
    sourcePath: options.sourcePath,
    sourceUrl: options.sourceUrl,
    author: options.author,
    description: frontmatter.description,
    content: markdown.trim(),
    version: options.meta?.latest?.version || '1.0.0',
    homepage: frontmatter.homepage,
    metadata: frontmatter.metadata,
    status: 'raw',
    scrapedAt: now,
    updatedAt: now,
    publishedAt: options.meta?.latest?.publishedAt
      ? new Date(options.meta.latest.publishedAt)
      : undefined,
  };
}

/**
 * Parse and validate frontmatter
 */
function parseFrontmatter(data: Record<string, unknown>): SkillFrontmatter {
  const name = String(data['name'] || data['title'] || '').trim();
  const description = String(data['description'] || '').trim();

  if (!name) {
    throw new Error('Skill must have a name in frontmatter');
  }

  if (!description) {
    throw new Error('Skill must have a description in frontmatter');
  }

  return {
    name,
    description,
    homepage: data['homepage'] ? String(data['homepage']) : undefined,
    metadata: typeof data['metadata'] === 'object' ? (data['metadata'] as Record<string, unknown>) : undefined,
  };
}

/**
 * Generate URL-friendly slug
 */
function generateSlug(name: string, author: string, existingSlug?: string): string {
  if (existingSlug) {
    // Remove version suffix if present
    return existingSlug.replace(/-\d+$/, '');
  }

  // Convert name to slug
  const nameSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  // Prefix with author if not already included
  if (!nameSlug.includes(author.toLowerCase())) {
    return `${author.toLowerCase()}-${nameSlug}`;
  }

  return nameSlug;
}

/**
 * Parse _meta.json content
 */
export function parseMetaJson(content: string): SkillMeta {
  try {
    const data = JSON.parse(content);

    return {
      owner: String(data.owner || ''),
      slug: String(data.slug || ''),
      displayName: data.displayName ? String(data.displayName) : undefined,
      latest: data.latest
        ? {
            version: String(data.latest.version || '1.0.0'),
            publishedAt: Number(data.latest.publishedAt || 0),
            commit: data.latest.commit ? String(data.latest.commit) : undefined,
          }
        : undefined,
      history: Array.isArray(data.history)
        ? data.history.map((h: Record<string, unknown>) => ({
            version: String(h['version'] || ''),
            publishedAt: Number(h['publishedAt'] || 0),
            commit: h['commit'] ? String(h['commit']) : undefined,
          }))
        : undefined,
    };
  } catch (err) {
    throw new Error(`Failed to parse _meta.json: ${err}`);
  }
}

/**
 * Parse SKILL.json format (alternative to SKILL.md)
 */
export function parseSkillJson(
  content: string,
  options: {
    sourceRepo: string;
    sourcePath: string;
    sourceUrl: string;
    author: string;
  }
): RawSkill {
  const data = JSON.parse(content);

  const now = new Date();
  const name = String(data.name || '');
  const description = String(data.description || '');

  if (!name || !description) {
    throw new Error('SKILL.json must have name and description');
  }

  const slug = generateSlug(name, options.author, data.slug);

  // Convert structured data to markdown content
  const contentParts: string[] = [];

  if (data.instructions) {
    contentParts.push(String(data.instructions));
  }

  if (data.examples && Array.isArray(data.examples)) {
    contentParts.push('\n## Examples\n');
    for (const example of data.examples) {
      contentParts.push(`- ${example}`);
    }
  }

  return {
    id: uuid(),
    slug,
    name,
    displayName: data.displayName,
    sourceRepo: options.sourceRepo,
    sourcePath: options.sourcePath,
    sourceUrl: options.sourceUrl,
    author: options.author,
    description,
    content: contentParts.join('\n'),
    version: data.version || '1.0.0',
    homepage: data.homepage,
    metadata: data.metadata,
    status: 'raw',
    scrapedAt: now,
    updatedAt: now,
    publishedAt: data.publishedAt ? new Date(data.publishedAt) : undefined,
  };
}

/**
 * Detect skill file type from path
 */
export function getSkillFileType(path: string): 'md' | 'json' | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('skill.md')) return 'md';
  if (lower.endsWith('skill.json')) return 'json';
  return null;
}

/**
 * Extract author from skill path
 * Assumes structure like: skills/[author]/[skill-name]/SKILL.md
 */
export function extractAuthorFromPath(path: string): string {
  const parts = path.split('/');

  // Look for 'skills' directory and take the next part as author
  const skillsIndex = parts.findIndex((p) => p.toLowerCase() === 'skills');
  const authorPart = parts[skillsIndex + 1];
  if (skillsIndex !== -1 && authorPart) {
    return authorPart;
  }

  // Otherwise take the first directory
  if (parts.length >= 2) {
    return parts[0]!;
  }

  return 'unknown';
}
