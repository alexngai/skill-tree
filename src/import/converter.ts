/**
 * Converts skill indexer format to skill-tree format
 * Adapted from scraper/src/compat/converter.ts for direct use in skill-tree
 */

import type { Skill, TriggerCondition, SkillExample } from '../types.js';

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
 * Parsed markdown sections from skill content
 */
interface MarkdownSections {
  problem?: string;
  solution?: string;
  verification?: string;
  examples?: SkillExample[];
  notes?: string;
  triggers?: string[];
  remainingContent: string;
}

/**
 * Default section patterns for markdown parsing
 */
const DEFAULT_SECTION_PATTERNS = {
  problem: [
    /^#+\s*(?:problem|issue|what\s+problem|the\s+problem)/i,
    /^#+\s*(?:why|motivation|background)/i,
  ],
  solution: [
    /^#+\s*(?:solution|how\s+to|implementation|approach)/i,
    /^#+\s*(?:usage|instructions|steps)/i,
  ],
  verification: [
    /^#+\s*(?:verification|verify|testing|test|validate)/i,
    /^#+\s*(?:how\s+to\s+verify|checking)/i,
  ],
  examples: [
    /^#+\s*(?:examples?|sample|demo)/i,
    /^#+\s*(?:use\s+cases?|scenarios?)/i,
  ],
  notes: [
    /^#+\s*(?:notes?|caveats?|warnings?|tips?)/i,
    /^#+\s*(?:additional|edge\s+cases?|considerations?)/i,
  ],
  triggers: [
    /^#+\s*(?:triggers?|when\s+to\s+use|conditions?)/i,
    /^#+\s*(?:activation|applies\s+when)/i,
  ],
};

/**
 * Parse markdown content into structured sections
 */
function parseMarkdownSections(content: string): MarkdownSections {
  const lines = content.split('\n');
  const sections: MarkdownSections = {
    remainingContent: '',
  };

  let currentSection: keyof typeof DEFAULT_SECTION_PATTERNS | 'remaining' = 'remaining';
  let currentContent: string[] = [];

  const flushSection = () => {
    const text = currentContent.join('\n').trim();
    if (!text) return;

    switch (currentSection) {
      case 'problem':
        sections.problem = text;
        break;
      case 'solution':
        sections.solution = text;
        break;
      case 'verification':
        sections.verification = text;
        break;
      case 'examples':
        sections.examples = parseExamples(text);
        break;
      case 'notes':
        sections.notes = text;
        break;
      case 'triggers':
        sections.triggers = parseTriggerList(text);
        break;
      case 'remaining':
        sections.remainingContent += (sections.remainingContent ? '\n\n' : '') + text;
        break;
    }
    currentContent = [];
  };

  for (const line of lines) {
    let matchedSection: keyof typeof DEFAULT_SECTION_PATTERNS | null = null;

    for (const [section, sectionPatterns] of Object.entries(DEFAULT_SECTION_PATTERNS)) {
      for (const pattern of sectionPatterns) {
        if (pattern.test(line)) {
          matchedSection = section as keyof typeof DEFAULT_SECTION_PATTERNS;
          break;
        }
      }
      if (matchedSection) break;
    }

    if (matchedSection) {
      flushSection();
      currentSection = matchedSection;
    } else {
      currentContent.push(line);
    }
  }

  flushSection();
  return sections;
}

/**
 * Parse examples from a text block
 */
