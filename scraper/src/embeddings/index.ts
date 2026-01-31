/**
 * Embedding generation for semantic search
 *
 * Supports multiple providers:
 * - Anthropic (via Voyage AI)
 * - OpenAI
 *
 * Default dimension: 1536 (matches pgvector schema)
 */

import Anthropic from '@anthropic-ai/sdk';
import { request } from 'undici';
import { logger } from '../utils/logger.js';
import { EmbeddingError } from '../errors.js';

/**
 * Embedding result
 */
export interface EmbeddingResult {
  embedding: number[];
  dimensions: number;
  model: string;
  usage?: {
    totalTokens: number;
  };
}

/**
 * Provider configuration
 */
export interface EmbeddingProviderConfig {
  provider: 'voyage' | 'openai';
  apiKey: string;
  model?: string;
}

/**
 * Abstract embedding provider interface
 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;

  /**
   * Generate embedding for a single text
   */
  embed(text: string): Promise<EmbeddingResult>;

  /**
   * Generate embeddings for multiple texts (batch)
   */
  embedBatch(texts: string[]): Promise<EmbeddingResult[]>;
}

/**
 * Voyage AI embedding provider (recommended for Anthropic users)
 * https://docs.voyageai.com/
 */
export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'voyage';
  readonly dimensions = 1024; // voyage-2 dimensions

  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl = 'https://api.voyageai.com/v1';

  constructor(config: { apiKey: string; model?: string }) {
    this.apiKey = config.apiKey;
    this.model = config.model || 'voyage-2';
  }

  async embed(text: string): Promise<EmbeddingResult> {
    const results = await this.embedBatch([text]);
    return results[0]!;
  }

  async embedBatch(texts: string[]): Promise<EmbeddingResult[]> {
    try {
      const response = await request(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: texts,
          model: this.model,
        }),
      });

      if (response.statusCode !== 200) {
        const body = await response.body.text();
        throw new EmbeddingError(
          `Voyage API error: ${response.statusCode} - ${body}`,
          undefined,
          'voyage'
        );
      }

      const data = (await response.body.json()) as {
        data: Array<{ embedding: number[]; index: number }>;
        usage: { total_tokens: number };
        model: string;
      };

      return data.data.map((item) => ({
        embedding: item.embedding,
        dimensions: item.embedding.length,
        model: data.model,
        usage: {
          totalTokens: Math.floor(data.usage.total_tokens / texts.length),
        },
      }));
    } catch (error) {
      if (error instanceof EmbeddingError) throw error;
      throw new EmbeddingError(
        `Failed to generate Voyage embeddings: ${error}`,
        undefined,
        'voyage',
        error instanceof Error ? error : undefined
      );
    }
  }
}

/**
 * OpenAI embedding provider
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'openai';
  readonly dimensions = 1536; // text-embedding-3-small dimensions

  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl = 'https://api.openai.com/v1';

  constructor(config: { apiKey: string; model?: string }) {
    this.apiKey = config.apiKey;
    this.model = config.model || 'text-embedding-3-small';
  }

  async embed(text: string): Promise<EmbeddingResult> {
    const results = await this.embedBatch([text]);
    return results[0]!;
  }

  async embedBatch(texts: string[]): Promise<EmbeddingResult[]> {
    try {
      const response = await request(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: texts,
          model: this.model,
        }),
      });

      if (response.statusCode !== 200) {
        const body = await response.body.text();
        throw new EmbeddingError(
          `OpenAI API error: ${response.statusCode} - ${body}`,
          undefined,
          'openai'
        );
      }

      const data = (await response.body.json()) as {
        data: Array<{ embedding: number[]; index: number }>;
        usage: { total_tokens: number };
        model: string;
      };

      return data.data.map((item) => ({
        embedding: item.embedding,
        dimensions: item.embedding.length,
        model: data.model,
        usage: {
          totalTokens: Math.floor(data.usage.total_tokens / texts.length),
        },
      }));
    } catch (error) {
      if (error instanceof EmbeddingError) throw error;
      throw new EmbeddingError(
        `Failed to generate OpenAI embeddings: ${error}`,
        undefined,
        'openai',
        error instanceof Error ? error : undefined
      );
    }
  }
}

/**
 * Create an embedding provider based on configuration
 */
