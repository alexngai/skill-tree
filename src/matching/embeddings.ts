/**
 * Embedding provider interfaces and implementations
 */

/**
 * Interface for embedding providers
 */
export interface EmbeddingProvider {
  /** Provider name */
  name: string;

  /** Dimension of the embedding vectors */
  dimensions: number;

  /** Generate embedding for a single text */
  embed(text: string): Promise<number[]>;

  /** Generate embeddings for multiple texts (batch) */
  embedBatch(texts: string[]): Promise<number[][]>;
}

/**
 * Options for embedding providers
 */
export interface EmbeddingProviderOptions {
  /** API key (if required) */
  apiKey?: string;
  /** Model name */
  model?: string;
  /** Base URL for API */
  baseUrl?: string;
  /** Additional options */
  options?: Record<string, unknown>;
}

/**
 * Simple hash-based embedding provider (for testing/development)
 * NOT suitable for production - use a real embedding model
 */
export class SimpleHashEmbedding implements EmbeddingProvider {
  name = 'simple-hash';
  dimensions = 64;

  async embed(text: string): Promise<number[]> {
    return this.hashToVector(text);
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.hashToVector(text));
  }

  private hashToVector(text: string): number[] {
    const normalized = text.toLowerCase().trim();
    const vector: number[] = new Array(this.dimensions).fill(0);

    // Simple character-based hashing
    for (let i = 0; i < normalized.length; i++) {
      const charCode = normalized.charCodeAt(i);
      const idx = (charCode + i) % this.dimensions;
      vector[idx] += Math.sin(charCode * (i + 1)) * 0.1;
    }

    // Word-based features
    const words = normalized.split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const hash = this.simpleHash(word);
      const idx = hash % this.dimensions;
      vector[idx] += 0.5;
    }

    // Normalize to unit vector
    return this.normalize(vector);
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash);
  }

  private normalize(vector: number[]): number[] {
    const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (magnitude === 0) return vector;
    return vector.map((v) => v / magnitude);
  }
}

/**
 * OpenAI embedding provider
 */
export class OpenAIEmbedding implements EmbeddingProvider {
  name = 'openai';
  dimensions = 1536; // text-embedding-3-small default

  private apiKey: string;
  private model: string;
  private baseUrl: string;

  constructor(options: EmbeddingProviderOptions) {
    if (!options.apiKey) {
      throw new Error('OpenAI API key is required');
    }
    this.apiKey = options.apiKey;
    this.model = options.model || 'text-embedding-3-small';
    this.baseUrl = options.baseUrl || 'https://api.openai.com/v1';

    // Update dimensions based on model
    if (this.model === 'text-embedding-3-large') {
      this.dimensions = 3072;
    } else if (this.model === 'text-embedding-ada-002') {
      this.dimensions = 1536;
    }
  }

  async embed(text: string): Promise<number[]> {
    const embeddings = await this.embedBatch([text]);
    if (embeddings.length === 0) {
      throw new Error('OpenAI API returned no embeddings');
    }
    return embeddings[0];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${error}`);
    }

    const data = (await response.json()) as {
      data: Array<{ embedding: number[]; index: number }>;
    };

    // Sort by index to maintain order
    return data.data
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }
}

/**
 * Anthropic/Voyage embedding provider (placeholder)
 */
export class VoyageEmbedding implements EmbeddingProvider {
  name = 'voyage';
  dimensions = 1024;

  private apiKey: string;
  private model: string;

  constructor(options: EmbeddingProviderOptions) {
    if (!options.apiKey) {
      throw new Error('Voyage API key is required');
    }
    this.apiKey = options.apiKey;
    this.model = options.model || 'voyage-2';
  }

  async embed(text: string): Promise<number[]> {
    const embeddings = await this.embedBatch([text]);
    if (embeddings.length === 0) {
      throw new Error('Voyage API returned no embeddings');
    }
    return embeddings[0];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    const response = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Voyage API error: ${error}`);
    }

    const data = (await response.json()) as {
      data: Array<{ embedding: number[] }>;
    };

    return data.data.map((item) => item.embedding);
  }
}

/**
 * Calculate cosine similarity between two vectors
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error('Vectors must have the same length');
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
  if (magnitude === 0) return 0;

  return dotProduct / magnitude;
}

/**
 * Calculate euclidean distance between two vectors
 */
export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error('Vectors must have the same length');
  }

  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }

  return Math.sqrt(sum);
}
