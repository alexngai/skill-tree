/**
 * Hybrid retrieval scoring for skill selection (Tier 1).
 *
 * Replaces the legacy lexical-only Jaccard scorer with a field-weighted
 * **BM25(F)** lexical signal — indexing the skill *body*, not just its
 * name/description — optionally fused with a **dense embedding** signal.
 *
 * Grounded in the 2026 literature:
 *  - "Skills in the Wild" (arXiv 2604.04323): BM25 with field weights
 *    name:10/description:5/content:5 + dense + RRF (k=60) lifts retrieval
 *    recall from ~27% (keyword-only) to ~68%@10.
 *  - SkillRouter (arXiv 2603.22455): the skill *body* carries ~92% of the
 *    discriminative signal; scoring descriptions alone leaves it unused.
 *
 * ### Score calibration
 * Each skill gets an **absolute** `relevanceScore` in [0,1] (a renormalized
 * blend of an absolute lexical sub-score and an absolute dense sub-score).
 * "Absolute" means an irrelevant skill scores ≈0 regardless of the rest of
 * the pool — this is what makes the confidence thresholds (`expandAbove`/
 * `includeAbove`) and the abstain floor (`minConfidence`) meaningful.
 *
 * The `fusion` option only changes the *sort order*:
 *  - `'weighted'` (default): order by the absolute blended score.
 *  - `'rrf'`: order by reciprocal rank fusion of the lexical and dense
 *    rankings (only meaningful when an embedder is present). The reported
 *    `relevanceScore` is still the calibrated absolute blend, so gating
 *    stays well-defined.
 *
 * @packageDocumentation
 */

import type { Skill } from '../types.js';
import type {
  ScoredSkill,
  FieldWeights,
  HybridRetrievalOptions,
} from './types.js';
import { tokenize, tokenizeList } from './term-similarity.js';

/**
 * Default per-field weights (mirrors the "Skills in the Wild" recipe;
 * tags get a small weight, body is indexed).
 */
export const DEFAULT_FIELD_WEIGHTS: FieldWeights = {
  name: 10,
  description: 5,
  body: 5,
  tags: 3,
};

const DEFAULTS = {
  rrfK: 60,
  bm25K1: 1.2,
  bm25B: 0.75,
  bm25Saturation: 8,
  signalWeights: { lexical: 0.5, dense: 0.5 },
};

/** Per-skill field token lists, used to build the BM25(F) document. */
interface FieldDoc {
  id: string;
  /** Weighted term frequency: term → Σ_field weight_field · count_in_field. */
  wtf: Map<string, number>;
  /** Weighted document length (for BM25 length normalization). */
  dl: number;
}

function buildFieldDoc(skill: Skill, fw: FieldWeights): FieldDoc {
  const fields: Array<[number, string[]]> = [
    [fw.name, tokenizeList(skill.name)],
    [fw.description, tokenizeList(skill.description)],
    [fw.body, tokenizeList(skill.instructions ?? '')],
    [fw.tags, skill.tags.flatMap(t => tokenizeList(t))],
  ];
  const wtf = new Map<string, number>();
  let dl = 0;
  for (const [weight, toks] of fields) {
    if (weight <= 0) continue;
    dl += weight * toks.length;
    for (const t of toks) wtf.set(t, (wtf.get(t) ?? 0) + weight);
  }
  return { id: skill.id, wtf, dl };
}

/**
 * Compute raw BM25(F) scores for `query` over `skills`. Field weights are
 * folded into the term frequencies (a standard BM25F simplification), so a
 * name match counts more than a body match. Returns id → raw score (≥0).
 */
export function bm25Scores(
  query: string,
  skills: Skill[],
  fieldWeights: FieldWeights = DEFAULT_FIELD_WEIGHTS,
  k1: number = DEFAULTS.bm25K1,
  b: number = DEFAULTS.bm25B,
): Map<string, number> {
  const scores = new Map<string, number>();
  if (skills.length === 0) return scores;

  const queryTerms = [...tokenize(query)];
  const docs = skills.map(s => buildFieldDoc(s, fieldWeights));
  const N = docs.length;
  const avgdl = docs.reduce((sum, d) => sum + d.dl, 0) / N || 1;

  // Document frequency per query term (a doc "contains" a term if any field does).
  const df = new Map<string, number>();
  for (const t of queryTerms) {
    let count = 0;
    for (const d of docs) if (d.wtf.has(t)) count++;
    df.set(t, count);
  }

  for (const d of docs) {
    let score = 0;
    for (const t of queryTerms) {
      const f = d.wtf.get(t);
      if (!f) continue;
      const n = df.get(t)!;
      // Robertson/Sparck-Jones IDF (always ≥0 here).
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      const denom = f + k1 * (1 - b + b * (d.dl / avgdl));
      score += idf * ((f * (k1 + 1)) / (denom || 1));
    }
    scores.set(d.id, score);
  }
  return scores;
}

/** Cosine similarity of two equal-length numeric vectors (0 if degenerate). */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Reciprocal Rank Fusion. Each ranking is an ordered list of ids (best
 * first). Returns id → fused score = Σ_rankings 1/(k + rank), rank 1-based.
 * Items absent from a ranking simply contribute nothing from it.
 */
