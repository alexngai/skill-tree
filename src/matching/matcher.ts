/**
 * Semantic skill matcher
 * Uses embeddings to find relevant skills for a given context
 */

import type { Skill, StorageAdapter } from '../types.js';
import {
  EmbeddingProvider,
  SimpleHashEmbedding,
  cosineSimilarity,
} from './embeddings.js';

/**
 * Configuration for the semantic matcher
 */
export interface MatcherConfig {
  /** Embedding provider to use */
  embeddingProvider?: EmbeddingProvider;
  /** Minimum similarity threshold (0-1) */
  similarityThreshold?: number;
  /** Maximum number of results to return */
  maxResults?: number;
  /** Cache embeddings in memory */
  cacheEmbeddings?: boolean;
  /** Fields to include in skill embedding */
  embeddingFields?: SkillEmbeddingField[];
}

export type SkillEmbeddingField =
  | 'name'
  | 'description'
  | 'problem'
  | 'solution'
  | 'triggerConditions'
  | 'tags';

/**
 * Match result with similarity score
 */
export interface MatchResult {
  /** The matched skill */
  skill: Skill;
  /** Similarity score (0-1) */
  similarity: number;
  /** Which fields contributed to the match */
  matchedFields?: string[];
}

/**
 * Cached embedding entry
 */
interface EmbeddingCacheEntry {
  skillId: string;
  version: string;
  embedding: number[];
  updatedAt: Date;
}

/**
 * Semantic matcher for finding relevant skills
 */
export class SemanticMatcher {
  private provider: EmbeddingProvider;
  private config: Required<MatcherConfig>;
  private cache = new Map<string, EmbeddingCacheEntry>();

  constructor(config: MatcherConfig = {}) {
    this.provider = config.embeddingProvider || new SimpleHashEmbedding();
    this.config = {
      embeddingProvider: this.provider,
      similarityThreshold: config.similarityThreshold ?? 0.5,
      maxResults: config.maxResults ?? 10,
      cacheEmbeddings: config.cacheEmbeddings ?? true,
      embeddingFields: config.embeddingFields ?? [
        'name',
        'description',
        'problem',
        'triggerConditions',
        'tags',
      ],
    };
  }

