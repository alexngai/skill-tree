/**
 * AWS Bedrock {@link RerankProvider} (Cohere Rerank v3.5 by default).
 *
 * Uses the Bedrock `Rerank` API (`@aws-sdk/client-bedrock-agent-runtime`, an
 * OPTIONAL lazily-imported dependency). Documents are truncated to a char cap
 * (Cohere truncates long inputs anyway). Pass a custom `invoke` for testing.
 *
 * @packageDocumentation
 */

import type { RerankProvider, RerankCandidate, RerankResult } from './types.js';

export interface BedrockRerankConfig {
  /** Rerank model id (region-scoped ARN built from this). Default: cohere.rerank-v3-5:0. */
  modelId?: string;
  /** Full model ARN (overrides modelId). */
  modelArn?: string;
  /** AWS region. Falls back to AWS_REGION / AWS_DEFAULT_REGION. */
  region?: string;
  /** Truncate each candidate's text to this many chars before sending. Default: 4000. */
  maxDocChars?: number;
  /** Truncate the query to this many chars. Default: 4000. */
  maxQueryChars?: number;
  /**
   * Low-level seam: given (query, docTexts, topN) return [{index, relevanceScore}].
   * Defaults to a lazily-imported Bedrock agent-runtime client.
   */
  invoke?: (query: string, docs: string[], topN: number) => Promise<{ index: number; relevanceScore: number }[]>;
}

export class BedrockRerankProvider implements RerankProvider {
  private modelId: string;
  private region?: string;
  private modelArn?: string;
  private maxDocChars: number;
  private maxQueryChars: number;
  private invoke: (query: string, docs: string[], topN: number) => Promise<{ index: number; relevanceScore: number }[]>;
  private client: any;

  constructor(config: BedrockRerankConfig = {}) {
    this.modelId = config.modelId ?? 'cohere.rerank-v3-5:0';
    this.region = config.region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    this.modelArn = config.modelArn;
    this.maxDocChars = config.maxDocChars ?? 4000;
    this.maxQueryChars = config.maxQueryChars ?? 4000;
    this.invoke = config.invoke ?? ((q, d, n) => this.defaultInvoke(q, d, n));
  }

  async rerank(query: string, candidates: RerankCandidate[], topN?: number): Promise<RerankResult[]> {
    if (candidates.length === 0) return [];
    const n = topN ?? candidates.length;
    const docs = candidates.map(c => (c.text || '').slice(0, this.maxDocChars));
    const ranked = await this.invoke(query.slice(0, this.maxQueryChars), docs, Math.min(n, candidates.length));
    return ranked.map(r => ({ id: candidates[r.index].id, score: r.relevanceScore }));
  }

  private arn(): string {
    if (this.modelArn) return this.modelArn;
    const region = this.region ?? 'us-east-1';
    return `arn:aws:bedrock:${region}::foundation-model/${this.modelId}`;
  }

  private async defaultInvoke(query: string, docs: string[], topN: number) {
    let mod: any;
    try {
      mod = await import('@aws-sdk/client-bedrock-agent-runtime');
    } catch {
      throw new Error(
        '@aws-sdk/client-bedrock-agent-runtime is not installed. Install it to use ' +
          'BedrockRerankProvider, or pass a custom `invoke`.',
      );
    }
    const { BedrockAgentRuntimeClient, RerankCommand } = mod;
    this.client ??= new BedrockAgentRuntimeClient(this.region ? { region: this.region } : {});
    const res = await this.client.send(new RerankCommand({
      queries: [{ type: 'TEXT', textQuery: { text: query } }],
      sources: docs.map(text => ({
        type: 'INLINE', inlineDocumentSource: { type: 'TEXT', textDocument: { text } },
      })),
      rerankingConfiguration: {
        type: 'BEDROCK_RERANKING_MODEL',
        bedrockRerankingConfiguration: {
          numberOfResults: topN,
          modelConfiguration: { modelArn: this.arn() },
        },
      },
    }));
    return (res.results ?? []).map((r: any) => ({ index: r.index, relevanceScore: r.relevanceScore }));
  }
}