export function reciprocalRankFusion(
  rankings: string[][],
  k: number = DEFAULTS.rrfK,
): Map<string, number> {
  const fused = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, idx) => {
      fused.set(id, (fused.get(id) ?? 0) + 1 / (k + idx + 1));
    });
  }
  return fused;
}

/** Concatenated skill text used for dense embedding (includes the body). */
function skillEmbedText(skill: Skill): string {
  return [
    skill.name,
    skill.description,
    skill.tags.join(' '),
    skill.instructions ?? '',
  ].join('\n');
}

/** id-list sorted by a score map, descending. */
function rankByScore(scores: Map<string, number>): string[] {
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
}

/**
 * Score skills against a task/query with hybrid retrieval, returning
 * `ScoredSkill[]` sorted by descending relevance. `relevanceScore` is an
 * absolute, calibrated value in [0,1] suitable for confidence thresholds
 * and the abstain floor.
 *
 * Degrades gracefully: with no embedder (or if embedding throws), it
 * returns a pure field-weighted BM25 ranking — still a strict upgrade over
 * the legacy Jaccard scorer because it indexes the skill body.
 */
export async function scoreSkillsHybrid(
  query: string,
  skills: Skill[],
  options: HybridRetrievalOptions = {},
): Promise<ScoredSkill[]> {
  if (skills.length === 0) return [];

  const fieldWeights = options.fieldWeights ?? DEFAULT_FIELD_WEIGHTS;
  const sat = options.bm25Saturation ?? DEFAULTS.bm25Saturation;

  // --- Lexical signal: BM25 → absolute [0,1] via saturation ---
  const raw = bm25Scores(
    query,
    skills,
    fieldWeights,
    options.bm25K1 ?? DEFAULTS.bm25K1,
    options.bm25B ?? DEFAULTS.bm25B,
  );
  const lexAbs = new Map<string, number>();
  for (const s of skills) {
    const r = raw.get(s.id) ?? 0;
    lexAbs.set(s.id, r / (r + sat));
  }

  // --- Dense signal (optional): cosine → absolute [0,1] ---
  let denseAbs: Map<string, number> | null = null;
  if (options.embedder) {
    try {
      const vectors = await options.embedder.embed([
        query,
        ...skills.map(skillEmbedText),
      ]);
      const queryVec = vectors[0];
      if (queryVec && vectors.length === skills.length + 1) {
        denseAbs = new Map();
        skills.forEach((s, i) => {
          denseAbs!.set(s.id, Math.max(0, cosineSimilarity(queryVec, vectors[i + 1])));
        });
      }
    } catch {
      // Embedding failed — fall back to lexical-only ranking.
      denseAbs = null;
    }
  }

  // --- Absolute relevance score ---
  // When a *trained* utility scorer is supplied (T2.1), it produces the score
  // — ranking by learned "does this help?" rather than similarity. Otherwise
  // fall back to the renormalized lexical/dense blend.
  const sw = options.signalWeights ?? DEFAULTS.signalWeights;
  const wLex = sw.lexical;
  const wDense = denseAbs ? sw.dense : 0;
  const wSum = wLex + wDense || 1;
  const useUtility = !!options.utilityScorer?.trained;

  const scored: ScoredSkill[] = skills.map(s => {
    const l = lexAbs.get(s.id) ?? 0;
    const d = denseAbs?.get(s.id) ?? 0;
    const relevanceScore = useUtility
      ? options.utilityScorer!.score({ skillId: s.id, lexAbs: l, denseAbs: d })
      : (wLex * l + wDense * d) / wSum;
    return { skill: s, relevanceScore };
  });

  // --- Ordering ---
  if (!useUtility && (options.fusion ?? 'weighted') === 'rrf' && denseAbs) {
    const rrf = reciprocalRankFusion(
      [rankByScore(lexAbs), rankByScore(denseAbs)],
      options.rrfK ?? DEFAULTS.rrfK,
    );
    scored.sort(
      (a, b) =>
        (rrf.get(b.skill.id) ?? 0) - (rrf.get(a.skill.id) ?? 0) ||
        b.relevanceScore - a.relevanceScore,
    );
  } else {
    scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
  }

  // --- Listwise rerank (Tier 1.5, optional) ---
  // A cross-encoder reranker reads the query against each candidate's full body
  // and reorders the shortlist. We reassign the head's (already descending)
  // fused scores to the reranked items *in rerank order*, so the reranker drives
  // ordering while the confidence gate / abstain floor keep their calibration.
  if (options.reranker) {
    const topN = options.rerankTopN ?? 20;
    const head = scored.slice(0, topN);
    if (head.length > 1) {
      const ranked = await options.reranker.rerank(
        query,
        head.map(h => ({
          id: h.skill.id,
          text: `${h.skill.name}\n${h.skill.description}\n${h.skill.instructions ?? ''}`,
        })),
      );
      const byId = new Map(head.map(h => [h.skill.id, h.skill]));
      const fusedDesc = head.map(h => h.relevanceScore); // descending
      const reordered: ScoredSkill[] = ranked
        .filter(r => byId.has(r.id))
        .map((r, i) => ({ skill: byId.get(r.id)!, relevanceScore: fusedDesc[i] ?? 0 }));
      const headIds = new Set(reordered.map(s => s.skill.id));
      const tail = scored.filter(s => !headIds.has(s.skill.id));
      return [...reordered, ...tail];
    }
  }

  return scored;
}
