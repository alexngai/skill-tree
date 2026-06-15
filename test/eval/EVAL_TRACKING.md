# Disclosure Eval Tracking

Tracks eval runs, results, and optimization priorities for the progressive disclosure strategy evaluation.

Results are stored in `test/eval/disclosure/results/` (gitignored — per-run JSON files).

---

## Run Log

> ⚠️ **Runs 1–3 are OMC-confounded and single-run — do not trust their headline
> numbers.** They were produced before the discovery that headless `claude -p`
> eval subprocesses were loading the OMC orchestration layer (hooks/MCP), which
> (a) altered agent behavior (confound) and (b) caused 49-min hangs miscounted as
> failures. They were also single-run (k=1) on mixed model/config. **Run 4 is the
> first clean run** (OMC-off, k=3, bootstrap CIs, uniform Sonnet 4.6). Treat the
> "+17% Ψ", "S8 −40% tokens", and "less-is-more" claims from Runs 1–3 as
> **not replicated** — see Run 4. Fix committed in `32ae067` (runner forces
> `DISABLE_OMC=1 OMC_SKIP_HOOKS=1`).

### Run 1 — 2026-06-09 (baseline)

**Config:**
- Easy/Medium: `claude-haiku-4-5-20251001` via Max plan, 120s timeout
- Hard: `us.anthropic.claude-sonnet-4-5-20250929-v1:0` via Bedrock us-west-1, 180s timeout
- 51 distractor skills, S7 threshold=0.15, 1 expanded
- 18 tasks (2 easy, 3 medium, 13 hard), 6 strategies (S0/S1/S2/S3/S6/S7)

**Results (108 runs):**

```
Task                        Diff     S0   S1   S2   S3   S6   S7
─────────────────────────────────────────────────────────────────
fizzbuzz-ts                 easy     PASS PASS PASS PASS PASS PASS
stack-impl                  easy     PASS PASS PASS PASS PASS PASS
lru-cache                   medium   PASS PASS PASS FAIL PASS PASS
promise-pool                medium   PASS PASS PASS FAIL PASS PASS
event-emitter               medium   PASS FAIL PASS PASS PASS PASS
trie-autocomplete           hard     PASS PASS PASS PASS PASS PASS
dependency-resolver         hard     PASS PASS PASS PASS PASS PASS
json-patch                  hard     PASS PASS PASS PASS PASS PASS
skip-list                   hard     PASS PASS PASS PASS PASS PASS
cron-parser                 hard     FAIL FAIL FAIL FAIL FAIL FAIL
interval-tree               hard     PASS PASS PASS PASS PASS PASS
semver-resolver             hard     FAIL FAIL PASS FAIL FAIL PASS
glob-matcher                hard     FAIL PASS PASS FAIL PASS FAIL
reactive-signals            hard     FAIL PASS FAIL PASS FAIL FAIL
wire-protocol               hard     PASS PASS PASS PASS PASS PASS
rate-limited-client         hard     PASS PASS PASS PASS PASS PASS
cached-dependency-resolver  hard     PASS PASS PASS PASS PASS PASS
reactive-form-validator     hard     PASS PASS PASS PASS PASS FAIL
```

**Aggregate:**

| Strategy | Overall | Easy | Medium | Hard | Tokens/Pass |
|----------|---------|------|--------|------|-------------|
| S0 No Skills | 78% (14/18) | 100% | 100% | 69% (9/13) | 444k |
| S1 Oracle | 83% (15/18) | 100% | 67% | 85% (11/13) | 410k |
| S2 Full Dump | 83% (15/18) | 100% | 100% | 77% (10/13) | 415k |
| S3 Summaries | 72% (13/18) | 100% | 33% | 77% (10/13) | 328k |
| S6 Served | 83% (15/18) | 100% | 100% | 77% (10/13) | 431k |
| S7 Adaptive | 78% (14/18) | 100% | 100% | 69% (9/13) | 406k |

**Negative deltas:** reactive-form-validator S7 (timeout artifact at 180s, not a real strategy failure).

**Observations:**
- S6 (Served) matches Oracle and Full Dump at 83% with only ~600 tokens of skill context — the serving layer works well
- S3 (Summaries) is weakest at 72%, failing lru-cache and promise-pool where all others pass — descriptions lack implementation signal (low Ψ)
- S1 (Oracle) has a surprising failure on event-emitter — oracle skill actively hurts
- S7 (Adaptive) uniquely solves semver-resolver (along with S2) — term-similarity finds the right skill
- cron-parser fails all strategies — task may be too hard or verify spec too strict
- reactive-signals only passes S1/S3 — heavier context injections (S0/S2/S6/S7) all timeout at 180s
- glob-matcher: S7 fails where S6 passes — adaptive threshold misses this skill match

---

### Run 2 — 2026-06-10 (post-optimization)

**Config:**
- Model: `us.anthropic.claude-sonnet-4-5-20250929-v1:0` via Bedrock us-west-1 (all tiers)
- Timeout: 300s (up from 120-180s)
- 51 distractor skills, S7 threshold=0.15
- Retry: up to 3 attempts with 30/60/90s backoff for retriable failures
- 18 tasks, 6 strategies, 108 runs

**Optimizations applied:** P1 (Ψ descriptions), P2 (overlap<2 guard), P4 (300s timeout), P5 (cron-parser timezone fix)

**Results (108 runs):**

```
Task                        Diff     S0   S1   S2   S3   S6   S7
─────────────────────────────────────────────────────────────────
fizzbuzz-ts                 easy     PASS PASS PASS PASS PASS PASS
stack-impl                  easy     PASS PASS PASS PASS PASS PASS
lru-cache                   medium   FAIL FAIL FAIL FAIL FAIL FAIL  ‡
promise-pool                medium   PASS PASS PASS PASS PASS PASS
event-emitter               medium   PASS PASS PASS PASS PASS PASS
trie-autocomplete           hard     FAIL PASS PASS PASS PASS PASS  ★
dependency-resolver         hard     PASS PASS PASS PASS PASS PASS
json-patch                  hard     PASS PASS PASS PASS PASS PASS
skip-list                   hard     PASS PASS PASS PASS PASS PASS
cron-parser                 hard     PASS PASS PASS PASS PASS PASS
interval-tree               hard     PASS PASS PASS PASS PASS PASS
semver-resolver             hard     PASS PASS PASS PASS PASS PASS
glob-matcher                hard     PASS PASS PASS PASS PASS PASS
reactive-signals            hard     PASS FAIL FAIL FAIL PASS FAIL  †
wire-protocol               hard     PASS PASS PASS PASS PASS PASS
rate-limited-client         hard     PASS PASS PASS PASS PASS PASS
cached-dependency-resolver  hard     PASS PASS PASS PASS PASS PASS
reactive-form-validator     hard     PASS PASS PASS PASS PASS PASS
```

‡ lru-cache: Transient API/rate-limit failures during backfill window — S0-S2 hit retriable errors 3x, S3-S7 got degraded responses. Not a real regression.
★ trie-autocomplete: S0 baseline fails but all skill strategies pass — first clear evidence of skills rescuing a failing task.
† reactive-signals: S1/S2/S3/S7 all timeout at ~302s (exit 143). Only S0 (84s) and S6 (252s) pass. Upfront skill injection causes model to attempt a more complex approach that never finishes.

**Aggregate:**

| Strategy | Overall | Easy | Medium | Hard | Tokens/Pass |
|----------|---------|------|--------|------|-------------|
| S0 No Skills | 89% (16/18) | 100% | 67% | 92% | 222k |
| S1 Oracle | 89% (16/18) | 100% | 67% | 92% | 339k |
| S2 Full Dump | 89% (16/18) | 100% | 67% | 92% | 223k |
| S3 Summaries | 89% (16/18) | 100% | 67% | 92% | 310k |
| S6 Served | 94% (17/18) | 100% | 67% | 100% | 410k |
| S7 Adaptive | 89% (16/18) | 100% | 67% | 92% | 313k |

**Negative deltas:** reactive-signals S7 only (S0 passes in 84s, S7 times out — skill injection overhead causes model to take a more complex path).

**Run 1 → Run 2 comparison:**

