/**
 * Listwise reranking (Tier 1.5) — a second-stage scorer over the *full skill
 * body* of a shortlist, the SkillRouter/Cohere-rerank pattern.
 *
 * First-stage retrieval (BM25 + dense) is recall-oriented but cheap and shallow
 * (it scores fields/embeddings, not the whole document). A cross-encoder
 * reranker reads the query against each candidate's full text and reorders them,
 * recovering true positives that retrieval ranked at 4..N into the top-K.
 * Measured on SkillsBench: BM25 recall@3 50% → reranked top-20 recall@3 65%.
 *
 * @packageDocumentation
 */

export interface RerankCandidate {
  id: string;
  /** The text the reranker scores against the query (typically the skill body). */
  text: string;
}

export interface RerankResult {
  id: string;
  /** Reranker relevance score (provider-specific scale, higher = better). */
  score: number;
}

/** Reorders a shortlist by query-relevance. Returns results sorted desc by score. */
export interface RerankProvider {
  rerank(query: string, candidates: RerankCandidate[], topN?: number): Promise<RerankResult[]>;
}