function parseExamples(text: string): SkillExample[] {
  const examples: SkillExample[] = [];
  const exampleBlocks = text.split(/^###\s+/m).filter(Boolean);

  for (const block of exampleBlocks) {
    const lines = block.split('\n');
    const scenario = lines[0]?.trim() || 'Example';
    const content = lines.slice(1).join('\n');

    const beforeMatch = content.match(/(?:before|input|given)[:\s]*\n?([\s\S]*?)(?=(?:after|output|then|result)|$)/i);
    const afterMatch = content.match(/(?:after|output|then|result)[:\s]*\n?([\s\S]*?)$/i);

    if (beforeMatch || afterMatch) {
      examples.push({
        scenario,
        before: beforeMatch?.[1]?.trim() || '',
        after: afterMatch?.[1]?.trim() || content.trim(),
      });
    } else {
      examples.push({
        scenario,
        before: '',
        after: content.trim(),
      });
    }
  }

  if (examples.length === 0 && text.trim()) {
    examples.push({
      scenario: 'Example usage',
      before: '',
      after: text.trim(),
    });
  }

  return examples;
}

/**
 * Parse a list of trigger conditions from text
 */
function parseTriggerList(text: string): string[] {
  const triggers: string[] = [];
  const listItems = text.match(/^[\s]*[-*•]\s*(.+)$/gm) ||
                    text.match(/^[\s]*\d+\.\s*(.+)$/gm);

  if (listItems) {
    for (const item of listItems) {
      const cleaned = item.replace(/^[\s]*[-*•\d.]+\s*/, '').trim();
      if (cleaned) triggers.push(cleaned);
    }
  } else {
    triggers.push(...text.split('\n').map(t => t.trim()).filter(Boolean));
  }

  return triggers;
}

/**
 * Infer trigger type from text
 */
function inferTriggerType(text: string): TriggerCondition {
  const lower = text.toLowerCase();

  if (lower.includes('error') || lower.includes('exception') || lower.includes('fail')) {
    return { type: 'error', value: text, description: 'Triggered by error conditions' };
  }

  if (lower.includes('pattern') || lower.includes('regex') || lower.includes('match')) {
    return { type: 'pattern', value: text };
  }

  if (lower.includes('when') || lower.includes('context') || lower.includes('if ')) {
    return { type: 'context', value: text };
  }

  return { type: 'keyword', value: text };
}

/**
 * Extract relevant keywords from description
 */
function extractKeywordsFromDescription(description: string): string[] {
  const keywords: string[] = [];
  const techPatterns = [
    /\b(react|vue|angular|svelte|next\.?js|nuxt)\b/gi,
    /\b(node\.?js|deno|bun|python|rust|go|java|typescript|javascript)\b/gi,
    /\b(docker|kubernetes|k8s|aws|gcp|azure)\b/gi,
    /\b(git|github|gitlab|npm|yarn|pnpm)\b/gi,
    /\b(sql|postgres|mysql|mongodb|redis)\b/gi,
    /\b(api|rest|graphql|grpc)\b/gi,
    /\b(test|testing|jest|vitest|pytest)\b/gi,
  ];

  for (const pattern of techPatterns) {
    const matches = description.match(pattern);
    if (matches) {
      keywords.push(...matches.map(m => m.toLowerCase()));
    }
  }

  return [...new Set(keywords)];
}

/**
 * Extract trigger conditions from skill
 */
function extractTriggerConditions(skill: IndexerSkill, sections?: MarkdownSections): TriggerCondition[] {
  const conditions: TriggerCondition[] = [];

  if (sections?.triggers) {
    for (const trigger of sections.triggers) {
      conditions.push(inferTriggerType(trigger));
    }
  }

  const keywords = extractKeywordsFromDescription(skill.description);
  for (const keyword of keywords) {
    if (!conditions.some(c => c.value.toLowerCase() === keyword.toLowerCase())) {
      conditions.push({
        type: 'keyword',
        value: keyword,
        description: 'Keyword from description',
      });
    }
  }

  if (skill.tags) {
    for (const tag of skill.tags.slice(0, 5)) {
      if (!conditions.some(c => c.value.toLowerCase() === tag.toLowerCase())) {
        conditions.push({
          type: 'keyword',
          value: tag,
          description: 'Tag from classification',
        });
      }
    }
  }

  if (conditions.length === 0) {
    conditions.push({
      type: 'context',
      value: skill.description.substring(0, 100),
      description: 'Generated from skill description',
    });
  }

  return conditions;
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

  // Parse structured sections from content
  const sections = parseMarkdownSections(indexerSkill.content);
  const hasStructuredContent = !!(
    sections.problem ||
    sections.solution ||
    sections.verification ||
    sections.examples?.length
  );

  if (!hasStructuredContent) {
    warnings.push('No structured content sections found, using raw content');
  }

  // Extract trigger conditions
  const triggerConditions = extractTriggerConditions(indexerSkill, sections);

  // Build examples array
  let examples: SkillExample[] = sections.examples || [];
  if (examples.length === 0) {
    examples = [{
      scenario: 'Usage example',
      before: '',
      after: indexerSkill.content.substring(0, 500),
    }];
    warnings.push('No examples found, created placeholder');
  }

  // Determine problem/solution/verification
  const problem = sections.problem || indexerSkill.description;
  const solution = sections.solution || indexerSkill.content;
  const verification = sections.verification || 'Verify the skill output meets expectations';

  if (!sections.problem) warnings.push('No problem section found, using description');
  if (!sections.solution) warnings.push('No solution section found, using full content');
  if (!sections.verification) warnings.push('No verification section found, using default');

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

  // Build notes with classification info
  let notes = sections.notes || undefined;
  if (indexerSkill.classificationReasoning) {
    const classificationNote = `\n\n---\nClassification: ${indexerSkill.primaryPath?.join(' > ') || 'uncategorized'}\nReasoning: ${indexerSkill.classificationReasoning}`;
    notes = (notes || '') + classificationNote;
  }

  const skill: Skill = {
    id: indexerSkill.slug,
    name: indexerSkill.displayName || indexerSkill.name,
    version: indexerSkill.version,
    description: indexerSkill.description,
    problem,
    triggerConditions,
    solution,
    verification,
    examples,
    notes,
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