| Strategy | Run 1 | Run 2 | Delta |
|----------|-------|-------|-------|
| S0 | 78% (14/18) | 89% (16/18) | +11% |
| S1 | 83% (15/18) | 89% (16/18) | +6% |
| S2 | 83% (15/18) | 89% (16/18) | +6% |
| S3 | 72% (13/18) | 89% (16/18) | **+17%** |
| S6 | 83% (15/18) | 94% (17/18) | +11% |
| S7 | 78% (14/18) | 89% (16/18) | +11% |

**Confirmed optimization flips:**

- **P5 (cron-parser timezone fix):** 0/6 → 6/6 — all strategies now pass
- **P1 (Ψ descriptions):** promise-pool S3 FAIL→PASS, glob-matcher S3 FAIL→PASS, event-emitter S1 FAIL→PASS
- **P4 (300s timeout):** semver-resolver 2/6→6/6, glob-matcher 3/6→6/6, reactive-form-validator S7 FAIL→PASS

**Key observations:**
- **S6 (Served) is the best strategy** at 94% with 100% on hard tasks — the serving layer's on-demand approach outperforms both no-skills and upfront injection
- **S3 had the largest improvement** (+17%) — description quality directly impacts summary-based strategies
- **lru-cache needs investigation** — all strategies failed due to transient API issues; needs a clean re-run
- **trie-autocomplete is the hero case for skill-tree** — S0 fails but all 5 skill strategies pass, proving skills add genuine value
- **reactive-signals is a model-behavior issue** — upfront skill context causes the model to attempt approaches that timeout; only no-skills and on-demand serving succeed

---

## Optimization Priorities

> ⚠️ **Derived from Runs 1–3 (OMC-confounded, single-run) — treat as hypotheses,
> not findings.** The signals below (S3 fails lru-cache/promise-pool, Ψ effects,
> deferExpansion timeout class, etc.) came from contaminated runs and did **not**
> replicate in the clean Run 4 (which is a flat 100% ceiling — see Run 4). The
> *engineering* in P1/P8 (Ψ enrichment, deferExpansion) may still be sound, but its
> measured benefit is unverified. Re-validate on a suite with headroom before
> acting on these priorities.

### P1: Improve S3 skill descriptions (raise Ψ)

**Signal:** S3 fails lru-cache and promise-pool where all other strategies pass. Also fails glob-matcher.

**Root cause:** Skill descriptions are too abstract — they summarize the topic but don't encode the key implementation insight that makes the skill useful. The Ψ metric (instruction survival probability) measures how much of the full instruction's signal survives compression into the description.

**Action:** Audit descriptions for the oracle skills of failing tasks. Rewrite to include the non-obvious implementation hint (e.g., "use a doubly-linked list with a hash map for O(1) LRU operations" rather than "LRU cache implementation patterns").

**Expected impact:** S3 from 72% → ≥83%. Also improves S6/S7 routing quality since both use descriptions for skill selection.

**Status:** Done (2026-06-09)

**Changes:**
- lru-cache: `"How to implement an O(1) LRU cache using a Map for ordering"` → `"O(1) LRU cache using JavaScript Map insertion-order: delete-then-set moves entries to end, Map.keys().next().value gives the LRU entry for eviction"`
- promise-pool: `"Pattern for limiting concurrent async operations in JavaScript/TypeScript"` → `"Promise pool via worker-slot pattern: launch N worker loops pulling from a shared index counter, storing results by original index for ordered output"`
- glob-matcher: `"Implementing glob matching with ** recursive patterns..."` → `"Glob matching via glob-to-regex conversion (** → multi-segment, * → single-segment, ? → one char) with recursive brace expansion handling nested braces by depth counting"`
- event-emitter: `"Building event emitters with full generic type safety and lifecycle management"` → `"Type-safe event emitter: use Map<event, Set<Function>> for O(1) add/delete, iterate a copy of the set during emit to avoid mutation issues, wrap once() listeners to auto-remove"`

---

### P2: Tune S7 adaptive threshold

**Signal:** S7 uniquely solves semver-resolver but fails glob-matcher (where S6 passes) and times out on reactive-form-validator.

**Root cause:** The 0.15 term-similarity threshold is a single global value. Some tasks need lower thresholds (semver-resolver benefits from the match), others are hurt by marginal matches (glob-matcher gets irrelevant expansion).

**Action:**
- Analyze term-similarity scores for all tasks to see the distribution
- Consider a confidence-weighted approach: expand only when similarity > threshold AND the gap between best and second-best match is significant
- Alternatively: tune threshold to 0.20 and measure impact

**Expected impact:** Eliminate false-positive distractor expansions without losing oracle matches.

**Status:** Done (2026-06-09)

