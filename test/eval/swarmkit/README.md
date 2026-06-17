# skill-tree × swarmkit-eval

Runs skill-tree's progressive-disclosure eval through [**swarmkit-eval**](https://github.com/alexngai/swarmkit/tree/main/src/eval),
the centralized eval infra (skill-tree is a client). The disclosure eval is the canonical "focused
single-agent" eval the package was built for, so the mapping is near 1:1.

## The mapping

| disclosure eval | swarmkit-eval seam |
|---|---|
| a strategy **S0–S8** (`StrategySetup`) | an **Arm** (the independent variable) |
| a disclosure **task** | a **cell** (`task.prompt`); `verify` → sealed **checkpoints** |
| `filesExist` / `fileContains` | `fileExists` / `fileContains` checks |
| `commandSucceeds` + `writeFiles` (hidden behavioral harness) | a `cmd` check with `writeFiles` (seeded post-agent, sealed) |
| `claude -p` runner (`DISABLE_OMC=1`) | `DisclosureAdapter` (native `claude -p`, per-cell skill injection) |
| `stats.ts` bootstrap CIs / pass@k, budget curves | `meanCI` / `passAtK` / `paretoFrontier` |
| harm-vs-baseline | `harmAnalysis` (arm-vs-S0 per-task harm/help) |

Strategies render **per-task** (the task's oracle skill + distractors), so a strategy isn't a static
scaffold: `disclosureBenchmark.load()` precomputes each `(task, strategy)` system-prompt appendix into
`publicMetadata.appendixByStrategy`, and `DisclosureAdapter` injects the right one per cell from `arm.id`.

- `disclosure-bench.ts` — `disclosureBenchmark()` (the BenchmarkAdapter + verify→checkpoints), `strategyArms()`, `DisclosureAdapter`.
- `run.ts` — the live entrypoint: matrix → report (per-arm CIs + accuracy–token Pareto) + harm-vs-S0.
- `plumbing.test.ts` — offline wiring validation (mock SUT, zero tokens).

## What stays in skill-tree

The strategy renderers (`strategies.ts`), task definitions (`tasks.ts`), the skill bank, and the
cross-run **harm-ledger** (skill-governance: attributes harm to oracle skills, ranks demotion
candidates — it consumes swarmkit's per-cell results). swarmkit-eval owns the matrix, store/resume,
checkpoint grader, stats, Pareto, and the per-run `harmAnalysis`.

The legacy `test/eval/disclosure/{runner,batch-runner,stats,analysis}` harness **stays** until a live
parity run confirms the swarmkit path reproduces it (the eval is live `claude -p`, not offline-reproducible
like minimem's BM25 numbers). This is the swarmkit-backed path running alongside it.

## Run

`swarmkit-eval` is not published with the harm/behavioral-check additions yet, so link it (the sibling
checkout must be present; build its `dist` first):

```sh
( cd ../swarmkit/src/eval && npm run build )
ln -s ../../swarmkit/src/eval node_modules/swarmkit-eval     # from the skill-tree repo root

npx vitest run test/eval/swarmkit/plumbing.test.ts           # offline wiring check (excluded from `npm test`)
npx tsx test/eval/swarmkit/run.ts                            # live: all single-turn strategies, haiku, k=3
EVAL_STRATEGIES=S0,S1,S6 EVAL_MODEL=sonnet npx tsx test/eval/swarmkit/run.ts
```

The integration test is excluded from the default `npm test` (it needs the linked package). Once
`swarmkit-eval@^0.0.2` is published, declare it as a devDependency and drop the `test/eval/swarmkit/**`
exclude in `vitest.config.ts`.

> Scope note: single-turn strategies (S0–S3, S6–S8) render into the system prompt and work today. The
> multi-turn MCP strategies (S4/S5) need an agent↔MCP loop — a separate execution archetype (cf.
> cognitive-core's ALFWorld env loop), not yet wired.
