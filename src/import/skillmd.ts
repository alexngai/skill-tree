/**
 * Standalone parser for OpenSkills SKILL.md files (YAML frontmatter + Markdown body).
 *
 * This mirrors the frontmatter handling in `storage/filesystem.ts` but is exposed as
 * pure functions so importers (e.g. the SkillNet importer) can parse raw SKILL.md
 * fetched from remote sources without instantiating a storage adapter.
 *
 * It intentionally supports only the subset of YAML used by the Agent Skills standard
 * (scalars, `key: |` block scalars, and `- ` lists). It is not a full YAML parser.
 */

/**
 * Parsed frontmatter fields plus the Markdown body.
 */
export interface ParsedSkillMd {
  /** Skill name (`name:`), if present */
  name?: string;
  /** Short description (`description:`), supports block scalars */
  description?: string;
  /** Semantic version (`version:`) */
  version?: string;
  /** Author (`author:`) */
  author?: string;
  /** Lifecycle status (`status:`) */
  status?: string;
  /** Date string (`date:`) */
  date?: string;
  /** Tags (`tags:` list) */
  tags: string[];
  /** Markdown body after the frontmatter, trimmed */
  body: string;
  /** Whether a frontmatter block was actually present */
  hasFrontmatter: boolean;
}

/**
 * Split a SKILL.md document into its frontmatter block and Markdown body.
 */
export function splitFrontmatter(content: string): {
  frontmatter: string;
  body: string;
  hasFrontmatter: boolean;
} {
  // Normalize CRLF so the frontmatter regex (which matches on \n) works on
  // documents authored on Windows or served with CRLF line endings.
  const normalized = content.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (match) {
    return { frontmatter: match[1], body: match[2], hasFrontmatter: true };
  }
  return { frontmatter: '', body: normalized, hasFrontmatter: false };
}

/**
 * Extract a single-line YAML scalar field.
 */
function extractField(yaml: string, field: string): string | undefined {
  const match = yaml.match(new RegExp(`^${field}:\\s*(.+)$`, 'm'));
  if (!match) return undefined;
  // Strip surrounding quotes that authors sometimes add.
  return match[1].trim().replace(/^["']|["']$/g, '');
}

/**
 * Extract a YAML field that may use a `|` block scalar, falling back to a single line.
 */
function extractMultiline(yaml: string, field: string): string | undefined {
  const match = yaml.match(
    new RegExp(`^${field}:\\s*\\|\\n((?:\\s{2}.+\\n?)+)`, 'm'),
  );
  if (match) {
    return match[1]
      .split('\n')
      .map((line) => line.replace(/^\s{2}/, ''))
      .join('\n')
      .trim();
  }
  return extractField(yaml, field);
}

/**
 * Extract a YAML list (`field:` followed by `  - item` lines).
 */
function extractList(yaml: string, field: string): string[] {
  const match = yaml.match(new RegExp(`^${field}:\\n((?:\\s+-\\s+.+\\n?)+)`, 'm'));
  if (match) {
    return match[1]
      .split('\n')
      .map((line) => line.replace(/^\s+-\s+/, '').trim().replace(/^["']|["']$/g, ''))
      .filter((line) => line.length > 0);
  }
  return [];
}

/**
 * Parse a raw SKILL.md document into structured fields and a body.
 */
export function parseSkillMd(content: string): ParsedSkillMd {
  const { frontmatter, body, hasFrontmatter } = splitFrontmatter(content);

  return {
    name: extractField(frontmatter, 'name'),
    description: extractMultiline(frontmatter, 'description'),
    version: extractField(frontmatter, 'version'),
    author: extractField(frontmatter, 'author'),
    status: extractField(frontmatter, 'status'),
    date: extractField(frontmatter, 'date'),
    tags: extractList(frontmatter, 'tags'),
    body: body.trim(),
    hasFrontmatter,
  };
}