  /**
   * Find skills matching a query string
   */
  async findMatches(
    query: string,
    skills: Skill[],
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    const threshold = options?.threshold ?? this.config.similarityThreshold;
    const maxResults = options?.maxResults ?? this.config.maxResults;

    // Get query embedding
    const queryEmbedding = await this.provider.embed(query);

    // Get or compute skill embeddings
    const results: MatchResult[] = [];

    for (const skill of skills) {
      const skillEmbedding = await this.getSkillEmbedding(skill);
      const similarity = cosineSimilarity(queryEmbedding, skillEmbedding);

      if (similarity >= threshold) {
        results.push({
          skill,
          similarity,
          matchedFields: this.identifyMatchedFields(query, skill),
        });
      }
    }

    // Sort by similarity (descending) and limit results
    return results
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, maxResults);
  }

  /**
   * Find skills matching a context (problem description, error message, etc.)
   */
  async findByContext(
    context: MatchContext,
    skills: Skill[],
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    // Build query from context
    const queryParts: string[] = [];

    if (context.problemDescription) {
      queryParts.push(context.problemDescription);
    }
    if (context.errorMessage) {
      queryParts.push(`error: ${context.errorMessage}`);
    }
    if (context.keywords) {
      queryParts.push(context.keywords.join(' '));
    }
    if (context.technologies) {
      queryParts.push(context.technologies.join(' '));
    }
    if (context.codeSnippet) {
      // Extract identifiers from code
      const identifiers = this.extractIdentifiers(context.codeSnippet);
      queryParts.push(identifiers.join(' '));
    }

    const query = queryParts.join(' ');
    return this.findMatches(query, skills, options);
  }

  /**
   * Find skills similar to a given skill
   */
  async findSimilar(
    skill: Skill,
    allSkills: Skill[],
    options?: {
      threshold?: number;
      maxResults?: number;
      excludeSelf?: boolean;
    }
  ): Promise<MatchResult[]> {
    const skillText = this.skillToText(skill);
    const excludeSelf = options?.excludeSelf ?? true;

    const candidates = excludeSelf
      ? allSkills.filter((s) => s.id !== skill.id)
      : allSkills;

    return this.findMatches(skillText, candidates, options);
  }

  /**
   * Find skills that might apply to a trajectory
   */
  async findForTrajectory(
    trajectory: { turns: Array<{ role: string; content?: string }> },
    skills: Skill[],
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    // Extract relevant content from trajectory
    const contextParts: string[] = [];

    for (const turn of trajectory.turns) {
      if (turn.content) {
        // Look for error messages
        const errorMatch = turn.content.match(/error[:\s]+([^\n]+)/i);
        if (errorMatch) {
          contextParts.push(errorMatch[1]);
        }

        // Include user questions/problems
        if (turn.role === 'user') {
          contextParts.push(turn.content.substring(0, 500));
        }
      }
    }

    const query = contextParts.join(' ');
    return this.findMatches(query, skills, options);
  }

  /**
   * Pre-compute and cache embeddings for all skills
   */
  async indexSkills(skills: Skill[]): Promise<void> {
    // Batch compute embeddings for efficiency
    const texts = skills.map((s) => this.skillToText(s));
    const embeddings = await this.provider.embedBatch(texts);

    // Cache the embeddings
    for (let i = 0; i < skills.length; i++) {
      const skill = skills[i];
      const cacheKey = this.getCacheKey(skill);
      this.cache.set(cacheKey, {
        skillId: skill.id,
        version: skill.version,
        embedding: embeddings[i],
        updatedAt: new Date(),
      });
    }
  }

  /**
   * Index skills from a storage adapter
   */
  async indexFromStorage(storage: StorageAdapter): Promise<number> {
    const skills = await storage.listSkills();
    await this.indexSkills(skills);
    return skills.length;
  }

  /**
   * Clear the embedding cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { size: number; skills: string[] } {
    return {
      size: this.cache.size,
      skills: Array.from(this.cache.values()).map((e) => `${e.skillId}@${e.version}`),
    };
  }

  /**
   * Update configuration
   */
  setConfig(config: Partial<MatcherConfig>): void {
    if (config.embeddingProvider) {
      this.provider = config.embeddingProvider;
      this.config.embeddingProvider = config.embeddingProvider;
      this.clearCache(); // Clear cache when provider changes
    }
    if (config.similarityThreshold !== undefined) {
      this.config.similarityThreshold = config.similarityThreshold;
    }
    if (config.maxResults !== undefined) {
      this.config.maxResults = config.maxResults;
    }
    if (config.cacheEmbeddings !== undefined) {
      this.config.cacheEmbeddings = config.cacheEmbeddings;
    }
    if (config.embeddingFields) {
      this.config.embeddingFields = config.embeddingFields;
      this.clearCache(); // Clear cache when fields change
    }
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  /**
   * Get or compute embedding for a skill
   */
  private async getSkillEmbedding(skill: Skill): Promise<number[]> {
    if (this.config.cacheEmbeddings) {
      const cacheKey = this.getCacheKey(skill);
      const cached = this.cache.get(cacheKey);

      if (cached) {
        return cached.embedding;
      }

      const embedding = await this.provider.embed(this.skillToText(skill));
      this.cache.set(cacheKey, {
        skillId: skill.id,
        version: skill.version,
        embedding,
        updatedAt: new Date(),
      });

      return embedding;
    }

    return this.provider.embed(this.skillToText(skill));
  }

  /**
   * Convert skill to text for embedding
   */
  private skillToText(skill: Skill): string {
    const parts: string[] = [];

    for (const field of this.config.embeddingFields) {
      switch (field) {
        case 'name':
          parts.push(skill.name);
          break;
        case 'description':
          parts.push(skill.description);
          break;
        case 'problem':
          parts.push(skill.problem);
          break;
        case 'solution':
          parts.push(skill.solution);
          break;
        case 'triggerConditions':
          parts.push(
            skill.triggerConditions
              .map((t) => `${t.type}: ${t.value}`)
              .join(' ')
          );
          break;
        case 'tags':
          parts.push(skill.tags.join(' '));
          break;
      }
    }

    return parts.filter(Boolean).join(' ');
  }

  /**
   * Get cache key for a skill
   */
  private getCacheKey(skill: Skill): string {
    return `${skill.id}:${skill.version}`;
  }

  /**
   * Identify which fields in the skill matched the query
   */
  private identifyMatchedFields(query: string, skill: Skill): string[] {
    const queryTerms = query.toLowerCase().split(/\s+/);
    const matchedFields: string[] = [];

    const checkField = (fieldName: string, value: string) => {
      const lowerValue = value.toLowerCase();
      if (queryTerms.some((term) => lowerValue.includes(term))) {
        matchedFields.push(fieldName);
      }
    };

    checkField('name', skill.name);
    checkField('description', skill.description);
    checkField('problem', skill.problem);
    checkField('solution', skill.solution);
    checkField('tags', skill.tags.join(' '));
    checkField(
      'triggerConditions',
      skill.triggerConditions.map((t) => t.value).join(' ')
    );

    return matchedFields;
  }

  /**
   * Extract identifiers from code snippet
   */
  private extractIdentifiers(code: string): string[] {
    // Simple identifier extraction - could be enhanced with proper parsing
    const identifiers = code.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
    return [...new Set(identifiers)].filter((id) => id.length > 2);
  }
}

/**
 * Context for finding matching skills
 */
export interface MatchContext {
  /** Description of the problem */
  problemDescription?: string;
  /** Error message encountered */
  errorMessage?: string;
  /** Relevant keywords */
  keywords?: string[];
  /** Technologies/frameworks in use */
  technologies?: string[];
  /** Code snippet for context */
  codeSnippet?: string;
}
