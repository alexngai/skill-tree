/**
 * Run skill-tree's progressive-disclosure eval through **swarmkit-eval** (skill-tree as a client).
 * Maps the existing eval onto the package's seams:
 *   - a disclosure STRATEGY (S0–S8) is an **Arm** (the independent variable);
 *   - a disclosure TASK is a **cell**; its `verify` spec becomes sealed **checkpoints**
 *     (filesExist/fileContains → file checks; commandSucceeds → a `cmd` check, with the hidden
 *     behavioral-test harness seeded via the check's `writeFiles`, post-agent);
 *   - the SUT is `claude -p` driven by {@link DisclosureAdapter} (DISABLE_OMC, per-cell skill injection);
 *   - scoring is the built-in `checkpoint` grader; stats/Pareto/harm come from the package.
 *
 * Strategies render per-task skill context (the task's oracle skill + distractors), so a strategy is NOT
 * a static scaffold. We precompute each (task, strategy) system-prompt appendix at `load()` and stash it
 * in `publicMetadata.appendixByStrategy`; the adapter renders the right one per cell from `arm.id`.
 *
 * This is the swarmkit-backed path; the legacy `test/eval/disclosure/{runner,stats,analysis}` harness
 * stays until a live parity run confirms it (see README).
 */
import type {
  BenchmarkAdapter,
  EvalTask,
  Arm,
  Checkpoint,
  FileSeed,
  ExecutionAdapter,
  PublicCell,
  RunContext,
  RawRun,
} from "swarmkit-eval";
import { parseClaudeStream, classifyEnvError } from "swarmkit-eval";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { DisclosureTask, VerifySpec } from "../disclosure/tasks.js";
import { setupStrategy, STRATEGY_LABELS, type StrategyId, type McpStrategyConfig } from "../disclosure/strategies.js";

export const DISCLOSURE_BENCHMARK_ID = "skilltree-disclosure";

/** skill-tree's disclosure MCP server (the S4/S5 expand/collapse/browse tools), resolved from this module. */
const DEFAULT_MCP_SERVER = fileURLToPath(new URL("../disclosure/mcp-server.ts", import.meta.url));
/** Absolute `tsx` binary — claude spawns the MCP server from the cell's workdir, where `npx tsx` can't
 *  resolve skill-tree's tsx; an absolute path works regardless of cwd. */
const DEFAULT_TSX = resolve(dirname(DEFAULT_MCP_SERVER), "../../..", "node_modules/.bin/tsx");

/** A `verify` spec → sealed swarmkit checkpoints. The behavioral harness (`writeFiles`) rides on the
 *  `cmd` check so it's seeded after the agent finishes (the agent never saw it), then the command runs. */
export function verifyCheckpoints(v: VerifySpec): Checkpoint[] {
  const cps: Checkpoint[] = [];
  let n = 0;
  for (const path of v.filesExist ?? []) {
    cps.push({ id: `file:${path}`, weight: 1, check: { type: "fileExists", path } });
  }
  for (const { path, pattern } of v.fileContains ?? []) {
    cps.push({ id: `contains:${path}:${n++}`, weight: 1, check: { type: "fileContains", path, pattern } });
  }
  const writeFiles: FileSeed[] | undefined = v.writeFiles?.map((w) => ({ path: w.path, content: w.content }));
  for (const cmd of v.commandSucceeds ?? []) {
    cps.push({ id: `cmd:${n++}`, weight: 1, check: { type: "cmd", cmd, writeFiles } });
  }
  return cps;
}

/**
 * Disclosure-tool-use diagnostics from the agent's trajectory: how many MCP skill tools it called
 * (`expand_skill`, `browse_catalog`). For the S4/S5 multi-turn arms this is the "did the agent actually
 * expand, or just solve directly?" signal; the single-turn arms have no MCP tools so it's 0.
 */
export function metricsOf(raw: RawRun): Record<string, number> {
  const tools = raw.trajectory.filter((e) => e.type === "tool");
  const mcp = (suffix?: string) =>
    tools.filter((e) => e.type === "tool" && (suffix ? e.name === `mcp__skill-tree-eval__${suffix}` : e.name.startsWith("mcp__skill-tree-eval__"))).length;
  return {
    toolCalls: tools.length,
    mcpToolCalls: mcp(),
    mcpExpandCalls: mcp("expand_skill"),
    mcpBrowseCalls: mcp("browse_catalog"),
  };
}

