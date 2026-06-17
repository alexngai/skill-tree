/**
 * Disclosure eval on swarmkit-eval — the skill-tree client entrypoint.
 *
 *   npx tsx test/eval/swarmkit/run.ts                       # all single-turn strategies, haiku, k=3
 *   EVAL_STRATEGIES=S0,S1,S6 EVAL_MODEL=sonnet npx tsx test/eval/swarmkit/run.ts
 *
 * Drives real `claude -p` agents (DISABLE_OMC) per (task × strategy × seed), grades behavioral
 * checkpoints, and reports the package's per-arm CIs + accuracy–token Pareto, plus harm-vs-S0.
 * Results are content-addressed under `.eval-cache/`, so re-running resumes.
 */
import {
  runEval,
  InProcessBackend,
  LocalResultStore,
  buildReport,
  renderMarkdownReport,
  harmAnalysis,
  type EvalConfig,
  type CellResult,
} from "swarmkit-eval";
import { DISCLOSURE_TASKS } from "../disclosure/tasks.js";
import { STRATEGY_IDS, STRATEGY_LABELS, type StrategyId } from "../disclosure/strategies.js";
import { disclosureBenchmark, strategyArms, DisclosureAdapter } from "./disclosure-bench.js";

const BASELINE: StrategyId = "S0";

/** Per-task pass rate for an arm (mean success over seeds), keyed by taskId. */
function taskRates(results: CellResult[], armId: string): Map<string, number> {
  const flags = new Map<string, number[]>();
  for (const r of results) {
    if (r.armId !== armId || r.status === "env_error") continue;
    (flags.get(r.taskId) ?? flags.set(r.taskId, []).get(r.taskId)!).push(r.status === "success" ? 1 : 0);
  }
  return new Map([...flags].map(([t, fs]) => [t, fs.reduce((a, b) => a + b, 0) / fs.length]));
}

async function main(): Promise<void> {
  const strategyIds = (process.env.EVAL_STRATEGIES?.split(",").map((s) => s.trim()) as StrategyId[]) ?? STRATEGY_IDS;
  const model = process.env.EVAL_MODEL ?? "haiku";
  const seeds = (process.env.EVAL_SEEDS?.split(",").map(Number)) ?? [1, 2, 3];
  const tasks = DISCLOSURE_TASKS;

  const benchmark = disclosureBenchmark({ tasks, strategyIds });
  const out = ".eval-cache/swarmkit-disclosure";
  const config: EvalConfig = {
    runId: "disclosure",
    configVersion: "v0",
    benchmark: benchmark.id,
    arms: strategyArms(strategyIds),
    models: [{ name: model }],
    seeds,
    backend: "in-process",
    concurrency: { cells: Number(process.env.EVAL_CONCURRENCY ?? 4), modelConnections: 4 },
    retry: { maxAttempts: 3, baseDelayMs: 1000 },
    output: { dir: out, trace: false },
  };

  const results = await runEval(config, {
    benchmark,
    backend: new InProcessBackend(),
    store: new LocalResultStore(out),
    adapter: new DisclosureAdapter({ model }),
  });

  const report = buildReport(results, config, { baselineArmId: BASELINE, accuracyMetric: "successRate" });
  process.stdout.write(renderMarkdownReport(report) + "\n");

  // Harm vs the S0 baseline: which strategies lowered the per-task pass rate (the harm-ledger signal).
  const base = taskRates(results, BASELINE);
  const taskIds = [...base.keys()];
  process.stdout.write("\n## Harm vs S0 (per-task pass-rate regressions)\n\n| Strategy | harm% | help% | harmed tasks |\n|---|--:|--:|---|\n");
  for (const sid of strategyIds) {
    if (sid === BASELINE) continue;
    const arm = taskRates(results, sid);
    const h = harmAnalysis(taskIds.map((t) => arm.get(t) ?? 0), taskIds.map((t) => base.get(t) ?? 0));
    const harmedTasks = h.harmed.map((i) => taskIds[i]).join(", ") || "—";
    process.stdout.write(`| ${sid} ${STRATEGY_LABELS[sid]} | ${(h.harmRate * 100).toFixed(0)}% | ${(h.helpRate * 100).toFixed(0)}% | ${harmedTasks} |\n`);
  }
}

main().catch((e) => {
  process.stderr.write(`[disclosure] ${e instanceof Error ? e.stack || e.message : String(e)}\n`);
  process.exit(1);
});
