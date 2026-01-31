/**
 * Converts scraper skills to skill-tree format
 */

import type { RawSkill, IndexedSkill } from '../types/skill.js';

// Import skill-tree types inline to avoid circular dependencies
// These match the types from /home/user/skill-tree/src/types.ts

export interface SkillTreeSkill {
  id: string;
  name: string;
  version: string;
  description: string;
  problem: string;
  triggerConditions: TriggerCondition[];
  solution: string;
  verification: string;
  examples: SkillExample[];
  notes?: string;
  author: string;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
  status: 'draft' | 'active' | 'deprecated' | 'experimental';
  parentVersion?: string;
  derivedFrom?: string[];
  metrics: SkillMetrics;
  source?: SkillSource;
}

export interface TriggerCondition {
  type: 'error' | 'pattern' | 'context' | 'keyword' | 'custom';
  value: string;
  description?: string;
}

export interface SkillExample {
  scenario: string;
  before: string;
  after: string;
}

export interface SkillMetrics {
  usageCount: number;
  successRate: number;
  lastUsed?: Date;
  feedbackScores: number[];
  avgExecutionTime?: number;
}

export interface SkillSource {
  type: 'extracted' | 'manual' | 'imported' | 'composed';
  location?: string;
  sessionId?: string;
  importedAt: Date;
}

/**
 * Parsed markdown sections from skill content
 */
export interface MarkdownSections {
  problem?: string;
  solution?: string;
  verification?: string;
  examples?: SkillExample[];
  notes?: string;
  triggers?: string[];
  /** Remaining content not matched to sections */
  remainingContent: string;
}

/**
 * Options for skill conversion
 */
export interface ConversionOptions {
  /** Default status if not determinable */
  defaultStatus?: 'draft' | 'active' | 'deprecated' | 'experimental';
  /** Whether to try parsing structured sections from content */
  parseStructuredContent?: boolean;
  /** Whether to extract trigger conditions from content */
  extractTriggers?: boolean;
  /** Custom section header patterns */
  sectionPatterns?: {
    problem?: RegExp[];
    solution?: RegExp[];
    verification?: RegExp[];
    examples?: RegExp[];
    notes?: RegExp[];
    triggers?: RegExp[];
  };
}

/**
 * Result of conversion
 */