export interface DisclosureBenchOpts {
  tasks: DisclosureTask[];
  /** The strategies under test (each becomes an Arm). Single-turn (S0–S3, S6–S8) inject into the system
   *  prompt; multi-turn (S4/S5) additionally get a skill-serving MCP via {@link DisclosureAdapter}. */
  strategyIds: StrategyId[];
  /** Distractor skills injected by served/dump strategies (deterministic by count). Default 51. */
  distractorCount?: number;
}

interface DisclosurePublicMetadata {
  /** Index signature so it satisfies `EvalTask.publicMetadata: Record<string, unknown>`. */
  [k: string]: unknown;
  difficulty: string;
  /** strategyId → the system-prompt appendix to inject (rendered offline at load). */
  appendixByStrategy: Record<string, string>;
  skillTokensByStrategy: Record<string, number>;
  /** strategyId → MCP config for the multi-turn strategies (S4/S5); absent for single-turn ones. */
  mcpByStrategy?: Record<string, McpStrategyConfig>;
}

/**
 * A swarmkit {@link BenchmarkAdapter} for the disclosure eval. `load()` precomputes every (task ×
 * strategy) appendix (strategies render per-task) into `publicMetadata`, so the adapter is a thin lookup.
 */
export function disclosureBenchmark(opts: DisclosureBenchOpts): BenchmarkAdapter {
  const distractorCount = opts.distractorCount ?? 51;
  return {
    id: DISCLOSURE_BENCHMARK_ID,
    execution: "native",
    grader: { kind: "checkpoint" },
    // Disclosure-tool-use diagnostics (the opentasks `metricsOf` pattern): derive MCP-tool-use scalars
    // from the agent's trajectory → fold into score.metrics → per-arm CIs. Answers "did the S4/S5 agent
    // actually expand skills, or solve directly?" — never affects pass/fail. 0 for the single-turn arms.
    metricsOf,
    async load(): Promise<EvalTask[]> {
      const out: EvalTask[] = [];
      for (const t of opts.tasks) {
        const appendixByStrategy: Record<string, string> = {};
        const skillTokensByStrategy: Record<string, number> = {};
        const mcpByStrategy: Record<string, McpStrategyConfig> = {};
        for (const sid of opts.strategyIds) {
          const s = await setupStrategy(sid, t, distractorCount);
          appendixByStrategy[sid] = s.systemPromptAppendix;
          skillTokensByStrategy[sid] = s.skillContextTokens;
          if (s.mcpConfig) mcpByStrategy[sid] = s.mcpConfig; // S4/S5 → an expand/collapse MCP server
        }
        const publicMetadata: DisclosurePublicMetadata = {
          difficulty: t.difficulty,
          appendixByStrategy,
          skillTokensByStrategy,
          ...(Object.keys(mcpByStrategy).length ? { mcpByStrategy } : {}),
        };
        out.push({ id: t.id, benchmark: DISCLOSURE_BENCHMARK_ID, prompt: t.prompt, publicMetadata, checkpoints: verifyCheckpoints(t.verify) });
      }
      return out;
    },
  };
}

/** Strategy ids → swarmkit Arms (the IV). The per-task appendix is applied by {@link DisclosureAdapter}. */
export function strategyArms(strategyIds: StrategyId[]): Arm[] {
  return strategyIds.map((id) => ({ id, label: STRATEGY_LABELS[id], scaffold: {} }));
}

export interface DisclosureAdapterOptions {
  /** Claude CLI model (alias like "haiku", or a Bedrock inference-profile id under Bedrock auth);
   *  default falls back to the cell's model name. */
  model?: string;
  allowedTools?: string;
  timeoutMs?: number;
  claudeBin?: string;
  /** Auth/env for the spawned `claude -p` — e.g. Bedrock: `CLAUDE_CODE_USE_BEDROCK=1` + AWS creds +
   *  `AWS_REGION`. Merged under `ctx.env` (which still wins). */
  env?: Record<string, string>;
  /** Absolute path to skill-tree's disclosure MCP server, for the S4/S5 multi-turn strategies.
   *  Default: `../disclosure/mcp-server.ts` resolved from this module. */
  mcpServerPath?: string;
  /** Absolute `tsx` binary used to run the MCP server. Default: skill-tree's `node_modules/.bin/tsx`. */
  tsxBin?: string;
}

