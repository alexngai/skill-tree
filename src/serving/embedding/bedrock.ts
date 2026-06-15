/**
 * AWS Bedrock {@link EmbeddingProvider}.
 *
 * Defaults to Amazon Titan Text Embeddings v2 (`amazon.titan-embed-text-v2:0`),
 * which embeds one text per `InvokeModel` call; this provider fans the batch
 * out with bounded concurrency. Cohere embed models (`cohere.embed-*`) are
 * also supported via their native batch API.
 *
 * The `@aws-sdk/client-bedrock-runtime` package is an OPTIONAL dependency,
 * lazily imported on first use. Wrap this in a {@link CachingEmbeddingProvider}
 * so the library is embedded once rather than per task.
 *
 * @packageDocumentation
 */

import type { EmbeddingProvider } from '../types.js';

export interface BedrockEmbeddingConfig {
  /** Bedrock embedding model id. Default: `amazon.titan-embed-text-v2:0`. */
  modelId?: string;
  /** AWS region. Falls back to AWS_REGION / AWS_DEFAULT_REGION. */
  region?: string;
  /** Output dimensions (Titan v2 supports 256/512/1024). Default: 1024. */
  dimensions?: number;
  /** L2-normalize output (Titan v2 option). Default: true. */
  normalize?: boolean;
  /** Max concurrent InvokeModel calls for per-text models (Titan). Default: 8. */
  concurrency?: number;
  /**
   * Low-level invoke seam: given (modelId, requestBody), return the parsed
   * JSON response. Defaults to a lazily-imported Bedrock runtime client.
   * Override for testing or custom auth.
   */
  invoke?: (modelId: string, body: unknown) => Promise<any>;
}

export class BedrockEmbeddingProvider implements EmbeddingProvider {
  private modelId: string;
  private region?: string;
  private dimensions: number;
  private normalize: boolean;
  private concurrency: number;
  private invoke: (modelId: string, body: unknown) => Promise<any>;
  private client: any;

  constructor(config: BedrockEmbeddingConfig = {}) {
    this.modelId = config.modelId ?? 'amazon.titan-embed-text-v2:0';
    this.region = config.region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    this.dimensions = config.dimensions ?? 1024;
    this.normalize = config.normalize ?? true;
    this.concurrency = config.concurrency ?? 8;
    this.invoke = config.invoke ?? ((modelId, body) => this.defaultInvoke(modelId, body));
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    return this.isCohere()
      ? this.embedCohereBatch(texts)
      : this.embedPerText(texts);
  }

  private isCohere(): boolean {
    return this.modelId.startsWith('cohere.');
  }

  /** Titan-style: one InvokeModel per text, fanned out with bounded concurrency. */
  private async embedPerText(texts: string[]): Promise<number[][]> {
    const out: number[][] = new Array(texts.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(this.concurrency, texts.length) }, async () => {
      while (true) {
        const i = next++;
        if (i >= texts.length) break;
        const resp = await this.invoke(this.modelId, {
          inputText: texts[i],
          dimensions: this.dimensions,
          normalize: this.normalize,
        });
        out[i] = this.extractSingle(resp);
      }
    });
    await Promise.all(workers);
    return out;
  }

  /** Cohere embed: a single batch call returning all vectors. */
  private async embedCohereBatch(texts: string[]): Promise<number[][]> {
    const resp = await this.invoke(this.modelId, {
      texts,
      input_type: 'search_query',
    });
    const embeddings = resp?.embeddings;
    if (!Array.isArray(embeddings)) {
      throw new Error('Bedrock Cohere response missing `embeddings` array');
    }
    return embeddings;
  }

  private extractSingle(resp: any): number[] {
    const v = resp?.embedding;
    if (!Array.isArray(v)) {
      throw new Error('Bedrock response missing `embedding` array');
    }
    return v;
  }

  private async defaultInvoke(modelId: string, body: unknown): Promise<any> {
    let mod: any;
    try {
      mod = await import('@aws-sdk/client-bedrock-runtime');
    } catch {
      throw new Error(
        '@aws-sdk/client-bedrock-runtime is not installed. Install it to use ' +
          'BedrockEmbeddingProvider, or pass a custom `invoke`.',
      );
    }
    const { BedrockRuntimeClient, InvokeModelCommand } = mod;
    this.client ??= new BedrockRuntimeClient(this.region ? { region: this.region } : {});
    const res = await this.client.send(
      new InvokeModelCommand({
        modelId,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify(body),
      }),
    );
    return JSON.parse(new TextDecoder().decode(res.body));
  }
}
