/**
 * AI-powered skill classifier using Claude
 */

import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../utils/logger.js';
import {
  buildClassificationPrompt,
  formatTaxonomyTree,
  parseClassificationResponse,
} from './templates.js';
import type { RawSkill, ClassificationResult, TaxonomyTree } from '../types/index.js';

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
  buildPrompt(skill: RawSkill, taxonomy: TaxonomyTree): string {
    return buildClassificationPrompt({
      name: skill.name,
      description: skill.description,
      content: skill.content.substring(0, 2000),
      taxonomy: this.formatTaxonomy(taxonomy),
    });
  }

  /**
   * Format taxonomy tree for prompt
   */
  formatTaxonomy(tree: TaxonomyTree, indent = 0): string {
    return formatTaxonomyTree(tree, indent);
  }

  /**
   * Parse Claude's response into ClassificationResult
   */
  parseResponse(text: string): ClassificationResult {
    try {
      const data = parseClassificationResponse(text);
      return {
        primaryPath: data.primaryPath,
        secondaryPaths: data.secondaryPaths ?? [],
        confidence: data.confidence ?? 0.8,
        reasoning: data.reasoning ?? 'No reasoning provided',
        suggestedNewCategories: data.suggestedNewCategories,
        relationships: data.relationships as ClassificationResult['relationships'],
        suggestedTags: data.suggestedTags ?? [],
      };
    } catch (err) {
      logger.error(`Failed to parse classification response: ${text}`);
      throw new Error(`Invalid classification response: ${err}`);
    }
  }
}