/** Single-quote a shell argument safely. */
function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Drives headless `claude -p` for one disclosure cell, injecting the cell's strategy appendix (looked up
 * from `publicMetadata.appendixByStrategy[arm.id]`) as the system prompt. Mirrors swarmkit's
 * SandboxedCliAdapter but with the per-cell (per-strategy) appendix. `DISABLE_OMC` is forced (the Run 1–3
 * OMC confound). Output parsed via the package's stream-json parser.
 */
export class DisclosureAdapter implements ExecutionAdapter {
  readonly id = "disclosure-cli";
  readonly placement = "backend" as const;

  constructor(private readonly opts: DisclosureAdapterOptions = {}) {}

  async run(cell: PublicCell, ctx: RunContext): Promise<RawRun> {
    const ws = ctx.workspace;
    if (!ws) throw new Error("DisclosureAdapter requires a backend-provisioned workspace");
    const pm = (cell.task.publicMetadata ?? {}) as Partial<DisclosurePublicMetadata>;
    const appendix = pm.appendixByStrategy?.[cell.arm.id] ?? "";
    const mcpCfg = pm.mcpByStrategy?.[cell.arm.id]; // S4/S5: a skill-serving MCP the agent calls across turns
    const model = this.opts.model ?? cell.model.name ?? "haiku";
    let tools = this.opts.allowedTools ?? "Bash Read Write Edit Glob Grep";

    const dir = `.sbx/${cell.arm.id.replace(/[^\w.-]/g, "_")}`;
    const files: FileSeed[] = [{ path: `${dir}/prompt.txt`, content: cell.task.prompt }];
    if (appendix) files.push({ path: `${dir}/sys.txt`, content: appendix });

    // Multi-turn strategies (S4/S5): seed an MCP config so `claude -p` spawns the skill-serving stdio
    // server (expand/collapse/browse) and add its tools to the allow-list. The agent drives the tool loop
    // within its single agentic session — this is native + MCP, not the harness-driven env archetype.
    let mcpFlags = "";
    if (mcpCfg) {
      const mcpServer = this.opts.mcpServerPath ?? DEFAULT_MCP_SERVER;
      const mcpJson = {
        mcpServers: {
          "skill-tree-eval": {
            command: this.opts.tsxBin ?? DEFAULT_TSX,
            args: [mcpServer],
            env: {
              EVAL_MCP_SKILLS: JSON.stringify(mcpCfg.skills),
              EVAL_MCP_STRATEGY: mcpCfg.strategyId,
              EVAL_MCP_TAGS: JSON.stringify(mcpCfg.tags),
              EVAL_MCP_TASK_ID: mcpCfg.taskId,
              EVAL_MCP_TRACE_FILE: `${ws.root}/${dir}/mcp-trace.json`,
            },
          },
        },
      };
      files.push({ path: `${dir}/mcp.json`, content: JSON.stringify(mcpJson) });
      const names = ["list_skills", "expand_skill", "collapse_skill", ...(mcpCfg.strategyId === "S5" ? ["browse_catalog"] : [])];
      tools = `${tools} ${names.map((t) => `mcp__skill-tree-eval__${t}`).join(" ")}`;
      mcpFlags = ` --mcp-config ${dir}/mcp.json --strict-mcp-config`;
    }
    await ws.writeFiles(files);

    const claude = this.opts.claudeBin ?? "claude";
    let cmd =
      `${claude} -p "$(cat ${dir}/prompt.txt)" --output-format stream-json --verbose ` +
      `--model ${shq(model)} --allowedTools ${shq(tools)} --permission-mode bypassPermissions${mcpFlags}`;
    if (appendix) cmd += ` --append-system-prompt "$(cat ${dir}/sys.txt)"`;

    const env: Record<string, string> = {
      NO_COLOR: "1",
      DISABLE_OMC: "1",
      OMC_SKIP_HOOKS: "1",
      ...(this.opts.env ?? {}),
      ...(ctx.env ?? {}),
    };
    const start = Date.now();
    const r = await ws.run(cmd, { env, timeoutMs: this.opts.timeoutMs ?? 300_000 });
    const parsed = parseClaudeStream(r.stdout, model);
    const raw: RawRun = {
      output: parsed.output || r.stdout.slice(0, 2000),
      workdir: ws.root,
      usage: parsed.usage,
      trajectory: parsed.trajectory,
      durationMs: Date.now() - start,
    };
    if (parsed.isError || (r.exitCode !== 0 && !parsed.sawResult)) {
      const envErr = classifyEnvError(`${parsed.output} ${r.stderr}`, r.timedOut === true);
      if (envErr) raw.envError = envErr;
    }
    return raw;
  }
}
