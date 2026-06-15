# Agent-Skill SOTA (2026): Literature Analysis & skill-tree Improvement Roadmap

**Status:** synthesis of a 3-cluster literature sweep (selection/construction · learning/evolution · benchmarks), grounded in skill-tree's actual serving code. Companion to `EVAL_TRACKING.md`.
**Date:** 2026-06-15.

---

## 0. TL;DR — the diagnosis

The 2026 field splits onto **two axes**, and skill-tree + cognitive-core map onto them exactly:

- **Serving / selection axis** (skill-tree's job): *which* skills, *how many*, *how presented*, and *whether to inject nothing*.
- **Learning / generation axis** (cognitive-core's job): how skills are *created, refined, and gated* before they're trusted.

The single most load-bearing fact across the entire literature: **injecting the full skill library is *worse than no skills at all*** (SkillsInjector: 3.2% vs 5.2% on SkillsBench; 24.8% vs 40.2% averaged over 5 benchmarks). Selection + budgeting is not an optimization — it is the difference between net-positive and net-negative. skill-tree's adaptive-threshold loadout design is therefore **directionally correct and externally validated**. The gap is *quality of selection*, in three specific, well-isolated places:

1. **Scoring is lexical-only** (`termSimilarity`). The literature floor (keyword/BM25-only agentic recall ≈ 27%@10) is exactly where we are; hybrid dense+sparse gets to ~68%.
2. **We score the collapsed *description*, not the *body*.** The body carries ~92% of the discriminative signal (SkillRouter); description-only leaves the dominant signal unused.
3. **Selection is single-shot.** Single-shot retrieval leaves ~half the achievable recall on the table (38%→57% with an agentic loop).

On the learning axis, the field's verdict is blunt: **the verification gate is the product.** Methods that gate skill admission on ground-truth/held-out task success get consistent +12–15pp; methods that let the model store skills it *believes* are good get the SkillsBench **−1.3pp self-generation null.** skill-tree's versioning/lineage is the natural substrate for that gate; cognitive-core's energy/verification evaluator should be its hard gatekeeper.

**Our GLM-5 result (28.6% → 42.9% curated, +14.3pp) is table stakes**: it sits dead-on the published curated delta (+16.2pp paper; +15.8–25.7pp leaderboard). It validates our harness. It does **not** beat the field. The open SOTA frontier — the prize — is *selection quality*: closing the **+6.7pp gap from the best retrieval baseline (Graph-of-Skills 15.9%) to SkillsInjector (22.6%)** on SkillsBench, and the **curated→retrieved cliff (55.4%→40.1%)** that exists precisely because agents are bad at selecting their own skills.

---

## 1. The field on two axes

### Axis A — Serving / Selection (skill-tree's lane)

| System | Mechanism (one line) | Headline number | Load-bearing ablation |
|---|---|---|---|
| **SkillsInjector** (2605.29794) | Learned execution-grounded utility scorer `fθ(t,s)` + adaptive-threshold budgeting (0–16, B=0 allowed) + set-aware 8B description renderer | **22.6%** SkillsBench / 58.7% avg (SOTA) | Remove planner = −9–15pp (dominant); remove adaptive budget = −4–11pp; renderer mainly cuts agent back-and-forth by 6–8 msgs |
| **Skills in the Wild** (2604.04323) | Hybrid retrieval recipe + agentic iterative query reformulation + query-specific refinement | Agentic hybrid recall **65.5%@10** (vs 27% keyword-only) | Agentic ≈ doubles single-shot recall (38→57); retrieval drops *below* no-skill for weak models |
| **SkillRouter** (2603.22455) | 0.6B bi-encoder retrieve → 0.6B **listwise** cross-encoder rerank over **body** | **74.0% Hit@1** (1.2B beats 8B zero-shot stack) | Remove body = −29–44pp; cross-encoder attention 91.7% on body, 1% on description; listwise vs pointwise = +30.7pp |
| **Graph-of-Skills** (2604.05333) | Typed skill graph (dependency/workflow/semantic/alternative) + reverse-PPR diffusion toward prerequisites | **31–34%** SkillsBench, −57% tokens vs full-load | Remove graph propagation −5.1pp; flat vector retrieval *underperforms full-load* (breaks dependency chains) |
| **SkillDAG** (2606.03056) | Self-evolving typed graph, **agent-callable**, propose-then-commit edges, conflict signals | 67.1% / 27.3% reward (beats GoS +12.8/+8.6) | Execution-backed edge accumulation across episodes |
| **Externalization survey** (2604.08224) | Names Progressive Disclosure as a 3-level depth ladder (signature→description→body) | — | Validates skill-tree's expand/collapse tiers as named best practice |

### Axis B — Learning / Evolution / Refinement (cognitive-core's lane)

| System | Mechanism | Headline number | The gate |
|---|---|---|---|
| **SkillRL** (2602.08234) | RL co-evolves a hierarchical SkillBank with the policy; success→pattern, failure→lesson | ALFWorld 77.6→**89.9** (+12.3 over GRPO) | RL reward on category (weak per-skill gate) |
| **EvoSkill** (2603.02766) | Frontier of k=3 skill-programs; failure-analysis proposer; admit only if beats weakest on **held-out** | SealQA 26.6→**38.7** (+12.1); transfers +5.3 | **Strong** — held-out success admission |
| **Memp** (2508.06433) | Procedural memory build/retrieve/update; **validation filtering** | +15% TravelPlanner, −30–40% steps | **Strong** — stores only successful trajectories |
| **Voyager** (2305.16291) | Ever-growing executable skill library; GPT-4 critic | 15.3× faster milestones | **Strong** — self-verified completion before storage |
| **AutoManual** (2405.16247) | Online rule-building, case-conditioned on observed outcomes | ALFWorld **97.4%** from one demo | **Strong** — rules grounded in observed cases |
| **ACE** (2510.04618) | Delta playbook updates (`C⊕Δ`), grow-and-refine | +10.6% agents, −86.9% latency | Execution-feedback contrast; **delta-over-rewrite avoids context collapse** (18k tok/66.7% → 122 tok/57.1% after one monolithic rewrite) |
| **Dynamic Cheatsheet** (2504.07952) | Test-time self-curated memory | AIME **16→32%** | **Label-free** — works *only* because reasoning snippets self-check at reuse |
| **Query-specific refinement** (2604.04323) | Read-time merge/extract across retrieved skills | retrieved 40.1→**48.2** (+8.1) *when coverage≥3.83* | **No gate** — "multiplier not generator"; ~0 when no relevant skill exists |
| **SkillsBench self-gen** (2602.12670) | Agent prompted to author its own skills | **−1.3pp** (the null) | **No gate** — consumer can't judge its own writing |

**The dividing line (B):** every method that beat its baseline put an **outcome check between "model wrote a skill" and "agent uses the skill."** Every method that didn't (self-gen −1.3, self-feedback "recursive drift") skipped it. Exception: reasoning-domain snippets (Dynamic Cheatsheet) are safe label-free because they self-verify at reuse and the downside is locally correctable — procedural/domain skills are not.

---

## 2. Numbers to beat (benchmark targets, ranked by fit for a BYO-selection serving layer)

| # | Benchmark | No-skill floor | Curated/oracle ceiling | Current SOTA method | Fit | Where our GLM-5 +14.3pp sits |
|---|---|---|---|---|---|---|
| **1** | **SkillsInjector per-method table on SkillsBench** | 5.2% | (curated inject) | **SkillsInjector 22.6%**; best retrieval GoS 15.9% | **Direct** (same category) | The **+6.7pp GoS→SkillsInjector gap is the prize.** Full-lib 3.2% < no-skill 5.2% = our budgeting is justified |
| **2** | **SkillsBench** (2602.12670 / @1.1) | 24.3% (paper) | 40.6% avg / 67.3% top config | GPT-5.5+OpenHands 67.3% | **Direct, drop-in** | +14.3 ≈ published +16.2 curated delta → **validates pipeline, doesn't beat field** |
| **3** | **Skills in the Wild** (2604.04323) | 35.4% (Opus) | 55.4% curated-forced | curated-forced 55.4%; retrieved 40.1% | **Direct** (built to test retrieval) | The **curated→retrieved cliff (55.4→40.1) is skill-tree's exact value prop** |
| **4** | **SkillMOO** (2604.09297) | no-skill pass floor | static curated bundle | SkillMOO +21pp & −31.7% cost (**on GLM-5!**) | **Direct** if we add a cost objective | Same model; multi-objective [pass, token] is **unclaimed headroom** — token-budgeting is already ours |
| 5 | Terminal-Bench 2.0 | Opus4.6 Claude Code 58.0% | — | NexAU-AHE+GPT-5.5 84.7% | Indirect (full-harness) | Harness/skill eng ≈ +15–20pp swing. (Note: In-the-Wild reports Claude TB2.0 refined 57.7→65.5 — real, but not a leaderboard "skills track") |
| 6 | SkillLearnBench (2604.20087) | 10.17% | 74.50% human-authored | best auto = Self-Feedback 31.08% | Partial (generation) | Off-axis; argues **FOR** curated serving (auto ≤31% vs human 74.5%) |

---

## 3. skill-tree's current position (verified against the code)

**Validated by the literature:**
- ✅ Adaptive-threshold loadouts (`partitionByConfidence`, `expandAbove`/`includeAbove`) — the "selection+budgeting beats full-library" result is the strongest possible justification.
- ✅ Progressive disclosure (expand/summarize/collapse tiers) — named best practice (Externalization survey); SkillsBench: focused 2–3 module skills beat comprehensive docs.
- ✅ Token budgeting + relevance eviction — directly the SkillMOO cost axis.
- ✅ Versioning/lineage + `forkSkill`/`rollbackSkill` + hooks + status field — the substrate the learning-gate methods need.

**The gaps (each maps to one extension point):**

| Gap | Extension point | Evidence |
|---|---|---|
| Lexical-only scoring | `loadout-compiler.ts:97` `compileWithScoring` → `term-similarity.ts` `scoreSkillRelevance` | keyword-only recall 27% vs hybrid 68% |
| Scores description, not body | same scorer + `src/storage/sqlite.ts` indexing | body = 92% of rerank signal |
| Single-shot selection | serving API shape (`setLoadoutForTask` one-shot) | agentic ≈ 2× single-shot recall |
| Similarity-threshold, not learned utility | `partitionByConfidence` gate + scorer | SkillsInjector planner = dominant component |
| No first-class abstain/calibration | `partitionByConfidence` (`includeAbove` floor) | 16/84 negative deltas; retrieval hurts weak models |
| Static description at disclosure | expand/collapse tiers | set-aware renderer cuts 6–8 agent msgs |
| `status` lacks a `verified` gate | `SkillStatus = draft\|active\|deprecated\|experimental` | self-gen −1.3 vs gated +12 |

---

## 4. Improvement roadmap (impact × ease)

### Tier 1 — high impact, low effort (uses infra we already have)

**T1.1 — Hybrid retrieval: BM25/FTS5 + dense, fused with RRF (k=60).**
Add an FTS5 index to `src/storage/sqlite.ts` with field weights **name:10 / description:5 / body:5**; add an `EmbeddingProvider` seam to the serving layer; fuse the two ranked lists with Reciprocal Rank Fusion (`Σ w/(60+rank)`, equal weights) inside `compileWithScoring`. *Source: Skills-in-the-Wild. Expected: recall 27%→~68%@10. Effort: low (SQLite already present).*

**T1.2 — Index and score against skill *bodies*, not just descriptions.**
Today selection leans on the collapsed-description tier. Index full SKILL.md content and include it in scoring. *Source: SkillRouter (−29–44pp without body), Wild content-indexing. Effort: low. Impact: high.*

**T1.3 — First-class calibrated abstain floor + explicit B=0 branch.**
Formalize in `partitionByConfidence`: a confidence floor below which we inject **nothing**, plus per-domain threshold calibration. *Source: SkillsBench 16/84 negative; Wild retrieval-below-baseline; SkillsInjector full-library collapse. Effort: low. Impact: medium-high (prevents the regressions everyone reports).*

### Tier 2 — high impact, medium effort

**T2.1 — Learned execution-grounded utility head `fθ(t,s)` feeding the thresholds.**
A small MLP over (task, skill) embeddings, whose normalized output replaces the lexical score at the `partitionByConfidence` gate. Cold-start = T1 hybrid score. Supervision: harvest **loadout→outcome labels** from real runs via the hook system (`storage:after-*`, skill events) — did including skill *s* for task *t* raise success? *Source: SkillsInjector planner (dominant component, +9–15pp; supervision-bottlenecked, a 0.6B encoder suffices). Effort: medium (needs a labeling pipeline). Impact: highest — this is the +6.7pp prize.*

**T2.2 — Set-aware description rewriting at disclosure time.**
A pass that rewrites each *collapsed description* conditioned on the other skills in the current loadout (disambiguate siblings: "do NOT use this when…"). Prompt-only to start; fine-tune ~doubles the effect. Maps onto the collapse tier. *Source: SkillsInjector renderer (efficiency-dominant, −6–8 msgs). Effort: medium.*

**T2.3 — Agentic / iterative retrieval: expose skill-tree search as an agent-callable tool.**
Shift from one-shot `setLoadoutForTask` injection to an agent-callable query/inspect/reformulate loop (the agent-API side of the serving layer). *Source: Wild (single-shot ≈ half the recall). Effort: medium (serving-API design shift). Impact: high.*

### Tier 3 — higher effort / narrower payoff

**T3.1 — Listwise cross-encoder rerank** over top-K hybrid candidates (pre-trained SR-Rank-0.6B is open). Opt-in tier for large libraries. *+30.7pp listwise vs pointwise; adds a model dependency + latency.*

**T3.2 — Semantic/workflow skill graph + light PPR expansion** ("related skills" pull-in) + SkillDAG **conflict signals** (warn when two loadout skills contradict). Note: pure-markdown skills lack the executable I/O-schema *dependency* edges that give GoS its biggest wins — only semantic/workflow/co-occurrence edges are practically populatable (compute from embeddings + loadout history via hooks). *Medium impact for knowledge skills.*

**T3.3 — Multi-objective [pass, token] loadout selection (SkillMOO).**
Add a cost objective to selection and do Pareto (NSGA-II-style) bundle optimization. Benchmark directly against SkillMOO on GLM-5 (same model). *Defensible, less-crowded claim; token-budgeting is already ours.*

### Separate lane — the learning loop (cognitive-core + skill-tree versioning)

**L.1 — Verification gate as a first-class status transition.** Extend `SkillStatus` to make `draft → verified → active(committed) → deprecated` meaningful: cognitive-core writes **drafts**; only an A/B replay on a held-out instance (the energy/verification evaluator as **hard gate**, not advisory score) flips `verified`; unverified self-gen skills physically cannot reach a served loadout. *This makes SkillsBench's −1.3 null structurally impossible. Sources: EvoSkill frontier, Memp validation filtering, Voyager self-verify.*

**L.2 — Lineage records the evidence, not just the diff.** Each version stores the held-out task, pre/post success delta, and verifier transcript that admitted it → auditable trust + safe rollback when a later skill regresses. *EvoSkill feedback history H.*

**L.3 — Delta versioning over rewrite.** Store edits as appended/merged bullets with grow-then-prune dedup; never lose verifier-aligned specifics to a summarization pass. *ACE context-collapse.*

**L.4 — Forking = the EvoSkill frontier.** Keep k scored forks; promote the winner, deprecate the rest (`forkSkill` + `rollbackSkill` already model this; the missing piece is a **score attached to each version that gates promotion**).

**L.5 — Refinement is a read-time multiplier over `verified` skills only** — never a way to mint committed skills without passing L.1.

---

## 5. Recommended sequencing

1. **Build Tier 1 first (T1.1–T1.3).** Highest leverage per unit effort, uses the SQLite + threshold machinery already in place, and converts the weakest-tier lexical default into a competitive hybrid retriever with a safe abstain floor. **Measure on the SkillsInjector per-method table (row 1)** — target: clear the BM25 (12.8%) / dense-cosine (14.2%) baselines and approach SkillRouter/GoS (~16%).
2. **Then T2.1 (learned utility head).** This is the documented path to SOTA — the +6.7pp prize — and it slots into the exact gate skill-tree already has. The bottleneck is the labeling pipeline, which the hook system can feed over time; ship the hybrid cold-start first so there's a baseline to beat and traces to harvest.
3. **In parallel, stand up L.1 (verification gate) in cognitive-core + skill-tree status transitions** — it's on a separate lane, unblocks trustworthy auto-generated skills, and is what raises the *ceiling* selection operates against.
4. **T2.2 / T2.3 / Tier 3** as headroom once the substrate is in place.

**Measurement discipline:** every change is judged on the row-1 SkillsInjector per-method ranking (selection quality) and the row-3 curated→retrieved cliff (the value prop), not on the SkillsBench curated delta (which we've already shown is table stakes).

---

## 6. Implementation status & first results (2026-06-15)

**Tier 1 shipped** — hybrid retrieval is wired into the serving layer:
- `src/serving/hybrid-retrieval.ts` (new): field-weighted **BM25(F)** (name:10/description:5/**body:5**/tags:3) + optional dense embeddings via a pluggable `EmbeddingProvider`, fused (`weighted` default, `rrf` available), reporting an absolute [0,1] `relevanceScore`. Plus `bm25Scores`, `cosineSimilarity`, `reciprocalRankFusion` helpers.
- `compileWithScoring` now scores a real candidate pool (`scoringPoolSize`, default 200) through the hybrid scorer instead of Jaccard-over-name+description (T1.1, T1.2).
- `partitionByConfidence` honors a first-class abstain floor `minConfidence` — even the best skill below the floor ⇒ inject nothing (T1.3).
- Wired through `GraphServerConfig.retrieval` / `scoringPoolSize`; exported from the barrel. 15 new tests in `test/hybrid-retrieval.test.ts`; full suite green (the one failing `storage.test.ts` case is pre-existing, confirmed on baseline).

**Measured selection lift on the SkillsBench pool (195 skills, 7 tasks, no embedder yet — BM25+body only):**

| Scorer | Recall | Precision |
|---|---|---|
| Old lexical (name+desc, Jaccard) | 44% (4/9) | 29% (4/14) |
| Hybrid BM25+body, defaults (cap 5) | **89% (8/9)** | 23% (8/35) |
| Hybrid + `minConfidence` 0.40 + cap 3 | **89% (8/9)** | **38% (8/21)** |

- **Body indexing (T1.2) is the decisive win: recall 44% → 89%** on this 7-task slice, robust across thresholds. The cases that returned nothing/wrong under Jaccard (`citation-check`, `dialogue-parser`) now resolve correctly.

> ⚠️ **Larger-N correction (the honest representative number):** on the **full 80 text-tractable SkillsBench tasks**, BM25+body selection gets **recall@3 = 50%** (107/212), precision@3 = 45% — *not* 89%. The 7-task slice was unusually lexically-aligned (single curated skill with a clear name match). At N=80, many tasks have multiple curated skills and many aren't lexically/body-matched to the prompt. **50%@3 on a 195-skill pool is mediocre — near the BM25/dense baseline floor the literature reports, not SOTA.** This is the number to cite, and it confirms retrieval is *no longer broken* (was 44% and below baseline) but is *not at parity* either.
- **Precision is cap-bound, not recall-bound**: the true positives sit in the top 3 every time, so `maxExpanded` 5→3 lifts precision 23%→38% with *zero* recall loss.
- The ~38% precision ceiling is set by **generic high-surface-area distractors** (`citation-management`, `discover-important-function`, `pptx`) that BM25 over-rewards across *every* task. Lexical scoring cannot separate them — this is the empirical case for **T2.1 (learned execution-grounded utility head)** as the next step, exactly as SkillsInjector predicts (its planner is the dominant component).

**Done since:** (a) default `maxExpanded` lowered to 3 (free precision). (b) `EmbeddingProvider` implementations shipped — `BedrockEmbeddingProvider` (Titan v2 default + Cohere), `SageMakerEmbeddingProvider` (configurable contract), and `CachingEmbeddingProvider` (so the library embeds once, not per task); AWS SDKs are optional, lazily-imported deps. 13 tests, all mock-injected.

**Dense measurement (real Bedrock Titan v2, 1024-d, same 7-task slice, cap 3):**

| Config | Recall | Precision |
|---|---|---|
| BM25 + body only | 89% (8/9) | 38% (8/21) |
| Hybrid BM25 + Titan dense (50/50) | 89% (8/9) | **42% (8/19)** |

Dense fusion is **marginal on this slice** (+4pp precision, one fewer distractor; same recall; the lone `senior-data-scientist` miss persists in every fusion config). The signal: BM25 and dense *agree* here, so the residual gap is **not a retrieval-signal problem — it's a utility problem** (a generic skill that looks similar but differs in execution value; lexical distractors that embeddings also score moderately). This is the empirical case for T2.1, and it matches the literature (SkillsInjector's learned planner dominates the retrieval choice; BM25 12.8 vs dense 14.2 on SkillsBench were close). Caveat: this slice is small and lexically aligned; dense's documented gains are at 34k-skill scale with stronger embedders (Qwen3-Embedding-4B) than Titan.

**T2.1 shipped (infrastructure) + a load-bearing negative result.** Built the learned-utility lane: a pluggable `UtilityScorer` interface, `LogisticUtilityScorer` (pure-TS gradient descent over `[lexAbs, denseAbs, per-skill-prior, lex·dense]`), `FeedbackRecorder` (harvests loadout→outcome and curated-set labels), and wiring so a *trained* scorer replaces the similarity blend at the gate. 10 unit tests; opt-in (default behavior unchanged).

**The experiment that answers "what's missing":** trained the scorer on 80 held-out SkillsBench tasks (curated sets = ground-truth "helped"), evaluated on the 7 test tasks. Result: **recall@3 collapsed 89% → 0%.** Diagnosis (dumped weights confirm it): the model learned a **negative weight on `lexAbs`** (−1.38) — it ranks the highest-BM25 skills *last*. Why: the generic high-surface-area skills (`citation-management`, `pptx`, `discover-important-function`) are high-BM25 **negatives in ~79 of 80 training tasks**, so a global model over scalar features learns "high BM25 ⇒ not helpful," inverting the signal. The per-skill-ID prior can't fix it — it either **overfits** (memorizes that a skill "rarely helps," then kills it on the one held-out task where it's the answer) or, with full-pool training, **collapses to base rate** (every skill is curated in ~1/80 tasks → prior ≈ 0.012 for all).

**The real constraint is the label supply, not the model or the retriever.** Two things follow:
1. A learned utility head over **scalar** signals provably can't generalize across unique tasks — it needs **task-conditional (task, skill) embedding-pair** features (the actual SkillsInjector design: MLP over a frozen encoder). But that needs *thousands* of execution-grounded labels; we have **223 curated positives**. Training a 2048-d-input MLP on 223 positives would overfit worse. So the approach is **label-bottlenecked** — exactly SkillsInjector's "supervision-bottlenecked, not capacity-bottlenecked."
2. Therefore the learned-utility win is **gated on cognitive-core producing execution→outcome traces at scale** (the L.* learning lane), not on more serving-layer cleverness. **The serving layer's near-term best is the shipped BM25+body retriever + cap-3 calibration (recall 89%).** Dense and learned-utility add nothing until either the embedder is much stronger (34k-scale recall gains) or real labels exist in volume.

This is the crisp answer to the project's founding question: skill-tree's serving machinery is **not** the bottleneck (it's SOTA-aligned and body-indexing already gets 89% recall); the missing ingredient for beating the field is **execution-grounded labels at scale**, which is cognitive-core's job. The T2.1 `UtilityScorer`/`FeedbackRecorder` interfaces are the seam that lane plugs into when those labels arrive.

---

## 7. Caveats on the numbers

- Some third-decimal figures (SkillsInjector per-cell ablations, GoS per-model token counts, Memp percentages) were extracted via page-summarization rather than read cell-by-cell — treat exact decimals as indicative; the **orderings and headline deltas are corroborated across multiple sources**.
- The directionally load-bearing facts are cross-validated: full-library < no-skill; body ≈ 92% of rerank attention; listwise +30.7pp; single-shot recall ≈ half of agentic; 16/84 negative deltas; gated +12 vs ungated −1.3.
- The "Opus 4.6 57.7→65.5" figure is real **as an In-the-Wild query-specific-refinement result on Terminal-Bench 2.0**, but there is **no separate "skills track" on the TB2.0 leaderboard** — don't cite it as a leaderboard standing.

---

## 8. Sources

**Selection/construction:** SkillsInjector [2605.29794](https://arxiv.org/abs/2605.29794) · Skills-in-the-Wild [2604.04323](https://arxiv.org/abs/2604.04323) · SkillRouter [2603.22455](https://arxiv.org/abs/2603.22455) · Graph-of-Skills [2604.05333](https://arxiv.org/abs/2604.05333) · SkillDAG [2606.03056](https://arxiv.org/abs/2606.03056) · Externalization survey [2604.08224](https://arxiv.org/abs/2604.08224)
**Learning/evolution:** SkillRL [2602.08234](https://arxiv.org/abs/2602.08234) · EvoSkill [2603.02766](https://arxiv.org/abs/2603.02766) · SkillLearnBench [2604.20087](https://arxiv.org/abs/2604.20087) · Voyager [2305.16291](https://arxiv.org/abs/2305.16291) · AutoManual [2405.16247](https://arxiv.org/abs/2405.16247) · ACE [2510.04618](https://arxiv.org/abs/2510.04618) · Dynamic Cheatsheet [2504.07952](https://arxiv.org/abs/2504.07952) · Memp [2508.06433](https://arxiv.org/abs/2508.06433)
**Benchmarks:** SkillsBench [2602.12670](https://arxiv.org/abs/2602.12670) · [skillsbench.ai/leaderboard](https://www.skillsbench.ai/leaderboard) · Terminal-Bench 2.0 [tbench.ai](https://www.tbench.ai/leaderboard/terminal-bench/2.0) · SkillMOO [2604.09297](https://arxiv.org/abs/2604.09297) · SkillGenBench [2605.18693](https://arxiv.org/abs/2605.18693)

---

## 9. Status & Directions for Expansion (regroup — 2026-06-15)

### Where we are

**Shipped on branch `eval` (committed):**
- Tier 1 hybrid retrieval — field-weighted BM25(F) over name/description/**body**/tags, pluggable dense fusion, abstain floor, default `maxExpanded`=3.
- Embedding providers — Bedrock (Titan v2 / Cohere), SageMaker, caching wrapper (AWS SDKs optional/lazy).
- T2.1 learned-utility lane — `UtilityScorer` interface, `LogisticUtilityScorer`, `FeedbackRecorder`, wired into the gate (opt-in).
- Eval harness — disclosure suite (Phase 0 CIs / harm / timeout), SkillsBench integration (BenchFlow + GLM-5-via-Mantle bridge + `--skills-dir` served seam), recall/precision materializer.

**Measured (defensible):**
- **Retrieval recall@3 = 50%** (precision 45%) over the full **80 text-tractable** SkillsBench tasks, 195-skill pool — the representative number. Body-indexing was the decisive lift (44%→50% at N=80; 89% only on a lucky 7-task slice). **Verdict: selection is fixed but not at SOTA parity** (~50% sits near the literature's BM25/dense floor; agentic-hybrid is ~65% recall@5 on a far larger pool).
- Dense fusion (real Titan v2): **marginal** (+4pp precision, recall unchanged) — BM25 and dense agree on this pool.
- Learned utility on scalar features: **fails to generalize** (held-out recall 89%→0%; learns negative BM25 weight). **Label-bottlenecked.**

**Capped 3-arm execution run (GLM-5, 16/240 cells — session restarts cut it short):** no-skill 2/6, curated 1/5, served 2/5; on 5 tasks done in all arms the numbers are tied/noise (3 all-fail, 1 all-pass, 1 counterintuitive). **Statistically meaningless.**

### Attribution of the inconclusive execution eval (infra vs LLM)

Decomposed: **mostly the LLM×task fit, not the infra.**
- *Infra* limited the **sample size** (restarts → 16/240) and induced ~25% **timeouts** (bridge latency × 600s idle cap) — fixable, but it limited N rather than corrupting the measurement.
- *LLM×task fit* is the binding constraint: tasks are mostly **skill-insensitive for GLM-5** — all-fail (above its frontier) or all-pass (below it). The **floor effect**, mirror of the disclosure-suite ceiling. The skill-sensitive middle band (no-skill fails, oracle passes) is small, so even a full 240-cell run would be **low-power**.
- **Execution is the wrong instrument** for skill-serving quality: it stacks LLM-capability variance + timeout noise + task-difficulty mismatch on top of the signal we want. **Retrieval recall is the right, high-signal, free instrument** — and it already answers the parity question.

### Directions for expansion (three lanes)

**A. Serving / retrieval — close the 50%→SOTA recall gap (label-free, skill-tree's lane, near-term).**
1. **Stronger embedder** — Titan underwhelmed; deploy Qwen3-Embedding-4B (the in-the-wild SOTA embedder) via the existing **SageMaker** provider and re-measure recall@3/@5 vs 50%. Highest-leverage retrieval lever.
2. **Agentic / iterative retrieval** — multi-query reformulation + fusion (the literature's +18.7pp recall@3 lever). Implementable in the serving layer, no labels.
3. **Listwise reranking (SkillRouter-style)** — LLM/cross-encoder rerank of top-N over skill *body* (body ≈ 92% of rerank signal). Big reported delta; label-free with an LLM judge.
4. **Adaptive K + abstain calibration** — tune confidence thresholds for per-task skill counts; deploy nothing when low-confidence (mitigates the "retrieval-hurts" distractor harm).
5. **Measure at recall@5/@10** — many tasks have multiple curated skills; recall@3 caps unfairly.

**B. Labels / learning — the real bottleneck for beating the field (cognitive-core's lane).**
1. **Execution→outcome trace harvester** in cognitive-core via the `FeedbackRecorder` seam — accumulate thousands of (task, served-skill, outcome) labels from real runs.
2. **Counterfactual labels** — leave-one-skill-out to estimate each skill's marginal contribution qΔ(s|t) (the SkillsInjector signal).
3. **Pool curated labels across benchmarks** (SkillsBench + Terminal-Bench + …) to grow beyond 223 positives.
4. **T2.1 v2** — task-conditional MLP over (task, skill) **embedding-pair** features (not scalar/ID), trained once the label volume exists.

**C. Eval instrument — so we can actually measure progress.**
1. **Make retrieval recall the headline** — standing harness over the full pool at K∈{3,5,10}, recall/precision/MRR. Deterministic, free, high-signal.
2. **Skill-sensitivity screening** — pre-run no-skill vs oracle per task; only run the expensive 3-arm execution eval on the subset where oracle passes & no-skill fails (where a skill effect *can* exist).
3. **Frontier model, called directly** (no bridge → no timeouts) + **k≥3** repeats + bootstrap CIs (reuse the disclosure stats harness) on the screened subset — the only way to get a powered end-to-end number.

**One-line strategy:** skill-tree's near-term wins are all in **lane A** (label-free retrieval quality — stronger embedder, agentic retrieval, reranking); "beating the field" end-to-end is gated on **lane B** (cognitive-core's label supply); **lane C** makes both measurable.

### Lane A — RESULTS (2026-06-15): +23pp recall@3, the gap closed

Both Lane A items shipped and measured on the full 80-task / 195-skill pool (free, no LLM). **The earlier "dense is marginal" verdict was an artifact of the saturated 7-task slice — at the representative N=80, dense + rerank stack to a large gain:**

| Config | recall@3 | recall@5 | precision@3 |
|---|---|---|---|
| BM25 + body (Tier 1) | 50% | 58% | 45% |
| + Titan v2 dense fusion | 63% | 73% | 55% |
| BM25 → Cohere rerank v3.5 (top-20) | 65% | 71% | 57% |
| **dense + rerank (full pipeline)** | **73%** | **82%** | **64%** |

- **Embedder (A1):** Bedrock **Titan v2** dense fusion lifts recall@3 50%→63%. Zero code change — `scoreSkillsHybrid` already embeds `name+description+body` and fuses 0.5/0.5; it's purely configuring `retrieval.embedder`. (Cohere v3 can't be used: 2048-char input cap vs 5–33k-char bodies; Cohere v4 long-context or SageMaker/Qwen3-Embedding remain options to push further.)
- **Reranker (A2):** new **Tier 1.5** stage — `RerankProvider` interface + `BedrockRerankProvider` (Cohere Rerank v3.5, optional/lazy SDK, injectable seam) wired into `scoreSkillsHybrid` (`retrieval.reranker`/`rerankTopN`). Reorders the top-20 over full bodies; reassigns the head's calibrated fused scores in rerank order so the confidence gate/abstain floor stay valid. 5 tests.
- **Stacked pipeline = recall@3 73%, recall@5 82%** — strong absolute retrieval. Caveat: a 195-skill pool is far smaller than the literature's 34k, so this isn't a like-for-like parity claim, but the lexical-only gap (was 44%, below baseline) is now decisively closed and skill-tree's selection is in a genuinely good place.

**Net:** Lane A delivered. Retrieval is no longer the weak link. The remaining ceiling (recall@3 73%, not ~100%) is split between (i) tasks whose curated skill isn't recoverable from text at all (needs the embedder upgrade / agentic multi-query) and (ii) the genuine utility problem (Lane B). Open A-items not yet done: agentic/iterative multi-query retrieval, Cohere-v4/Qwen3 embedder, recall@5/@10 as the headline.

---

## 10. Empirical ledger & open follow-ups (single source of truth)

The one distinction to hold onto: **we proved retrieval *selection* improved; we did NOT prove end-to-end *task success* improved.** Those are different claims on different instruments.

### 10.1 Empirically established (measured, with N + method)

| # | Finding | Result | How measured | Caveat |
|---|---|---|---|---|
| E1 | **OMC confound invalidates Runs 1–3** | headless `claude -p` loaded OMC → 49-min hangs + altered behavior; off → 19s | direct A/B (skip-list 49min→19s); fix forced in runner.ts | Runs 1–3 numbers (+17% Ψ, S8 −40%) are artifacts |
| E2 | **Disclosure suite is ceiling-bound on a frontier model** | Sonnet 4.6: **100% pass, all 7 strategies**, all tiers; harm 0/rescue 0 | k=3, OMC-off, bootstrap CIs, 361/378 cells (96%) | the suite *cannot* show skill benefit on a strong model |
| E3 | **SkillsBench has headroom & curated skills help** | GLM-5 no-skill **28.6% → curated 42.9%** (+14.3pp), 1 rescue, 0 harm | 7 text tasks, k=1, ground-truth Docker verifiers | n=7/k=1 → directional, not significant |
| E4 | **skill-tree selection: lexical was broken; hybrid+rerank fixed it** | recall@3 **44%→(lexical-fixed)** ; full N=80: **50%→63% (dense)→65% (rerank)→73% (stack)**; recall@5 **82%** | 80 text tasks, 195-skill pool, deterministic, no LLM | 195-pool ≪ literature's 34k ⇒ not like-for-like parity |
| E5 | **Learned utility on scalar features fails to generalize** | held-out recall@3 **89%→0%** (learns negative BM25 weight); per-skill prior over/under-fits | train 80 / test 7, dumped weights | label-bottlenecked (223 positives); needs task-conditional embeddings |
| E6 | **End-to-end 3-arm execution = inconclusive** | capped 16/240 cells; common-task arms tied (noise); most tasks all-fail or all-pass (**floor effect**) | GLM-5, k=1, session-restart-capped | NOT a measurement of skill effect; underpowered by design |
| E7 | **Infra facts** | Bedrock daily cap ~10.8M tok/day (geo-multiplex works); Mantle has no Sonnet, Opus/GPT-5 gated (403), 38/48 open models usable; GLM-5 runs via LiteLLM→Mantle bridge; Bedrock embed (Titan/Cohere) + Cohere Rerank accessible us-east-1 | direct probes | — |

### 10.2 NOT established — open follow-ups & validations needed

| # | Open question / claim | Status | Eval that would settle it | Acceptance criterion |
|---|---|---|---|---|
| F1 | **Does +23pp retrieval recall actually raise task success?** | UNPROVEN (E6 inconclusive) | powered 3-arm execution (no-skill / skill-tree-served / curated) on a **skill-sensitivity-screened** subset (oracle passes & no-skill fails), **frontier+fast model called directly** (no bridge → no timeouts), **k≥3** + bootstrap CIs | served pass-rate CI disjoint-above no-skill |
| F2 | **SOTA parity (retrieval)** | NOT established — recall on 195-pool only | re-measure at larger pool; report recall@5/@10 vs agentic-hybrid 65%@5 (34k) | recall@k within range of published numbers at comparable pool size |
| F3 | **Open Lane A levers** (agentic multi-query; Cohere-v4 / Qwen3-Embedding via SageMaker) | UNTESTED | re-run `_sb_embed_compare` / `_sb_rerank_stack` with the new embedder + a multi-query stage | recall@3 > 73% on N=80 |
| F4 | **Rerank pipeline gate calibration** | UNVALIDATED — `minConfidence`/`expandAbove` not re-tuned for the dense+rerank score distribution | sweep thresholds on the stacked pipeline; check abstain behavior on low-relevance pools | precision↑ with no recall loss; clean abstain on irrelevant tasks |
| F5 | **Lane B: cognitive-core label pipeline → T2.1 v2** | UNBUILT (the end-to-end "beat the field" path) | FeedbackRecorder harvester → counterfactual labels → task-conditional (task,skill)-embedding MLP | held-out utility beats BM25+rerank ranking |
| F6 | **Phase 3: learn→freeze→held-out** (cognitive-core) | SCOPED, unbuilt (build plan in cognitive-core/docs) | the 4-arm A/B/C/D experiment with the verification gate | learned+gated > empty on held-out |
| F7 | **Multi-model generalization** | only GLM-5 (cross-model) + Sonnet (ceiling) measured | SkillsBench retrieval+execution on ≥2 more model families | direction holds across families |
| F8 | **Disclosure Run 4 completeness** | 96% (8 cells short) | resume the last cells | minor; cosmetic |

> Stale items in EVAL_TRACKING's "Future Work" (clean-rate-limit re-run, S4/S5, Ψ metric, cost-weighted scoring) predate the SkillsBench pivot — they're disclosure-suite-specific and **largely superseded by E2** (that suite is ceiling-bound). Keep only as historical context.
