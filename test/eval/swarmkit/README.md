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

# offline wiring check (excluded from `npm test`; needs the linked package):
npx vitest run -c test/eval/swarmkit/vitest.config.ts

# live (Bedrock by default — reads ~/.aws/credentials; EVAL_BEDROCK=0 for ambient auth):
npx tsx test/eval/swarmkit/run.ts                            # single-turn strategies, k=3
EVAL_STRATEGIES=S4,S5 npx tsx test/eval/swarmkit/run.ts      # multi-turn MCP strategies
```

The integration test is excluded from the default `npm test` (it needs the linked package). Once a
`swarmkit-eval` with these additions is published, declare it as a devDependency, drop the
`test/eval/swarmkit/**` exclude in `vitest.config.ts`, and run via the default suite.

## Multi-turn strategies (S4/S5)

S4/S5 are **not** the harness-driven env-loop archetype (that's for ALFWorld/τ-bench). They're a single
`claude -p` agentic session with a **skill-serving MCP** (`expand_skill`/`collapse_skill`/`browse_catalog`)
— claude drives the tool loop internally. So they ride the same native path: for an S4/S5 cell the
`DisclosureAdapter` seeds an `mcp.json` (an absolute-`tsx` spawn of `../disclosure/mcp-server.ts` with the
task's skills) and adds `--mcp-config --strict-mcp-config` + the MCP tools to the allow-list. The per-task
MCP config is precomputed at `load()` into `publicMetadata.mcpByStrategy`.

**Live-validated** (2026-06-17): `EVAL_STRATEGIES=S4` on Bedrock-haiku across `lru-cache`,
`dependency-resolver`, `wire-protocol` → the MCP server connects (0 env-errors) and every task is solved.

`disclosureBenchmark.metricsOf(raw)` folds disclosure-tool-use diagnostics from the agent's trajectory
into `score.metrics` (→ per-arm CIs in the report's **Metrics** table): `toolCalls`, `mcpToolCalls`,
`mcpExpandCalls`, `mcpBrowseCalls`. It never affects pass/fail — it answers *"did the agent actually
expand, or solve directly?"*

The finding: across those three tasks **`mcpExpandCalls = 0`** — haiku solves each one directly from the
skill summaries already in the system-prompt appendix and never drills into a skill via the MCP. The tools
*are* reachable: a probe that explicitly instructs `list_skills` + `expand_skill` connects
(`status: "connected"`) and the server-side trace (`EVAL_MCP_TRACE_FILE`) records the `expand` on the
oracle skill. So the `0` is a genuine behavioral signal, not plumbing — **an S4 "success" on a familiar
task is *not* evidence the expand mechanism was exercised**, which is exactly the gap this diagnostic
closes. (The single-turn arms have no MCP, so they report `0` trivially.)
