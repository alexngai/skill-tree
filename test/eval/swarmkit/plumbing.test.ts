/**
 * Offline plumbing test for the swarmkit-eval disclosure integration. No live agent: a deterministic
 * MockAdapter realizes per-strategy success and writes the checkpoint file, so we validate the wiring —
 * real benchmark `load()` (per-task strategy rendering), strategies-as-arms, checkpoint grading, and
 * harm-vs-S0 — with zero tokens. The live path (DisclosureAdapter → claude) is exercised by run.ts.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runEval,
  buildReport,
  harmAnalysis,
  InProcessBackend,
  LocalResultStore,
  MockAdapter,
  type EvalConfig,
  type CellResult,
  type MockSpec,
} from "swarmkit-eval";
import type { Skill } from "../../../src/types.js";
import type { DisclosureTask } from "../disclosure/tasks.js";
import type { RawRun, TraceEvent } from "swarmkit-eval";
import { disclosureBenchmark, strategyArms, verifyCheckpoints, metricsOf } from "./disclosure-bench.js";

function skill(id: string): Skill {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: `desc ${id}`,
    instructions: `do ${id}`,
    author: "test",
    tags: ["t"],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    status: "active",
  };
}

function task(id: string): DisclosureTask {
  return {
    id,
    description: id,
    difficulty: "medium",
    prompt: `solve ${id}`,
    oracleSkill: skill(`${id}-oracle`),
    oracleSkillIds: [`${id}-oracle`],
    distractorTags: [],
    verify: { filesExist: ["solution.txt"] }, // mock writes this iff the strategy "passes"
  };
}

/** S0 baseline ~half, S1 always (helps), S3 never (harms) — paired by task via the mock's seeded draw. */
const spec: MockSpec = {
  successProb: (armId) => (armId === "S1" ? 1 : armId === "S3" ? 0 : 0.5),
  solve: (_t, pass) => (pass ? [{ path: "solution.txt", content: "ok" }] : []),
};

function rates(results: CellResult[], armId: string, taskIds: string[]): number[] {
  const flags = new Map<string, number[]>();
  for (const r of results) {
    if (r.armId !== armId) continue;
    (flags.get(r.taskId) ?? flags.set(r.taskId, []).get(r.taskId)!).push(r.status === "success" ? 1 : 0);
  }
  return taskIds.map((t) => {
    const fs = flags.get(t) ?? [];
    return fs.length ? fs.reduce((a, b) => a + b, 0) / fs.length : 0;
  });
}

describe("skill-tree disclosure eval on swarmkit-eval (offline plumbing)", () => {
  it("verifyCheckpoints maps a verify spec to sealed checkpoints incl. behavioral writeFiles", () => {
    const cps = verifyCheckpoints({
      filesExist: ["a.ts"],
      fileContains: [{ path: "a.ts", pattern: "export" }],
      commandSucceeds: ["node t.mjs"],
      writeFiles: [{ path: "t.mjs", content: "// harness" }],
    });
    expect(cps.map((c) => c.check.type)).toEqual(["fileExists", "fileContains", "cmd"]);
    const cmd = cps.find((c) => c.check.type === "cmd")!.check as { writeFiles?: unknown[] };
    expect(cmd.writeFiles).toHaveLength(1); // sealed harness rides on the cmd check
  });

  it("captures the S4 multi-turn strategy's MCP config in publicMetadata (load runs offline)", async () => {
    const bench = disclosureBenchmark({ tasks: [task("t0")] as DisclosureTask[], strategyIds: ["S4"], distractorCount: 2 });
    const tasks = await bench.load({});
    const pm = tasks[0]!.publicMetadata as { mcpByStrategy?: Record<string, { skills: unknown[]; strategyId: string }> };
    expect(pm.mcpByStrategy?.S4).toBeDefined(); // S4 → a skill-serving MCP config (the agent expands on demand)
    expect(pm.mcpByStrategy!.S4.strategyId).toBe("S4");
    expect(pm.mcpByStrategy!.S4.skills.length).toBeGreaterThan(0); // oracle + distractors served via MCP
  });

  it("metricsOf counts the agent's MCP disclosure-tool calls from the trajectory", () => {
    const tool = (name: string): TraceEvent => ({ type: "tool", ts: 0, name, input: {} });
    const raw: RawRun = {
      output: "",
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      durationMs: 1,
      trajectory: [
        tool("Bash"),
        tool("mcp__skill-tree-eval__expand_skill"),
        tool("mcp__skill-tree-eval__expand_skill"),
        tool("mcp__skill-tree-eval__browse_catalog"),
      ],
    };
    expect(metricsOf(raw)).toMatchObject({ toolCalls: 4, mcpToolCalls: 3, mcpExpandCalls: 2, mcpBrowseCalls: 1 });
  });

  it("runs the strategy×task matrix, grades checkpoints, and computes harm vs S0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "st-disc-"));
    const tasks = Array.from({ length: 8 }, (_, i) => task(`t${i}`));
    const strategyIds = ["S0", "S1", "S3"] as const;
    const benchmark = disclosureBenchmark({ tasks: tasks as DisclosureTask[], strategyIds: [...strategyIds], distractorCount: 4 });
    const config: EvalConfig = {
      runId: "disc-plumb",
      configVersion: "v0",
      benchmark: benchmark.id,
      arms: strategyArms([...strategyIds]),
      models: [{ name: "mock" }],
      seeds: [1, 2],
      backend: "in-process",
      concurrency: { cells: 4, modelConnections: 1 },
      output: { dir, trace: false },
    };

    const results = await runEval(config, {
      benchmark,
      backend: new InProcessBackend(),
      store: new LocalResultStore(dir),
      adapter: new MockAdapter(spec),
    });

    expect(results).toHaveLength(8 * 3 * 2); // tasks × strategies × seeds
    // S1 wrote solution.txt every time → every S1 cell passes its fileExists checkpoint.
    expect(results.filter((r) => r.armId === "S1").every((r) => r.status === "success")).toBe(true);
    expect(results.filter((r) => r.armId === "S3").every((r) => r.status === "failure")).toBe(true);

    const ids = tasks.map((t) => t.id);
    const s0 = rates(results, "S0", ids);
    const s1 = harmAnalysis(rates(results, "S1", ids), s0);
    const s3 = harmAnalysis(rates(results, "S3", ids), s0);

    expect(s1.harmRate).toBe(0); // S1 (always pass) never drops below baseline
    expect(s1.helpRate).toBeGreaterThan(0);
    expect(s3.harmRate).toBeGreaterThan(0); // S3 (always fail) harms every task S0 solved
    expect(s3.helpRate).toBe(0);

    // The report assembles with S0 as the paired baseline.
    const report = buildReport(results, config, { baselineArmId: "S0", accuracyMetric: "successRate" });
    expect(report.aggregates.find((a) => a.armId === "S1")!.successRate.mean).toBe(1);
  });
});