export interface ConversionResult {
  skill: SkillTreeSkill;
  warnings: string[];
  /** Whether structured content was found */
  hasStructuredContent: boolean;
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
export function parseMarkdownSections(
  content: string,
  patterns = DEFAULT_SECTION_PATTERNS
): MarkdownSections {
  const lines = content.split('\n');
  const sections: MarkdownSections = {
    remainingContent: '',
  };

  let currentSection: keyof typeof patterns | 'remaining' = 'remaining';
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
    // Check if line is a section header
    let matchedSection: keyof typeof patterns | null = null;

    for (const [section, sectionPatterns] of Object.entries(patterns)) {
      for (const pattern of sectionPatterns) {
        if (pattern.test(line)) {
          matchedSection = section as keyof typeof patterns;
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

  // Flush final section
  flushSection();

  return sections;
}

/**
 * Parse examples from a text block
 */
function parseExamples(text: string): SkillExample[] {
  const examples: SkillExample[] = [];

  // Try to parse structured examples with ### headers
  const exampleBlocks = text.split(/^###\s+/m).filter(Boolean);

  for (const block of exampleBlocks) {
    const lines = block.split('\n');
    const scenario = lines[0]?.trim() || 'Example';
    const content = lines.slice(1).join('\n');

    // Try to find before/after sections
    const beforeMatch = content.match(/(?:before|input|given)[:\s]*\n?([\s\S]*?)(?=(?:after|output|then|result)|$)/i);
    const afterMatch = content.match(/(?:after|output|then|result)[:\s]*\n?([\s\S]*?)$/i);

    if (beforeMatch || afterMatch) {
      examples.push({
        scenario,
        before: beforeMatch?.[1]?.trim() || '',
        after: afterMatch?.[1]?.trim() || content.trim(),
      });
    } else {
      // No structured before/after, use whole content as "after"
      examples.push({
        scenario,
        before: '',
        after: content.trim(),
      });
    }
  }

  // If no structured examples found, create a single example from the whole text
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

  // Parse bullet points or numbered lists
  const listItems = text.match(/^[\s]*[-*•]\s*(.+)$/gm) ||
                    text.match(/^[\s]*\d+\.\s*(.+)$/gm);

  if (listItems) {
    for (const item of listItems) {
      const cleaned = item.replace(/^[\s]*[-*•\d.]+\s*/, '').trim();
      if (cleaned) triggers.push(cleaned);
    }
  } else {
    // Split by newlines and filter empty
    triggers.push(...text.split('\n').map(t => t.trim()).filter(Boolean));
  }

  return triggers;
}

/**
 * Extract trigger conditions from skill content and description
 */
export function extractTriggerConditions(
  skill: RawSkill | IndexedSkill,
  sections?: MarkdownSections
): TriggerCondition[] {
  const conditions: TriggerCondition[] = [];

  // From explicit triggers section
  if (sections?.triggers) {
    for (const trigger of sections.triggers) {
      conditions.push(inferTriggerType(trigger));
    }
  }

  // Extract from description keywords
  const keywords = extractKeywordsFromDescription(skill.description);
  for (const keyword of keywords) {
    // Avoid duplicates
    if (!conditions.some(c => c.value.toLowerCase() === keyword.toLowerCase())) {
      conditions.push({
        type: 'keyword',
        value: keyword,
        description: `Keyword from description`,
      });
    }
  }

  // Extract from tags if indexed
  if ('tags' in skill && skill.tags) {
    for (const tag of skill.tags.slice(0, 5)) {
      if (!conditions.some(c => c.value.toLowerCase() === tag.toLowerCase())) {
        conditions.push({
          type: 'keyword',
          value: tag,
          description: `Tag from classification`,
        });
      }
    }
  }

  // If no conditions extracted, create a generic context trigger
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
 * Infer trigger type from text
 */
function inferTriggerType(text: string): TriggerCondition {
  const lower = text.toLowerCase();

  // Error patterns
  if (lower.includes('error') || lower.includes('exception') || lower.includes('fail')) {
    return {
      type: 'error',
      value: text,
      description: 'Triggered by error conditions',
    };
  }

  // Pattern/regex indicators
  if (lower.includes('pattern') || lower.includes('regex') || lower.includes('match')) {
    return {
      type: 'pattern',
      value: text,
    };
  }

  // Context indicators
  if (lower.includes('when') || lower.includes('context') || lower.includes('if ')) {
    return {
      type: 'context',
      value: text,
    };
  }

  // Default to keyword
  return {
    type: 'keyword',
    value: text,
  };
}

/**
 * Extract relevant keywords from description
 */
function extractKeywordsFromDescription(description: string): string[] {
  const keywords: string[] = [];

  // Common technology patterns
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

  // Deduplicate
  return [...new Set(keywords)];
}

/**
 * Map scraper status to skill-tree status
 */
function mapStatus(
  scraperStatus: 'raw' | 'indexed' | 'failed',
  defaultStatus: 'draft' | 'active' | 'deprecated' | 'experimental'
): 'draft' | 'active' | 'deprecated' | 'experimental' {
  switch (scraperStatus) {
    case 'indexed':
      return 'active';
    case 'raw':
      return 'draft';
    case 'failed':
      return defaultStatus;
    default:
      return defaultStatus;
  }
}

/**
 * Convert a RawSkill or IndexedSkill to skill-tree Skill format
 */
export function convertToSkillTree(
  skill: RawSkill | IndexedSkill,
  options: ConversionOptions = {}
): ConversionResult {
  const {
    defaultStatus = 'draft',
    parseStructuredContent = true,
    extractTriggers = true,
    sectionPatterns,
  } = options;

  const warnings: string[] = [];

  // Parse structured sections from content
  let sections: MarkdownSections | undefined;
  let hasStructuredContent = false;

  if (parseStructuredContent) {
    // Merge custom patterns with defaults
    const patterns = sectionPatterns
      ? { ...DEFAULT_SECTION_PATTERNS, ...sectionPatterns }
      : DEFAULT_SECTION_PATTERNS;
    sections = parseMarkdownSections(skill.content, patterns);

    hasStructuredContent = !!(
      sections.problem ||
      sections.solution ||
      sections.verification ||
      sections.examples?.length
    );

    if (!hasStructuredContent) {
      warnings.push('No structured content sections found, using raw content');
    }
  }

  // Extract trigger conditions
  let triggerConditions: TriggerCondition[] = [];
  if (extractTriggers) {
    triggerConditions = extractTriggerConditions(skill, sections);
  }

  // Build examples array
  let examples: SkillExample[] = sections?.examples || [];
  if (examples.length === 0) {
    // Create a placeholder example
    examples = [{
      scenario: 'Usage example',
      before: '',
      after: skill.content.substring(0, 500),
    }];
    warnings.push('No examples found, created placeholder');
  }

  // Determine problem/solution/verification
  const problem = sections?.problem || skill.description;
  const solution = sections?.solution || skill.content;
  const verification = sections?.verification || 'Verify the skill output meets expectations';

  if (!sections?.problem) {
    warnings.push('No problem section found, using description');
  }
  if (!sections?.solution) {
    warnings.push('No solution section found, using full content');
  }
  if (!sections?.verification) {
    warnings.push('No verification section found, using default');
  }

  // Build tags array
  const tags: string[] = [];
  if ('tags' in skill && skill.tags) {
    tags.push(...skill.tags);
  }
  // Add source repo as a tag
  if (skill.sourceRepo) {
    const repoName = skill.sourceRepo.split('/').pop();
    if (repoName && !tags.includes(repoName)) {
      tags.push(repoName);
    }
  }

  // Create the skill-tree skill
  const skillTreeSkill: SkillTreeSkill = {
    id: skill.slug,
    name: skill.displayName || skill.name,
    version: skill.version,
    description: skill.description,
    problem,
    triggerConditions,
    solution,
    verification,
    examples,
    notes: sections?.notes,
    author: skill.author,
    tags,
    createdAt: skill.scrapedAt,
    updatedAt: skill.updatedAt,
    status: mapStatus(skill.status, defaultStatus),
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
    source: {
      type: 'imported',
      location: skill.sourceUrl,
      importedAt: new Date(),
    },
  };

  // Add classification info to notes if indexed
  if ('classificationReasoning' in skill && skill.classificationReasoning) {
    const classificationNote = `\n\n---\nClassification: ${skill.primaryPath?.join(' > ') || 'uncategorized'}\nReasoning: ${skill.classificationReasoning}`;
    skillTreeSkill.notes = (skillTreeSkill.notes || '') + classificationNote;
  }

  return {
    skill: skillTreeSkill,
    warnings,
    hasStructuredContent,
  };
}

/**
 * Convert multiple skills to skill-tree format
 */
export function convertManyToSkillTree(
  skills: (RawSkill | IndexedSkill)[],
  options: ConversionOptions = {}
): {
  skills: SkillTreeSkill[];
  results: ConversionResult[];
  stats: {
    total: number;
    withStructuredContent: number;
    withWarnings: number;
  };
} {
  const results: ConversionResult[] = [];
  const converted: SkillTreeSkill[] = [];

  for (const skill of skills) {
    const result = convertToSkillTree(skill, options);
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
