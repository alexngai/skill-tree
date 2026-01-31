/**
 * AI-powered skill classifier using Claude
 */

import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../utils/logger.js';
import type { RawSkill, ClassificationResult, TaxonomyTree } from '../types/index.js';

const CLASSIFICATION_PROMPT = `You are an expert at organizing software development skills into a hierarchical taxonomy.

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

Respond with ONLY valid JSON (no markdown code blocks):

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

export interface ClassifierConfig {
  apiKey: string;
  model: string;
  maxTokens?: number;
}

export class SkillClassifier {
  private client: Anthropic;

  constructor(private readonly config: ClassifierConfig) {
    this.client = new Anthropic({
      apiKey: config.apiKey,
    });
  }

  /**
   * Classify a skill into the taxonomy
   */
  async classify(
    skill: RawSkill,
    taxonomy: TaxonomyTree
  ): Promise<ClassificationResult> {
    const prompt = this.buildPrompt(skill, taxonomy);

    logger.debug(`Classifying skill: ${skill.name}`);

    try {
      const response = await this.client.messages.create({
        model: this.config.model,
        max_tokens: this.config.maxTokens || 1024,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      });

      const content = response.content[0];
      if (content?.type !== 'text') {
        throw new Error('Unexpected response type from Claude');
      }

      const result = this.parseResponse(content.text);
      logger.debug(`Classified ${skill.name} -> ${result.primaryPath.join('/')}`);

      return result;
    } catch (err) {
      logger.error(`Classification failed for ${skill.name}: ${err}`);
      throw err;
    }
  }

  /**
   * Classify multiple skills in batch
   */
  async classifyBatch(
    skills: RawSkill[],
    taxonomy: TaxonomyTree,
    concurrency = 3
  ): Promise<Map<string, ClassificationResult>> {
    const results = new Map<string, ClassificationResult>();

    // Process in chunks
    for (let i = 0; i < skills.length; i += concurrency) {
      const chunk = skills.slice(i, i + concurrency);
      const promises = chunk.map(async (skill) => {
        try {
          const result = await this.classify(skill, taxonomy);
          return { id: skill.id, result };
        } catch (err) {
          logger.error(`Failed to classify ${skill.name}: ${err}`);
          return { id: skill.id, result: null };
        }
      });

      const chunkResults = await Promise.all(promises);
      for (const { id, result } of chunkResults) {
        if (result) {
          results.set(id, result);
        }
      }
    }

    return results;
  }

  /**
   * Build the classification prompt
   */
  private buildPrompt(skill: RawSkill, taxonomy: TaxonomyTree): string {
    const taxonomyStr = this.formatTaxonomy(taxonomy);
    const contentPreview = skill.content.substring(0, 2000);

    return CLASSIFICATION_PROMPT
      .replace('{{name}}', skill.name)
      .replace('{{description}}', skill.description)
      .replace('{{content}}', contentPreview)
      .replace('{{taxonomy}}', taxonomyStr);
  }

  /**
   * Format taxonomy tree for prompt
   */
  private formatTaxonomy(tree: TaxonomyTree, indent = 0): string {
    const lines: string[] = [];
    const prefix = '  '.repeat(indent);

    if (tree.node.name !== 'Root') {
      const skillCount = tree.node.skillCount > 0 ? ` (${tree.node.skillCount} skills)` : '';
      lines.push(`${prefix}- ${tree.node.name}${skillCount}`);
    }

    for (const child of tree.children) {
      lines.push(this.formatTaxonomy(child, indent + 1));
    }

    return lines.join('\n') || '(empty taxonomy - suggest initial categories)';
  }

  /**
   * Parse Claude's response into ClassificationResult
   */
  private parseResponse(text: string): ClassificationResult {
    // Clean up response - remove markdown code blocks if present
    let cleanText = text.trim();
    if (cleanText.startsWith('```')) {
      cleanText = cleanText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }

    try {
      const data = JSON.parse(cleanText);

      // Validate required fields
      if (!Array.isArray(data.primaryPath) || data.primaryPath.length === 0) {
        throw new Error('Missing or invalid primaryPath');
      }

      if (typeof data.confidence !== 'number') {
        data.confidence = 0.8; // Default confidence
      }

      if (typeof data.reasoning !== 'string') {
        data.reasoning = 'No reasoning provided';
      }

      return {
        primaryPath: data.primaryPath,
        secondaryPaths: Array.isArray(data.secondaryPaths) ? data.secondaryPaths : [],
        confidence: Math.max(0, Math.min(1, data.confidence)),
        reasoning: data.reasoning,
        suggestedNewCategories: data.suggestedNewCategories,
        relationships: data.relationships,
        suggestedTags: Array.isArray(data.suggestedTags) ? data.suggestedTags : [],
      };
    } catch (err) {
      logger.error(`Failed to parse classification response: ${text}`);
      throw new Error(`Invalid classification response: ${err}`);
    }
  }
}