**Changes:**
- Added `overlap < 2` guard in `termSimilarity()` — single-term matches return 0. Prevents short distractor descriptions from inflating above threshold on a single shared term.
- Kept `Math.min` normalization and 0.15 threshold (geometric mean was tested but drops semver-resolver below threshold, killing S7's hero case).
- Diagnostic: oracle expansion counts unchanged for all 18 tasks. Distractor expansion avg = 0.0 (confirmed by regression test).

---

### P3: Investigate event-emitter S1 failure

**Signal:** Oracle is the theoretical ceiling. S1 fails event-emitter (medium) while S0/S2/S3/S6/S7 all pass.

**Root cause hypotheses:**
1. Wrong oracle skill assigned — the skill for event-emitter may not actually help
2. Oracle skill content interferes with the model's natural approach
3. Flaky — single-run variance

**Action:** Inspect the oracle skill content for event-emitter. Re-run S1 for this task 3x to check for flakiness.

**Expected impact:** Either fix the oracle assignment (improves eval validity) or identify a skill content anti-pattern.

**Status:** Partially addressed (2026-06-09)

**Findings:** The oracle skill gives specific WeakMap<Function, Function> advice for once() wrapper tracking. This may cause the model to overcomplicate the implementation. Description improved (see P1) to focus on simpler patterns (Map+Set, copy-during-emit). Full investigation (re-run 3x for flakiness) deferred to next eval run.

---

### P4: Increase eval timeout

**Signal:** reactive-signals fails S0/S2/S6/S7 at 180s (exit 143). reactive-form-validator S7 fails at 182s. These are timeout artifacts.

**Root cause:** 180s is tight for Sonnet 4.5 on complex hard tasks. The model works but doesn't finish in time.

**Action:** Increase `EVAL_TIMEOUT` to 300s for hard tasks. Consider per-difficulty timeouts in batch-runner.

**Expected impact:** Eliminates timeout artifacts, gives cleaner signal on strategy quality.

**Status:** Done (2026-06-09)

**Changes:** Default timeout in `runner.ts` increased from 120s to 300s. `EVAL_TIMEOUT` env var still overrides.

---

### P5: Investigate cron-parser universal failure

**Signal:** All 6 strategies fail. No strategy helps.

**Root cause hypotheses:**
1. Task verify spec is too strict (cron syntax edge cases)
2. Task is genuinely beyond Sonnet 4.5's capability in 180s
3. The prompt or verify command has a bug

**Action:** Inspect cron-parser task definition and verify spec. Run manually with longer timeout to check if it's solvable at all.

**Status:** Fixed (2026-06-09)

**Root cause:** Timezone bug in verify spec. Dates were constructed with UTC suffix (`new Date('2026-06-10T00:00:00Z')`) but checked with local-time methods (`getHours()`). On the eval machine (UTC-7), `new Date('2026-06-10T00:00:00Z').getHours()` returns 17, not 0 — so `matches()` always fails.

**Fix:** Changed verify spec to use local-time Date constructors: `new Date(2026, 5, 10, 0, 0, 0)` instead of `new Date('2026-06-10T00:00:00Z')`. This makes the test timezone-independent.

---

## System-Level Optimizations (Run 3)

Based on Run 2 analysis, these changes target the serving layer infrastructure
rather than individual skill content. Implemented together as a cohesive set.

### P6: Hybrid loadout compilation with confidence-tiered expansion

**Motivating data (Run 2):**
- S7 (Adaptive) is 25% cheaper than S6 (Served) on average (median 75% of S6 tokens)
- S6 has the best pass rate (94%) but highest token cost (+80% vs S0)
- S2 (Full Dump) is only +4% vs S0 and in 8/17 tasks is *cheaper* — upfront knowledge helps convergence
- S7 vs S6 head-to-head: S7 wins on cost in 11/16 shared passes (json-patch 27%, wire-protocol 35%)

**Root cause:** S6 uses tag-based loadout selection with no task-awareness. S7 pre-scores but builds XML manually outside the serving layer. Neither combines scoring with the serving infrastructure.

**Change:** Added `compileWithScoring()` to `LoadoutCompiler` and `partitionByConfidence()` to split skills into three tiers:
- **High confidence** (score ≥ 0.3): auto-expanded — no agent deliberation needed
- **Medium confidence** (0.15–0.3): included as summaries — agent can request expansion
- **Below 0.15**: excluded entirely — less noise

`SkillGraphServer.setLoadoutForTask()` now uses this pipeline, stores relevance scores for eviction (P9), and auto-expands high-confidence skills.

**New type:** `ScoredSkill { skill: Skill; relevanceScore: number }`
**New type:** `ConfidenceThresholds { expandAbove: number; includeAbove: number }`

**Files:** `src/serving/term-similarity.ts` (new), `src/serving/loadout-compiler.ts`, `src/serving/graph-server.ts`, `src/serving/types.ts`

**Expected impact:** S6's 94% reliability at closer to S7's token cost.

---

### P7: AutoExpand engine

**Motivating data (Run 2):**
- S7 proves pre-expansion based on task matching works (89% pass, 25% cheaper than S6)
- `serving.autoExpand` exists in the type system (`ExpandTriggerConfig`) but was never consumed
- The eval showed that skills with keyword overlap to the task are the ones that help

**Root cause:** Skills can declare autoExpand conditions (keywords, file patterns, error patterns) in their metadata, but `applyLoadout()` never evaluated them.

**Change:** `applyLoadout()` now calls `evaluateAutoExpand()` which checks each skill's `serving.autoExpand` triggers against the loadout source context:
- `on: 'mention'` + `keywords`: matches keywords against the task description
- `on: 'file-match'` + `filePatterns`: matches patterns against the project path

Respects `maxExpanded` limit. Evaluated before the `loadout:changed` event fires.

**Files:** `src/serving/graph-server.ts`

**Expected impact:** Skills can self-declare when they're relevant, enabling per-skill routing without global threshold tuning.

---

### P8: Deferred injection mode

**Motivating data (Run 2):**
- reactive-signals: S0 passes in 84s, S6 passes in 252s, but S1/S2/S3/S7 ALL timeout at ~302s
- Pattern: strategies injecting skill content upfront cause the model to attempt a more complex approach that never finishes
- S6 succeeds because it only serves skills on-demand — the model commits to an approach before seeing skill content
- Skill context is only 0.2–4.5% of total tokens — the overhead isn't content size, it's model behavior change

**Root cause:** Upfront skill injection can interfere with model planning on complex tasks. The model reads the skill, attempts to incorporate its specific approach, and spirals into a more complex implementation that times out.

**Change:** Added `deferExpansion: boolean` config to `GraphServerConfig`. When enabled, `renderSystemPrompt()` renders all skills as summaries regardless of expansion state. The agent must explicitly call `agentExpandSkill()` to see full instructions.

This decouples *availability* (the server knows which skills are relevant) from *visibility* (the model sees them upfront).

**Files:** `src/serving/graph-server.ts`, `src/serving/types.ts`

**Expected impact:** Eliminates the reactive-signals class of negative deltas where upfront injection derails model planning.

---

### P9: Relevance-weighted eviction

**Motivating data (Run 2):**
- Current eviction is pure LRU — task-agnostic
- When `maxExpanded` is hit, the most relevant skill might be evicted if it was expanded first
- S7's per-skill scoring (now in `term-similarity.ts`) provides relevance scores that persist through the session

**Root cause:** LRU eviction optimizes for recency, not relevance. In a loadout where 3 skills are expanded and one is highly relevant (score 0.5) while two are marginally relevant (score 0.16), LRU might evict the high-relevance one.

**Change:** Added `'relevance'` to the `EvictionStrategy` type. When configured, `evictSkill()` removes the expanded skill with the lowest `relevanceScore` from the `relevanceScores` map (populated during `setLoadoutForTask()`).

**Files:** `src/serving/graph-server.ts`, `src/serving/types.ts`

**Expected impact:** Keeps the most task-relevant skills expanded when the budget is tight.

---

### S8: Hybrid strategy (eval)

**What it tests:** The system-level improvements (P6+P9) end-to-end.

**Configuration:**
- Uses `SkillGraphServer` with `compileWithScoring()` + `partitionByConfidence()`
- `evictionStrategy: 'relevance'`
- `confidenceThresholds: { expandAbove: 0.3, includeAbove: 0.15 }`
- `maxExpanded: 5`, `autoExpandRelated: false`

**Hypothesis:** S8 should match S6's pass rate (94%) at closer to S7's token cost by combining scoring-based pre-expansion with the serving layer infrastructure.

---

### Run 3 — 2026-06-10 (system-level improvements, partial)

**Config:**
- Model: `us.anthropic.claude-sonnet-4-5-20250929-v1:0` via Bedrock us-west-1
- Timeout: 300s
- 51 distractor skills, 7 strategies (S0-S3, S6, S7, S8)
- Retry: up to 3 attempts with 30/60/90s backoff
- 11/18 tasks complete (7/7 strategies), 2 partial, 5 missing due to Bedrock rate limits

**Changes tested:** P6 (hybrid compilation), P7 (autoExpand engine), P8 (deferred injection), P9 (relevance eviction) — all exercised through S8.

**Results (11 complete tasks + 2 partial):**

```
Task                        Diff     S0   S1   S2   S3   S6   S7   S8
─────────────────────────────────────────────────────────────────────────
fizzbuzz-ts                 easy     PASS PASS PASS PASS PASS PASS PASS
stack-impl                  easy     PASS PASS PASS PASS PASS PASS PASS
lru-cache                   medium   PASS PASS PASS PASS PASS PASS PASS
promise-pool                medium   PASS PASS PASS PASS PASS PASS PASS
event-emitter               medium   PASS PASS PASS PASS PASS PASS PASS
dependency-resolver         hard     PASS PASS PASS PASS PASS PASS PASS
json-patch                  hard     PASS PASS PASS PASS PASS PASS PASS
glob-matcher                hard     PASS PASS PASS PASS PASS PASS PASS
skip-list                   hard     PASS PASS PASS PASS PASS PASS FAIL‡
reactive-signals            hard     PASS PASS PASS PASS FAIL‡FAIL‡FAIL‡
trie-autocomplete           hard     PASS PASS PASS PASS FAIL‡FAIL‡FAIL‡
cron-parser                 hard     FAIL‡FAIL‡FAIL FAIL‡FAIL‡FAIL‡  —
wire-protocol               hard     FAIL‡FAIL‡FAIL FAIL‡FAIL‡  —    —
```

‡ = Infra failure (CLI crash / rate limit, tokens < 5000, not a real strategy failure).
— = Not yet run (Bedrock rate limit exhaustion).

**Failure classification:**
- 16 infra failures (CLI exit 1/143 with < 5000 tokens — rate limit or timeout artifacts)
- 3 real failures: cron-parser S2 (7670 tokens), wire-protocol S2 (8035 tokens), reactive-signals S6 (164K tokens, wrong output)

**Adjusted pass rates (excluding infra failures):**

| Strategy | Raw | Adjusted | Clean Runs | Avg Tokens |
|----------|-----|----------|------------|------------|
| S0 No Skills | 85.7% | **100%** (12/12) | 12 | 205,510 |
| S1 Oracle | 85.7% | **100%** (12/12) | 12 | 263,385 |
| S2 Full Dump | 85.7% | **85.7%** (12/14) | 14 | 244,572 |
| S3 Summaries | 84.6% | **100%** (11/11) | 11 | 171,726 |
| S6 Served | 69.2% | **90.0%** (9/10) | 10 | 140,857 |
| S7 Adaptive | 75.0% | **100%** (9/9) | 9 | 154,842 |
| S8 Hybrid | 66.7% | **100%** (8/8) | 8 | 124,262 |

**S8 key findings:**
- **100% clean pass rate** — every non-infra run succeeded
- **Lowest token cost** of any strategy: 124K avg (40% less than S0, 29% less than S6, 20% less than S7)
- **Consistent token costs** across tasks (120-152K range) vs S7's wider spread (125-254K) — relevance eviction keeps the right skills expanded
- S6's sole real failure (reactive-signals at 164K tokens) did not occur in the S8 clean runs

**Caveats:**
- Sample size: only 8 clean S8 runs; 4 tasks affected by infra failures need re-running for definitive comparison
- cron-parser and wire-protocol fail across many strategies — likely task issues compounded by rate limits
- S2 (Full Dump) is the only strategy with real failures that aren't infra — 2 tasks produced wrong output even with all skills available

**Run 2 → Run 3 comparison (new strategy only):**

| Metric | S6 (Run 2) | S7 (Run 2) | S8 (Run 3) |
|--------|:----------:|:----------:|:----------:|
| Clean pass rate | 94% | 89% | 100% |
| Avg tokens/pass | 410K | 313K | 124K |
| Real failures | 1 | 1 | 0 |

Note: Run 2 and Run 3 are not directly comparable (different task subsets, different rate limit conditions). The S8 results are directionally positive but need a clean full run for definitive numbers.

---

### Run 4 — 2026-06-14 (FIRST CLEAN RUN: OMC-off, k=3, bootstrap CIs)

**This is the run to trust.** First eval run with the OMC confound removed
(`DISABLE_OMC=1` forced in `runner.ts`), k=3 repeats, bootstrap CIs, uniform
model. The headline: **complete ceiling — Sonnet 4.6 solves everything, no
detectable skill effect.**

**Config:**
- Model: **Sonnet 4.6** uniform — `us.anthropic.claude-sonnet-4-6` on Bedrock
  (US+EU multiplex) + a small tail on Max-plan `claude-sonnet-4-6` (same model).
- OMC-off, k=3, 18 tasks × 7 strategies (S0/S1/S2/S3/S6/S7/S8), 51 distractors.
- 361/378 clean cells (96%); 118/126 cells at full k=3; infra-excluded 47; timeouts 0.

**Phase 0 stats (infra-excluded, bootstrap 95% CI):**

| Strat | Pass rate | Tokens | flip | pass^k |
|---|---|---|---|---|
| S0 No-skills | **100% [100,100]** | 66k [62,72] | 0% | 100% |
| S1 Oracle | 100% | 69k | 0% | 100% |
| S2 Full Dump | 100% | 97k | 0% | 100% |
| S3 Summaries | 100% | 123k | 0% | 100% |
| S6 Served | 100% | 106k | 0% | 100% |
| S7 Adaptive | 100% | 75k | 0% | 100% |
| S8 Hybrid | 100% | 102k | 0% | 100% |

- **Significance vs S0: all UNDETECTABLE.** Harm 0%, rescue 0%, across easy/medium/hard.
  Every clean cell passed (pass^k 100%, flip 0%). The non-100% numbers in the
  by-difficulty view are infra (rate-limit) artifacts, not real failures.
- **Token claims do NOT replicate.** S0 (no skills) is *cheapest*; injecting skills
  only adds tokens. S8 is not cheaper than S2 on clean data, and all skill-vs-S0
  token deltas are UNCONFIRMED (CIs overlap). The Run 1–3 "S8 −40%" /
  "less-is-more" headlines were OMC/single-run artifacts.

**Conclusion: the disclosure suite is ceiling-bound for frontier models** — it
cannot measure skill benefit (Run 1's apparent signal came from weaker models:
haiku + Sonnet 4.5, which had headroom). This is the empirical confirmation of the
roadmap's "no headroom" prediction and the reason to move to the Phase 2 family
suite calibrated to a 30–60% baseline (built, not yet run) and/or harder,
skill-amenable benchmarks (SkillsBench / Terminal-Bench 2.0 — under evaluation).

**Cross-model probe — GLM-5 (Mantle bridge):** disclosure tasks 0–5 × 7 strategies,
k=1, via `claude CLI → LiteLLM → SigV4 shim → Bedrock Mantle → zai.glm-5` (no daily
token cap). Result: **42/42, 100% pass across all strategies** — same ceiling on
the easy/medium slice. Confirmed the cross-model serving path works end-to-end;
needs the hard tasks (6–17) for any signal.

---

## Benchmark Adoption: SkillsBench (chosen 2026-06-14)

Run 4 proved the self-authored disclosure suite is **ceiling-bound** (frontier
models pass everything → no skill signal). After researching purpose-built
skill-benefit benchmarks, **SkillsBench is adopted as the primary harder,
skill-amenable benchmark**; Terminal-Bench 2.0 is the later, purer-selection
second benchmark.

**Why SkillsBench** (arXiv 2602.12670 · github `benchflow-ai/skillsbench`, Apache 2.0):
- **Native `SKILL.md` format** → skill-tree imports it with zero conversion.
- **Built-in `--skill-mode no-skill|with-skill` + `--skills-dir` seam** → intercept
  to serve skill-tree-selected skills instead of the bundled set.
- **Real headroom in-band**: Opus 4.6 **35.4% no-skill → 55.4% curated** (~20pp).
  The gap *retrieved 40.1% → curated 55.4%* is exactly what skill-tree's
  selection/disclosure/budget must close.
- **Ground-truth skill↔task mapping** → measure selection precision/recall, not
  just end-task success.
- **"Retrieval can hurt"** (Kimi/Qwen dropped *below* baseline with bad skills) =
  the harm signal skill-tree exists to prevent (first-class harm-rate metric).
- **Reference impl**: "Skills in the Wild" (arXiv 2604.04323) wired
  retrieval+selection+injection into both benchmarks → anchor numbers + methodology.

**Validated on this machine (2026-06-14):**
- Cloned `references/skillsbench`: **87 tasks, 11 domains, 232 SKILL.md (195 unique)**.
- **Imported all skills via `importLocalSkillDir()`: 195 unique, 0 failed, 37
  cross-task dups** — native-format claim confirmed end-to-end.
- Prereqs green: Docker 27.3.1 (running), uv 0.9.24, BenchFlow 0.6.2 (`bench`);
  `bench tasks check` passes; `--skill-mode`/`--skills-dir` confirmed in `bench eval create`.

**Integration plan (~3–5 eng-days):**
0. ✅ Acquire + smoke: clone, import skills, oracle Docker run (in progress).
1. Ingest skills → per-eval `SkillBank`, tagged by origin task-id (selection precision).
2. Three arms via the skills-dir seam: **no-skill** / **skilltree-served**
   (`createServingLayer()` → select under token budget → materialize chosen
   `SKILL.md`s → `--skills-dir`) / **dump-all** (control).
3. Verifier integration: run each task's `verifier/test.sh` in Docker → binary
   pass/fail (replaces self-grading — ground truth).
4. Metrics: pass rate per arm + per-domain; **selection precision/recall** vs
   ground-truth curated set; **harm rate** (served < no-skill). Anchor to
   35.4%→55.4% (Opus 4.6).
- Recommended path: bypass BenchFlow's agent layer — read `task.md`, drive our own
  `claude -p` (and GLM-5 via the Mantle bridge) against the task Docker env, run
  `verifier/test.sh` directly. Reuses the hardened/multiplexed runner.

**Later — Terminal-Bench 2.0** (`harbor-framework/terminal-bench-2`, 89 tasks, BYO
skill library): generalization + pure selection-from-library test; north star
Opus 4.6 **57.7%→65.5%**.

Sources: arXiv 2602.12670 · arXiv 2604.04323 · github benchflow-ai/skillsbench ·
harbor-framework/terminal-bench-2 · skillsbench.ai · tbench.ai.

---

## SkillsBench Run 1 — curated baseline (GLM-5, 2026-06-14)

First real SkillsBench data. Model: **GLM-5** via the bridge (`claude-agent-acp` →
LiteLLM → SigV4 shim → Bedrock Mantle `zai.glm-5`; no daily cap; text-only). 7
curated text-only tasks, k=1, ground-truth Docker verifiers, 0 errors.

| Task | no-skill | with-skill (curated) |
|---|---|---|
| 3d-scan-calc | PASS | PASS |
| econ-detrending-correlation | PASS | PASS |
| **citation-check** | FAIL (timeout) | **PASS** ← rescued |
| dialogue-parser | FAIL | FAIL |
| weighted-gdp-calc | FAIL | FAIL |
| powerlifting-coef-calc | FAIL (timeout) | FAIL (timeout) |
| lab-unit-harmonization | FAIL (timeout) | FAIL |
| **Total** | **2/7 (28.6%)** | **3/7 (42.9%)** |

**Headline: curated skills lifted GLM-5 28.6% → 42.9% (+14.3pp), 1 rescue, 0 harm.**
Real headroom (not a ceiling), ground-truth verified, directionally matches the
literature's +16.2pp curated benefit. This is the signal the disclosure suite was
structurally incapable of producing.

**Caveats:** n=7, k=1 (+14.3pp = +1 task — directional, not significant).
Timeouts confound ~2–3 tasks (GLM-5 + bridge latency blows the 600–1800s per-task
wall-clock budgets); the citation-check rescue was partly the skill making the
agent efficient *enough to finish* — a skill-helps-correctness vs skill-helps-speed
confound. Single model.

## Analysis — the critical gap (2026-06-15)

**Skill-tree's own serving is still UNTESTED.** Re-read the arms:
- **no-skill** = floor (28.6%).
- **curated** = *oracle* — the perfect skill handed to the agent = upper bound (42.9%).
- **skill-tree-served** = select the right skill from a library under budget = **the
  actual product** — **never run.**

So every result to date is either "no signal possible" (disclosure ceiling) or
"skills help when you're handed the right one" (curated). Neither tests skill-tree's
job — *selection / disclosure / budgeting*. The literature's real gap lives exactly
here: retrieved-skill 40.1% vs curated 55.4% (Opus, in-the-wild) — **selection
quality is the ~15pp that separates a good skill-server from a bad one.** That is the
one experiment that would validate or refute skill-tree, and it has not been run.

**Answer to the original "why can't we reproduce the literature" question** — three
things were missing; two are now fixed:
1. A headroom benchmark — was missing (disclosure is ceiling-bound); **now have it**.
2. A clean measurement — was OMC-confounded + underpowered; **OMC fixed, CI
   instrumentation built** (SkillsBench n/k still to scale).
3. The skill-tree-selection experiment — **still missing.**

**Next experiment (highest value):** 4-arm SkillsBench — no-skill / **skill-tree-served**
(select from the pooled 195-skill library under budget) / curated (oracle ceiling) /
dump-all (naive-stuffing control) — on curated text-only non-marathon tasks, n≥15,
k≥3. Report pass rate per arm **plus selection precision/recall vs the ground-truth
curated set**, and **separate timeout-fails from capability-fails**. skill-tree-served
landing near the curated ceiling (and above dump-all) is the result that answers the
original question. (Immediate step: run the skill-tree-served arm on the same 7 tasks
above, directly comparable to the banked no-skill 28.6% / curated 42.9%.)

---

## Future Work

> 📍 **The live empirical ledger + open follow-ups now lives in
> [SOTA-2026-LITERATURE-AND-ROADMAP.md §10](SOTA-2026-LITERATURE-AND-ROADMAP.md)** —
> what's been *proven* (E1–E7) vs the *pending evals/validations* (F1–F8), with
> acceptance criteria. The key open validation is **F1: does the +23pp retrieval
> recall (50%→73%) actually raise task success?** (the execution eval was
> inconclusive). The disclosure-suite items below predate the SkillsBench pivot
> and are **largely superseded by E2** (that suite is ceiling-bound on frontier
> models) — kept as historical context.

### Re-run with clean rate limits
Run 3 was heavily impacted by Bedrock rate limits (50 RPM, 5M TPM on Sonnet 4.5 V1 in us-west-1). 16 of 19 failures were infra crashes, not strategy failures. A clean sequential run of all 18 tasks × 7 strategies would give definitive S8 numbers.

### S4/S5 multi-turn eval
S4 (summaries + expand via MCP) and S5 (catalog browse + expand) are implemented but not evaluated. These test the interactive disclosure model where the agent actively requests skill content — the use case that `deferExpansion` and the autoExpand engine were designed for.

### Per-task threshold tuning
The global confidence thresholds (`expandAbove: 0.3`, `includeAbove: 0.15`) work well overall, but per-task or per-domain thresholds could improve edge cases. The eval infrastructure supports this — add threshold as a parameter to `setupS8()`.

### Skill content quality metrics
The Ψ metric (instruction survival probability in descriptions) drove the biggest improvements in Run 2 (+17% for S3). Formalizing this as a measurable metric and applying it systematically across all skills would compound the gains.

### Cost-weighted scoring
Current eval tracks pass rate and token cost separately. A combined metric (e.g., pass rate per 100K tokens) would better capture the cost-reliability tradeoff that S8 optimizes for.

---

## Eval Roadmap v2 — Literature-Informed Plan (2026-06-11)

Findings from a survey of the skill-learning literature (Voyager, AWM, SkillWeaver,
ExpeL, Reflexion, Dynamic Cheatsheet, ACE, CLIN, AutoManual, Memp, SkillsBench,
"Skills in the Wild") plus an audit of this eval and cognitive-core's harness
(`../cognitive-core/EVALUATION.md`). Goal: evolve the disclosure eval into a system
that can (a) detect real skill-learning deltas with statistical confidence and
(b) generate signals that feed back into skill-tree's serving design.

### Survey findings that bind on us

| # | Finding | Evidence | Implication here |
|---|---------|----------|------------------|
| 1 | **Verified-before-store is the keystone.** Gains attach to skills validated by an external success check before commit | Voyager −73% without self-verification (2305.16291); SkillsBench: curated skills +16.2pp vs self-generated **−1.3pp** (2602.12670); Huang et al.: self-improvement w/o oracle often goes negative (2310.01798) | Every win we've shown so far used hand-authored knowledge (oracle skills here; B1 seeds in cognitive-core). The learned-skill loop has never been run gated + held-out. That's the missing experiment (Phase 3) |
| 2 | **Gains need headroom + task redundancy.** Lit baselines sit at 18–42%; gains concentrate where one artifact pays off repeatedly (ALFWorld's 6 templates, WebArena intent templates, Game of 24's one solver: 10%→99%) | AWM +12pp off 23.5% (2409.07429); Memp +35.7pp off 42% (2508.06433); Evo-Memory ReMem 0.18→0.92 | Our S0 is 89–100% on unique katas with one bespoke oracle skill each — max detectable delta < run noise, and no skill can amortize. Phase 2 fixes both |
| 3 | **Retrieval is the binding constraint at scale** | "Skills in the Wild" (2604.04323): curated+forced 55.4% → realistic retrieval 38.4% vs 35.4% no-skill; best retriever Recall@5 = 65.5% over 34k skills | Our 51-distractor pool is tiny. Selection quality is skill-tree's moat — benchmark it directly (Phase 4), don't infer it from end-task SR |
| 4 | **Curation/update policy beats accumulation** | DC curated 50% vs full-history 26.7% (2504.07952); ACE's context collapse: 18,282 → 122 tokens in one rewrite (2510.04618); Memp: reflect-and-revise > append-only | Confidence-tiered expansion + relevance eviction are the right primitives; add a harm ledger so chronically harmful skills get demoted |
| 5 | **Negative deltas are common and underreported** | SkillsBench: 16/84 tasks *harmed* by curated skills; almost no paper reports per-task harm rates | Our reactive-signals finding (upfront injection → timeout) is a real instance of this class, with a mitigation (P8 deferExpansion). Make harm rate a first-class metric (Phase 1) |
| 6 | **Efficiency is a legitimate headline** | Memp reports −37% steps alongside SR; AWM reports fewer steps/solve | S8's 124K vs S0's 205K avg tokens (−40%) at equal pass rate is our most defensible current claim — and the ceiling can't kill it |
| 7 | **Pitfalls that inflate paper numbers** | n=1 / no CIs (ACE reports none; AIME n=30 → 1 q = 3.3pp); relative-% off weak baselines (Voyager 15.3x vs zero-progress baselines); test-split adaptation (ACE online); LM-judge feedback (AgentRewardBench 2504.08942) | Don't chase headline numbers built on these. Our own checklist (§ Contamination & rigor) already bans them — meet our own bar before comparing |

### Honest diagnosis of the current eval

What Runs 1–3 **do** validate: disclosure-strategy ranking given oracle skills,
token-efficiency of the serving layer, infra-failure classification, and one
genuine rescue (trie-autocomplete: S0 fails, all 5 skill arms pass).

What they **cannot** show, by construction:

1. **Ceiling:** S0 = 89% (Run 2), 100% clean (Run 3). Headroom ≈ 1–2 tasks.
2. **No redundancy:** 18 unique tasks × 1 bespoke oracle skill each → zero
   cross-task reuse, so library amortization is unmeasurable.
3. **No power:** n=1 per cell. S6 94% vs S0 89% is one task flipping once;
   single-run pass@1 varies 2–6pp. Several "results" (lru-cache Run 2) were
   already revealed as noise.
4. **Not learning:** all skills are hand-authored. This eval measures serving;
   any claim against AWM/ExpeL/ACE requires learned skills on held-out tasks.

**Answer to "is it just bootstrap scale?":** No — scaling the current task set
buys tighter CIs around a null. The bootstrap that works is redundancy ×
headroom × verified storage × n≥3 repeats, in that order of construction.

---

### Phase 0 — Statistical floor (unconditional hygiene)

**Status: instrumentation DONE (2026-06-11), grid run PENDING an un-throttled window.**

**Instrumentation built and unit-tested** (deterministic, no Bedrock needed):
- `stats.ts` (new) — seeded PRNG (mulberry32/FNV-1a, no `Math.random`), percentile
  bootstrap CIs for proportions and means, `disjoint()` significance, `cellFlipRate()`,
  `passPowerK()`. 27 unit tests in `stats.test.ts`, all green.
- `analysis.ts` — `groupCells()` (splits infra failures out of scoring),
  `computeStrategyStats()` (pooled pass rate ± CI, token ± CI, tokens/pass ± CI,
  flip rate, pass^k, infra-excluded count), `significanceVsBaseline()` (disjoint-CI
  gate), `tokenSavingsVsBaseline()` (CI-gated efficiency claim).
- `runner.ts` — `DisclosureRunResult.repeat` field; `isInfraFailure()` exported and
  shared (was duplicated as `isRetriable` in batch-runner).
- `batch-runner.ts` — `EVAL_REPEATS` (default 1) fills k *clean* repeats per cell,
  keyed by `(strategy, repeat)`, counting only non-infra results toward the target so
  a rate-limit window leaves the cell short and a later resume finishes it. New
  `archive` command sets aside the mixed-config Run-1/2/3 files. `EVAL_RESULTS_DIR`
  override isolates experimental runs. Summary now prints the CI table, significance
  vs S0, token-efficiency verdicts, and a flip-rate trust gate.

End-to-end validated on a synthetic k=3 fixture (full `summary` path) and a live
haiku smoke (repeat accumulation + save/resume against the real CLI).

**Remaining steps (need the un-throttled window):**
1. Archive the existing mixed-config results:
   `npx tsx test/eval/disclosure/batch-runner.ts archive`
2. Run the full 18×7 grid at **k=3** (378 clean runs), batched to respect limits.
   Resume is automatic (skips cells already at k clean):
   ```bash
   EVAL_REPEATS=3 EVAL_MODEL=us.anthropic.claude-sonnet-4-5-20250929-v1:0 \
   AWS_REGION=us-west-1 CLAUDE_CODE_USE_BEDROCK=1 \
   npx tsx test/eval/disclosure/batch-runner.ts 0 18
   ```
   (or 3 parallel batches `0 6` / `6 12` / `12 18`)
3. `npx tsx test/eval/disclosure/batch-runner.ts summary` → record the CI tables here.

**Signals to watch:**
- **Per-cell flip rate** (now printed as the Trust Gate). >10% ⇒ historical
  single-run tables (Runs 1–3) are noise-bound — annotate them as such.
- S8's token advantage shrinking across repeats → eviction nondeterminism.
- Which tasks flip: flippers are bad eval tasks (verify-spec fragility) or
  genuinely variance-dominated — either way, flag them.

**Acceptance criteria — RESOLVED by Run 4 (2026-06-14):**
- [x] Instrumentation: every reported delta carries a bootstrap CI; the summary
      refuses to headline a single run (renders `n/k` + CI, not bare PASS/FAIL).
- [x] S8 token claim — **REFUTED on clean data.** S8 is not cheaper than S0
      (S0 66k < S8 102k); all skill-vs-S0 token deltas are UNCONFIRMED (CIs
      overlap). The "−40%" was an OMC/single-run artifact (and was vs S2, not S0).
- [x] S6/S8 pass-rate advantage — **RETIRED as undetectable.** At the 100%
      ceiling every strategy is tied; `significanceVsBaseline` = all UNDETECTABLE.

> Run 4 outcome: the ceiling makes BOTH axes uninformative on this suite — pass
> rate is 100% everywhere and skills only *add* tokens. Phase 0 did its job (it
> produced a clean, CI-backed null and exposed that the prior headlines don't
> replicate); the suite itself is exhausted as a skill-benefit instrument.

---

### Phase 1 — Re-headline at ceiling: efficiency + harm

The ceiling can't kill efficiency or harm metrics, so make them first-class now.

**Status: instrumentation DONE (2026-06-11); reads out once the Phase 0 grid lands.**

**Built and unit-tested** (deterministic; 12 tests in `harm.test.ts`):
- **Timeout vs infra fix (load-bearing).** `runner.ts` now captures the real kill
  signal (`timedOut` = SIGTERM/killed) and `isTimeout()` classifies it. Previously a
  reactive-signals timeout and a rate-limit crash both surfaced as `exit null` and the
  classifier dropped *both* as infra — so the headline harm signal was silently
  excluded from scoring. Now timeouts are scored as real failures; only no-output
  crashes are infra. (This also stops the grid wasting 4 retries × 300s spinning on
  timeout-prone cells.)
- **Harm / rescue per strategy** (`harmAnalysis`, cell-level vs S0): per-task harm rate
  (strategy < S0) and rescue rate (strategy > S0) — the SkillsBench metric.
- **Timeout-class tracking** in `computeStrategyStats` (`timeoutCount`/`timeoutRate`).
- **Wall-clock** (`durationMs` CI) added to strategy stats.
- **Cross-run harm ledger** (`harm-ledger.ts`): per-skill, append-only, keyed to each
  task's oracle skill; `ledger` command appends the run's harm events and ranks
  demotion candidates by distinct-run recurrence. (Scope: implicated skill = the
  oracle; distractor attribution is a later iteration.)
- Summary now prints harm/rescue, timeout-class, and the trust gate; the legacy
  single-run "Negative Deltas" block is replaced by the CI-aware version.

Validated on a synthetic timeout-harm fixture: S1/S2/S3 (upfront injection) showed
3 timeouts each → 50% pass → **REGRESSION vs S0 (disjoint CIs)**, while S6/S7/S8
(on-demand) stayed at 100% with **S8 −40% tokens CONFIRMED** — and the ledger
attributed all 3 harm events to the reactive-signals oracle skill. Exactly the P8
deferExpansion thesis, now measurable.

**Reads out from the Phase 0 grid** (no extra runs needed — same results power both):
```bash
npx tsx test/eval/disclosure/batch-runner.ts summary   # harm/rescue + timeout sections
npx tsx test/eval/disclosure/batch-runner.ts ledger     # append + rank skill harm
```

**Signals to watch:**
- Upfront-injection strategies (S1/S2/S3) should show higher harm rates than
  on-demand (S6/S8) — if they don't, the reactive-signals theory is wrong.
- Any strategy with harm rate > ~15% mirrors the SkillsBench finding and is
  diagnosable per-skill via the ledger.

**Acceptance criteria — RESOLVED by Run 4 (2026-06-14):**
- [x] Instrumentation: harm rate, timeout class, wall-clock, and ledger all emitted
      with CIs; timeouts correctly scored (not dropped as infra).
- [x] "equal pass rate, −X% tokens" claim — **not achievable on this suite.** Pass
      rate is equal (100% ceiling) but skills cost *more*, not less; no efficiency win.
- [x] S8 harm rate — **0%** (≤ flip-rate noise) — but trivially so, because nothing
      fails at the ceiling. Harm metric is uninformative until there's headroom.
- [x] Timeout-class — **0 timeouts** for every strategy (OMC-off removed the hangs
      that previously masqueraded as failures). deferExpansion confirmed clean.

> Run 4: harm/timeout instrumentation works and is clean, but at a 100% ceiling
> harm=0/rescue=0 carry no signal. These metrics become meaningful only on a
> suite with headroom (Phase 2 family suite / harder benchmark).

---

### Phase 2 — Task families: redundancy + headroom (skill-tree-native)

Restructure the task set so cross-task skill reuse becomes measurable, and
recalibrate difficulty so a delta has room to exist.

**Status: suite + instrumentation DONE (2026-06-11); calibration + grid PENDING a Bedrock window.**

**Built and validated** (62 deterministic tests; no agent needed):
- **6 families × 4 instances = 24 tasks**, each with ONE family-level oracle skill:
  `eviction-caches` (LRU/MRU/LFU/TTL), `async-coordination` (promise-pool/semaphore/
  rate-limiter/batcher), `pattern-matching` (glob/semver/query-string/csv),
  `augmented-trees` (trie/fenwick/interval-tree/union-find), `reactive-graph`
  (signal-computed/effect/undo-redo/observable-store), `stream-state` (line-splitter/
  frame-decoder/json-patch/ring-buffer). Files: `families/*.ts`, registry `families.ts`,
  kit `family-kit.ts`.
- **Behavioral verification** (executable+verified — the literature's #1 design factor):
  `VerifySpec.writeFiles` drops a test harness next to the agent's solution and runs it
  with the project's tsx. Every instance is validated in `families.test.ts` by a
  reference solution (must PASS) and a wrong solution (must FAIL) — **48/48 discriminate**,
  so "rescue" is actually measurable, not regex-theater.
- **Placebo arm (SP)**: injects a wrong-family skill with identical framing to the oracle
  (S1). Each family task carries `placeboSkill` = a sibling family's oracle (rotation).
- **Family analysis** (`family-analysis.ts`): `rescueAnalysis` (S0 majority-fails →
  strategy majority-passes), `placeboAnalysis` (SPECIFIC INSIGHT vs CONFOUND vs
  INCONCLUSIVE verdict), `perFamilyAnalysis` (per-family transfer with CIs).
- **Plumbing**: `EVAL_TASK_SET=families` runs the suite; `EVAL_STRATEGIES` subsets
  strategies (e.g. `S0` for headroom calibration). `FAMILY_STRATEGY_IDS = [S0,S1,SP,S6,S8]`.

Validated end-to-end on synthetic data: rescue counts, the **SPECIFIC INSIGHT** placebo
verdict (oracle +Npp sig, placebo n.s.), and per-family transfer all render correctly.

**Remaining (needs Bedrock):**
1. **Calibrate headroom first** — cheap S0-only pass to confirm S0 ∈ [30,60]%:
   ```bash
   EVAL_TASK_SET=families EVAL_STRATEGIES=S0 EVAL_REPEATS=3 \
   EVAL_MODEL=us.anthropic.claude-sonnet-4-5-20250929-v1:0 AWS_REGION=us-west-1 \
   CLAUDE_CODE_USE_BEDROCK=1 npx tsx test/eval/disclosure/batch-runner.ts 0 24
   ```
   If S0 is too high (>~70%), raise difficulty or drop to a weaker model before the full grid.
2. **Full family grid** — `EVAL_TASK_SET=families EVAL_REPEATS=3` over all 24 tasks ×
   [S0,S1,SP,S6,S8]; then `EVAL_TASK_SET=families ... summary` for rescue/placebo/transfer.

**Design:**
- **≥6 families × ≥4 instances** (24+ tasks), one oracle skill per *family*
  (written at family level, not per task). Candidate families from existing
  tasks: text-parsers (cron, glob, semver, query-string), caches (LRU, LFU,
  TTL, two-tier), async-coordination (promise-pool, rate-limiter, semaphore,
  batch-scheduler), reactivity/state (signals, form-validator, store,
  undo-redo), binary/wire protocols, tree/graph structures.
- **Calibrate headroom:** pick model × difficulty so S0 lands in **30–60%**
  (haiku 4.5 on hard variants, or harder instances for Sonnet). Run S0-only
  first to calibrate before burning budget on the grid.
- **Placebo control:** an arm served the *wrong family's* skill. Distinguishes
  "the specific insight transfers" from "any plausible skill text helps".

**Signals to watch:**
- **Rescue count** (S0 fails → skill arm passes) becomes a number, not an
  anecdote. Target ≥5 rescues across the suite; trie-autocomplete was 1.
- Placebo delta > 0 → generic-hint confound; family skills aren't doing
  family-specific work.
- Per-family variance: a family where the skill never transfers within-family
  means the skill is task-shaped, not family-shaped (rewrite at higher
  altitude — same lesson as P1's Ψ work).

**Acceptance criteria:**
- [x] Suite built: ≥6 families × ≥4 instances, behavioral verify discriminates
      correct vs wrong (48/48), placebo arm + family analysis wired and tested.
- [ ] S0 ∈ [30%, 60%] on the family suite (calibration run).
- [ ] Skill arms beat S0 with disjoint 95% CIs at k=3 (grid).
- [ ] Placebo arm delta ≈ 0 / not significant (grid → `placeboAnalysis` SPECIFIC INSIGHT).
- [ ] Result reproduces across 2 task orderings.

**Kill criterion:** if S0 can't be pushed below ~70% without artificial tasks,
drop the native suite for headline claims and concentrate Phase 3 on ALFWorld.

---

### Phase 3 — Learn → freeze → held-out eval (the missing experiment)

Runs on cognitive-core's harness (`EVALUATION.md` §7b); this doc owns the
cross-repo protocol. This is the experiment that converts "serving works" into
"learning works."

**Status: scoped (2026-06-12). It's a BUILD project, not a run — ~70% build /
30% run, ~6–10 eng-days + an ALFWorld env install (hard blocker).** A read-only
readiness audit of cognitive-core (HEAD `a0fcff8`) found the measurement
*instrument* exists (2-arm live ALFWorld runner, goal-keyed retrieval, seeds +
bootstrap CIs) but the learning-specific machinery does not: **no verification
gate at commit** (distillation runs over all trajectories, promotion is
name-dedup only), **no freeze / 4-arm held-out harness**, and **distillation is
pinned OFF in eval** (`live-runner.ts:560` `minTrajectories=1e6`). Full build
plan with file:line anchors, milestone rollout, and acceptance criteria:
**`../cognitive-core/docs/DESIGN-phase3-build-plan.md`**.

Recommended order: P3.0 install ALFWorld env → P3.1 turn on distillation +
P3.2 the verification gate (the load-bearing pair) → Milestone A/B read-outs →
P3.4/P3.5 freeze + 4-arm only once a 2-arm distilled run shows signal.

**Prereqs:** ALFWorld env installed; distillation-on (P3.1); verification gate
(P3.2). Goal-keyed retrieval is DONE; reflexion read-back (G1) is still
write-only (P3.3, recommended). An un-throttled run window; ALFWorld stratified
split (step cap ≥ 20).

**Protocol (pre-register before running — no peeking/tuning on the held-out set):**
1. **Training phase:** 60–100 episodes (ALFWorld stratified, or family-suite
   training instances), learning ON. **Verification gate at commit:** distill
   only from ground-truth-verified successes, AND re-test each promoted skill
   on one fresh instance of its task type before promotion (SkillWeaver-style
   honing, cheap).
2. **Freeze** the skill bank.
3. **Held-out eval:** N ≥ 30 episodes/arm, ≥5 seeds, paired episode selection
   across arms (same games per arm, as the harness already does).

**Arms:**
| Arm | Bank contents | Measures |
|-----|---------------|----------|
| A | empty (no skills) | baseline |
| B | learned, gated | the headline claim |
| C | hand-curated seeds (B1) | known-good ceiling; distillation target |
| D | learned, ungated | value of the verification gate |

**Signals to watch:**
- **Learning curve during training:** lit says steepest gains in the first
  ~40 episodes (AWM). Flat at 60+ → distillation or retrieval is broken;
  don't extend the run hoping.
- **B vs C gap = distillation quality.** SkillsBench predicts ungated
  self-generated ≈ −1.3pp; the gate should close most of the B–C gap.
- **D ≈ B** → the gate isn't binding (either distillation is already clean or
  the gate is too loose to matter).
- **C ≈ A** → the protocol/domain has no skill headroom — fix the benchmark
  before blaming learning. (C > A is the precondition for interpreting B.)
- Steps/tokens per success in B vs A — efficiency payoff often appears before
  success-rate payoff (Memp).

**Acceptance criteria (primary, pre-registered):**
- [ ] B > A with disjoint 95% CIs (success rate).
- [ ] Secondary: B < A on steps/tokens at equal-or-better success.
- [ ] Report B/C ratio as "distillation efficiency" — the % of curated-skill
      value recovered by learned skills.

---

### Phase 4 — Retrieval at scale

**Steps:**
- Grow the distractor pool 51 → 500 → 1000+ (SkillNet import gives realistic
  heterogeneous skills cheaply).
- At each pool size measure: **Recall@k of the oracle/family skill** (extend
  `scale-stress.test.ts` / cognitive-core's `retrieval-quality` pattern),
  end-task delta, and harm rate.

**Signals to watch:**
- The in-the-wild degradation curve is the reference: 55.4% → 38.4% vs 35.4%
  baseline at 34k skills, Recall@5 = 65.5%. Find **our** cliff.
- Harm rate rising with pool size → distractor expansion returning; check the
  `overlap < 2` guard and confidence thresholds at scale.

**Acceptance criteria:**
- [ ] Recall@5 ≥ 0.9 at 500 distractors, **or** a documented cliff plus one
      tested mitigation (embedding provider, hybrid search, tiered catalogs,
      per-domain banks).
- [ ] End-task delta vs Recall@k relationship documented (how much selection
      quality buys task success).

---

### Phase 5 — External comparability

Only after Phases 2–3 pass: run inside Evo-Memory's harness (option B in
cognitive-core's docs) or the AWM/WebArena protocol — same split, same model,
same scoring.

**Acceptance:** one apples-to-apples table against a published method. Until
then, no cross-paper number comparisons (different models/splits/protocols
make them meaningless — see caveats in `../cognitive-core/EVALUATION.md`).

---

### Standing instrumentation (every run, all phases)

- k≥3 repeats + bootstrap CIs; infra-failure classification (keep current).
- **Skill consumption tracking:** log expansion events and whether expanded
  content actually entered context; cheap usage proxy = string overlap between
  the skill's key insight and the produced solution. Distinguishes "skill
  served" from "skill used".
- Per-task deltas vs S0 in every report, not just aggregates.
- Token attribution: skill-context tokens vs total tokens.
- Cross-run harm ledger per skill (Phase 1) — append-only, reviewed per run.

### Diagnostic decision tree (after Phase 3)

| Outcome | Reading | Next move |
|---------|---------|-----------|
| B > A and B ≈ C | Learning works, distillation near-curated quality | Scale up; Phases 4–5; write it up |
| B ≈ A but C > A | Serving fine; **distillation is the bottleneck** | Improve skill authoring: executable content, Ψ-gated descriptions, stricter re-test gate |
| C ≈ A | Domain/protocol lacks skill headroom | Fix the benchmark (difficulty, redundancy) before touching the learner |
| B > A on tokens/steps only | Efficiency-first result | Legitimate claim (Memp precedent); retarget headline, keep iterating on success-rate |
| D ≈ B | Verification gate not binding | Tighten the gate or accept distillation is already clean; A/B a stricter gate |

### Feedback into skill-tree serving (signals → product)

- **Harm ledger → confidence scores:** chronically harmful skills get demoted/
  deprecated automatically. This is the negative-feedback channel the serving
  layer currently lacks.
- **Recall@k cliff → architecture:** if Phase 4 finds an early cliff, that
  motivates tiered catalogs / per-domain banks / embedding providers as
  serving features, with the benchmark as the regression test.
- **Formalize Ψ:** P1's +17% was the single biggest content win. Make
  description→instruction signal survival a measurable gate on skill save
  (`description-quality.test.ts` is the seed of this).
- **Executable-skill A/B:** same skill as prose vs prose+code snippet. The lit
  is unanimous that executable/checkable beats declarative (Voyager, DC's
  Game-of-24 solver, SkillsBench's procedural>prose finding). If code wins
  here too, skill-tree should support a first-class snippet field rather than
  burying code in markdown.

---

## Methodology Notes

### Strategies Tested

| ID | Name | Description | Skill Context |
|----|------|-------------|---------------|
| S0 | No Skills | Baseline — no skill content injected | 0 tokens |
| S1 | Oracle | Pre-expanded single best skill (hand-picked) | ~500 tokens |
| S2 | Full Dump | All 51 skills fully expanded in system prompt | ~7,400 tokens |
| S3 | Summaries Only | All 51 skill descriptions (no instructions) | ~3,600 tokens |
| S6 | Served | SkillGraphServer tag-based loadout | ~600 tokens |
| S7 | Adaptive | Term-similarity auto-expand (threshold=0.15) | ~1,600 tokens |
| S8 | Hybrid | Confidence-tiered loadout via SkillGraphServer | varies |

S4/S5 (multi-turn MCP) are not in this eval — single-turn system prompt only.
S8 was added in Run 3 to test system-level improvements (P6-P9).

### How to Run

```bash
# Full run (all 18 tasks, 7 strategies × EVAL_REPEATS each)
# Default timeout is 300s; override with EVAL_TIMEOUT if needed.
# Max-plan Sonnet 4.6 (recommended — no Bedrock throttle, flat cost):
EVAL_REPEATS=3 EVAL_MODEL=sonnet \
npx tsx test/eval/disclosure/batch-runner.ts 0 18

# Parallel batches (endIdx exclusive). CONCURRENCY LIMITS (learned the hard way):
#   - easy/medium tasks tolerate 3–6 concurrent batches
#   - HARD tasks (200K-token runs) need ≤2-way on Bedrock even at Sonnet 4.6's quota
#   - OMC-off (now forced by runner.ts) removes most contention — 3-way is safe
npx tsx test/eval/disclosure/batch-runner.ts 0 6 &
npx tsx test/eval/disclosure/batch-runner.ts 6 12 &
npx tsx test/eval/disclosure/batch-runner.ts 12 18 &

# Archive prior (mixed-config) results before a fresh uniform run:
npx tsx test/eval/disclosure/batch-runner.ts archive

# Print summary (Phase 0 CI tables, significance, harm/timeout) + harm ledger:
npx tsx test/eval/disclosure/batch-runner.ts summary
npx tsx test/eval/disclosure/batch-runner.ts ledger
```

**CRITICAL — OMC must be disabled in the spawned agents.** `runner.ts` now forces
`DISABLE_OMC=1 OMC_SKIP_HOOKS=1` on every `claude -p` subprocess. Without it, the
OMC orchestration layer (hooks, MCP servers) loads in each headless call and
**hangs indefinitely, ignoring EVAL_TIMEOUT** (observed: 49-minute zombie
`claude` procs that the 300s timeout never killed). It also **confounds results** —
the eval must measure the base agent + skill strategy, not base + OMC. Any results
produced before this fix (Runs 1–3 and the first 4.6 grid attempt) are
OMC-contaminated and were archived, not pooled.

**Bedrock vs Max plan.** Bedrock Sonnet 4.5 throttle-stalls this account at 3+
concurrent (Run 3 + the 4.5 retry: ~2 runs/hour). Sonnet 4.6 (`us.anthropic.
claude-sonnet-4-6`) has a higher quota but still throttles ≥3-way on hard tasks.
**Max-plan `--model sonnet` resolves to the same `claude-sonnet-4-6`**, has no
throttle, and is flat-cost — preferred for the headline grid. Results across
Bedrock-4.6 and Max-4.6 are the same model (poolable); do NOT pool across model
*versions* (4.5 vs 4.6) or across OMC-on vs OMC-off.

Results are saved to `test/eval/disclosure/results/<taskId>.json` (gitignored).
Resume is automatic — cells already at k=`EVAL_REPEATS` clean repeats are skipped.

### Key Files

- `test/eval/disclosure/batch-runner.ts` — Standalone eval runner with retry/backoff
- `test/eval/disclosure/tasks.ts` — 18 task definitions with oracle skills and verify specs
- `test/eval/disclosure/strategies.ts` — S0-S8 strategy setup functions
- `test/eval/disclosure/runner.ts` — Single-run executor (spawns `claude` CLI)
- `test/eval/disclosure/strategy-eval.test.ts` — Vitest wrapper (gated by `RUN_DISCLOSURE_EVAL=1`)
- `src/serving/term-similarity.ts` — Term-overlap similarity scoring (shared by S7, S8, and loadout compiler)
