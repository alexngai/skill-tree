/**
 * Classification & Relationship Templates
 *
 * Single source of truth for prompt templates, output schemas, response parsers,
 * and workspace output specs used by both the direct API path (SkillClassifier)
 * and external consumers (OpenHive swarm-delegated classification).
 */

import { z } from 'zod';
import type { TaxonomyTree } from '../types/index.js';

// ── Prompt Base Templates ─────────────────────────────────────────────────────

const CLASSIFICATION_PROMPT_BASE = `You are an expert at organizing software development skills into a hierarchical taxonomy.

Given a skill definition, classify it into the most appropriate category path(s).

## Skill to Classify

Name: {{name}}
Description: {{description}}

Content (first 2000 chars):
{{content}}

## Current Taxonomy
{{taxonomy}}

## Instructions

1. Determine the PRIMARY category path where this skill best fits
2. Optionally suggest SECONDARY paths if the skill fits multiple categories
3. If no existing category fits well, suggest a NEW category with reasoning
4. Identify any potential relationships to other skills based on the content

## Category Guidelines

Use these top-level categories:
- Development (programming, frameworks, testing)
- Infrastructure (cloud, DevOps, containers)
- AI-ML (machine learning, LLMs, data science)
- Productivity (automation, workflows, tools)
- Communication (messaging, email, social)
- Data (databases, analytics, visualization)
- Security (auth, encryption, scanning)
- Integration (APIs, webhooks, connectors)

Create subcategories as needed (2-4 levels deep).

## Response Format

{{responseInstruction}}

{
  "primaryPath": ["Category", "Subcategory", "SubSubcategory"],
  "secondaryPaths": [["AltCategory", "AltSub"]],
  "confidence": 0.85,
  "reasoning": "This skill is primarily about X because...",
  "suggestedNewCategories": [
    {
      "path": ["New", "Category"],
      "reasoning": "Why this category should exist"
    }
  ],
  "relationships": [
    {
      "skillSlug": "related-skill-name",
      "type": "extends",
      "reasoning": "How they relate"
    }
  ],
  "suggestedTags": ["tag1", "tag2", "tag3"]
}`;

const RELATIONSHIP_PROMPT_BASE = `Analyze the relationship between these two skills and determine if they are related.

## Skill 1: {{skill1_name}}
{{skill1_description}}

Content (first 500 chars):
{{skill1_content}}

## Skill 2: {{skill2_name}}
{{skill2_description}}

Content (first 500 chars):
{{skill2_content}}

## Instructions
Determine if these skills have a meaningful relationship. If they do, classify the relationship type.

Relationship types:
- depends_on: Skill 1 requires Skill 2 to function
- extends: Skill 1 builds upon or enhances Skill 2
- alternative: Skill 1 can be used instead of Skill 2
- related: Skills work well together or share common concepts

{{responseInstruction}}
{
  "hasRelationship": true/false,
  "type": "depends_on" | "extends" | "alternative" | "related",
  "strength": 0.0-1.0,
  "reasoning": "Brief explanation of the relationship"
}

If no meaningful relationship exists, set hasRelationship to false.`;

const RESPONSE_INSTRUCTIONS = {
  inline: 'Respond with ONLY valid JSON (no markdown code blocks):',
  workspace: 'Write your response as a JSON file to output/classification.json:',
} as const;

const RELATIONSHIP_RESPONSE_INSTRUCTIONS = {
  inline: 'Respond with ONLY valid JSON (no markdown):',
  workspace: 'Write your response as a JSON file to output/relationship.json:',
} as const;

// ── Zod Output Schemas ────────────────────────────────────────────────────────

export const ClassificationOutputSchema = z.object({
  primaryPath: z.array(z.string()).min(1),
  secondaryPaths: z.array(z.array(z.string())).optional().default([]),
  confidence: z.number().min(0).max(1).optional().default(0.8),
  reasoning: z.string().optional().default('No reasoning provided'),
  suggestedNewCategories: z.array(z.object({
    path: z.array(z.string()),
    reasoning: z.string(),
  })).optional(),
  relationships: z.array(z.object({
    skillSlug: z.string(),
    type: z.enum(['depends_on', 'extends', 'alternative', 'related']),
    reasoning: z.string(),
  })).optional(),
  suggestedTags: z.array(z.string()).optional().default([]),
});

export type ClassificationOutput = z.infer<typeof ClassificationOutputSchema>;

export const RelationshipOutputSchema = z.object({
  hasRelationship: z.boolean(),
  type: z.enum(['depends_on', 'extends', 'alternative', 'related']).optional(),
  strength: z.number().min(0).max(1).optional().default(0.7),
  reasoning: z.string().optional().default(''),
});

export type RelationshipOutput = z.infer<typeof RelationshipOutputSchema>;