export function createEmbeddingProvider(config: EmbeddingProviderConfig): EmbeddingProvider {
  switch (config.provider) {
    case 'voyage':
      return new VoyageEmbeddingProvider({
        apiKey: config.apiKey,
        model: config.model,
      });
    case 'openai':
      return new OpenAIEmbeddingProvider({
        apiKey: config.apiKey,
        model: config.model,
      });
    default:
      throw new EmbeddingError(`Unknown embedding provider: ${config.provider}`);
  }
}

/**
 * Skill embedding service
 * Generates and manages embeddings for skills
 */
export class SkillEmbeddingService {
  constructor(
    private readonly provider: EmbeddingProvider,
    private readonly db: {
      updateSkillEmbedding(id: string, embedding: number[]): Promise<void>;
    }
  ) {}

  /**
   * Generate embedding text from skill data
   * Combines name, description, and content preview
   */
  private createEmbeddingText(skill: {
    name: string;
    description: string;
    content: string;
    tags?: string[];
  }): string {
    const parts = [
      `Name: ${skill.name}`,
      `Description: ${skill.description}`,
    ];

    if (skill.tags && skill.tags.length > 0) {
      parts.push(`Tags: ${skill.tags.join(', ')}`);
    }

    // Add content preview (first 1000 chars to avoid token limits)
    const contentPreview = skill.content.substring(0, 1000);
    parts.push(`Content: ${contentPreview}`);

    return parts.join('\n\n');
  }

  /**
   * Generate and store embedding for a single skill
   */
  async embedSkill(skill: {
    id: string;
    name: string;
    description: string;
    content: string;
    tags?: string[];
  }): Promise<EmbeddingResult> {
    const text = this.createEmbeddingText(skill);

    logger.debug(`Generating embedding for skill: ${skill.name}`);

    const result = await this.provider.embed(text);
    await this.db.updateSkillEmbedding(skill.id, result.embedding);

    logger.info(`Embedded skill: ${skill.name} (${result.dimensions} dimensions)`);

    return result;
  }

  /**
   * Generate and store embeddings for multiple skills
   */
  async embedSkillsBatch(
    skills: Array<{
      id: string;
      name: string;
      description: string;
      content: string;
      tags?: string[];
    }>,
    options: { batchSize?: number; onProgress?: (completed: number, total: number) => void } = {}
  ): Promise<{ succeeded: number; failed: number; errors: Error[] }> {
    const batchSize = options.batchSize || 10;
    const results = { succeeded: 0, failed: 0, errors: [] as Error[] };

    for (let i = 0; i < skills.length; i += batchSize) {
      const batch = skills.slice(i, i + batchSize);
      const texts = batch.map((s) => this.createEmbeddingText(s));

      try {
        const embeddings = await this.provider.embedBatch(texts);

        for (let j = 0; j < batch.length; j++) {
          const skill = batch[j]!;
          const embedding = embeddings[j]!;

          try {
            await this.db.updateSkillEmbedding(skill.id, embedding.embedding);
            results.succeeded++;
          } catch (err) {
            results.failed++;
            results.errors.push(
              new EmbeddingError(
                `Failed to store embedding for ${skill.name}: ${err}`,
                skill.id,
                this.provider.name,
                err instanceof Error ? err : undefined
              )
            );
          }
        }
      } catch (err) {
        // Batch failed, count all as failed
        results.failed += batch.length;
        results.errors.push(
          new EmbeddingError(
            `Batch embedding failed: ${err}`,
            undefined,
            this.provider.name,
            err instanceof Error ? err : undefined
          )
        );
      }

      options.onProgress?.(results.succeeded + results.failed, skills.length);
    }

    return results;
  }

  /**
   * Generate embedding for a search query
   */
  async embedQuery(query: string): Promise<number[]> {
    const result = await this.provider.embed(query);
    return result.embedding;
  }

  /**
   * Get provider info
   */
  getProviderInfo(): { name: string; dimensions: number } {
    return {
      name: this.provider.name,
      dimensions: this.provider.dimensions,
    };
  }
}