// ── Workspace Output Specs ────────────────────────────────────────────────────
// Plain objects conforming to agent-workspace OutputSpec shape.
// Consumer wraps with agent-workspace types if needed.

export const CLASSIFICATION_OUTPUT_SPEC = {
  files: [{
    path: 'classification.json',
    format: 'json' as const,
    required: true,
    description: 'Skill classification result with taxonomy path, confidence, and suggested tags',
  }],
};

export const RELATIONSHIP_OUTPUT_SPEC = {
  files: [{
    path: 'relationship.json',
    format: 'json' as const,
    required: true,
    description: 'Skill relationship analysis with type, strength, and reasoning',
  }],
};

// ── Taxonomy Formatting ───────────────────────────────────────────────────────

/**
 * Format a TaxonomyTree (scraper type with .node/.children) for prompt injection.
 */
export function formatTaxonomyTree(tree: TaxonomyTree, indent = 0): string {
  const lines: string[] = [];
  const prefix = '  '.repeat(indent);

  if (tree.node.name !== 'Root') {
    const skillCount = tree.node.skillCount > 0 ? ` (${tree.node.skillCount} skills)` : '';
    lines.push(`${prefix}- ${tree.node.name}${skillCount}`);
  }

  for (const child of tree.children) {
    lines.push(formatTaxonomyTree(child, indent + 1));
  }

  return lines.join('\n') || '(empty taxonomy - suggest initial categories)';
}

/**
 * Format a flat taxonomy node (OpenHive/generic shape) for prompt injection.
 */
export function formatTaxonomyNode(
  node: { name: string; skillCount: number; children: { name: string; skillCount: number; children: unknown[] }[] },
  indent = 0,
): string {
  const lines: string[] = [];
  const prefix = '  '.repeat(indent);

  if (node.name !== 'Root') {
    const count = node.skillCount > 0 ? ` (${node.skillCount} skills)` : '';
    lines.push(`${prefix}- ${node.name}${count}`);
  }

  for (const child of node.children) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lines.push(formatTaxonomyNode(child as any, indent + 1));
  }

  return lines.join('\n') || '(empty taxonomy - suggest initial categories)';
}

// ── Prompt Builders ───────────────────────────────────────────────────────────

export type OutputMode = 'inline' | 'workspace';

export function buildClassificationPrompt(
  params: { name: string; description: string; content: string; taxonomy: string },
  options?: { outputMode?: OutputMode },
): string {
  const mode = options?.outputMode ?? 'inline';
  return CLASSIFICATION_PROMPT_BASE
    .replace('{{name}}', params.name)
    .replace('{{description}}', params.description)
    .replace('{{content}}', params.content)
    .replace('{{taxonomy}}', params.taxonomy)
    .replace('{{responseInstruction}}', RESPONSE_INSTRUCTIONS[mode]);
}

export function buildRelationshipPrompt(
  params: {
    skill1: { name: string; description: string; content: string };
    skill2: { name: string; description: string; content: string };
  },
  options?: { outputMode?: OutputMode },
): string {
  const mode = options?.outputMode ?? 'inline';
  return RELATIONSHIP_PROMPT_BASE
    .replace('{{skill1_name}}', params.skill1.name)
    .replace('{{skill1_description}}', params.skill1.description)
    .replace('{{skill1_content}}', params.skill1.content)
    .replace('{{skill2_name}}', params.skill2.name)
    .replace('{{skill2_description}}', params.skill2.description)
    .replace('{{skill2_content}}', params.skill2.content)
    .replace('{{responseInstruction}}', RELATIONSHIP_RESPONSE_INSTRUCTIONS[mode]);
}

// ── Response Parsers ──────────────────────────────────────────────────────────

/**
 * Extract first JSON object from text, handling markdown fences and surrounding prose.
 */
export function extractJSON(text: string): unknown {
  let clean = text.trim();

  // Strip markdown code fences
  if (clean.startsWith('```')) {
    clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  // Try direct parse first
  try {
    return JSON.parse(clean);
  } catch { /* fall through */ }

  // Extract first { ... } block
  const start = clean.indexOf('{');
  const end = clean.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(clean.slice(start, end + 1));
    } catch { /* fall through */ }
  }

  throw new Error(`Could not extract JSON from response: ${text.slice(0, 200)}`);
}

/**
 * Parse a classification response (raw text or JSON) into a validated ClassificationOutput.
 */
export function parseClassificationResponse(text: string): ClassificationOutput {
  const raw = extractJSON(text);
  return ClassificationOutputSchema.parse(raw);
}

/**
 * Parse a relationship response (raw text or JSON) into a validated RelationshipOutput.
 */
export function parseRelationshipResponse(text: string): RelationshipOutput {
  const raw = extractJSON(text);
  return RelationshipOutputSchema.parse(raw);
}
