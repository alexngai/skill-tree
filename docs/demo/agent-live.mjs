// Demo: a REAL Claude Code agent discovering and using skills via skill-tree.
//
// Seeds a throwaway project with a materialized skill bank, puts a `skill-tree`
// shim on PATH, then spawns the actual `claude` CLI (Claude Code) on a task and
// streams its real tool calls. The agent itself decides to search the library,
// read the relevant skill, and follow it — nothing here is scripted.
//
// Run from the repo root:  npm run build && node docs/demo/agent-live.mjs
import { spawn } from 'child_process';
import { createSkillBank, importLocalSkillDir } from '../../dist/index.mjs';
import chalk from 'chalk';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, 'dist', 'cli', 'index.js');
const MODEL = process.env.LIVE_AGENT_MODEL ?? 'sonnet';
const say = (s = '') => process.stdout.write(s + '\n');
const trunc = (s, n) => (s.length > n ? s.slice(0, n).trimEnd() + ' …' : s);

// 1. Throwaway project with a materialized skill bank -----------------------
// No materialization: the agent has ONLY the `skill-tree` CLI, so it must
// discover skills the skill-tree way (list / search / read) rather than via
// Claude Code's native .claude/skills auto-loading.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-agent-'));
const bank = createSkillBank({ storage: { basePath: dir, openSkillsCompatible: true } });
await bank.initialize();
await importLocalSkillDir(path.join(ROOT, 'docs', 'demo', 'skills'), bank);
await bank.shutdown();

// 2. `skill-tree` shim on PATH so the agent runs it by name -----------------
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'skill-tree'),
  `#!/usr/bin/env bash\nexec node ${CLI} --path ${dir} "$@"\n`);
fs.chmodSync(path.join(bin, 'skill-tree'), 0o755);

// 3. The task + the only hint the agent gets --------------------------------
const task =
  "I need to add tests to a React component and want to follow our team's conventions. " +
  'Check our skill library for a relevant skill, then summarize the approach it recommends.';
const system =
  'This project keeps reusable engineering skills in a versioned library. Discover them ' +
  'with the `skill-tree` CLI: `skill-tree list`, `skill-tree search <query>`, and ' +
  '`skill-tree read <id>` to load a skill\'s full instructions. When given a task, first ' +
  'search the library for a relevant skill and follow its guidance. Your final answer must be ' +
  'VERY SHORT: name the skill you used and give at most 3 one-line bullets. No preamble, no closing question.';

say('');
say('  ' + chalk.magenta.bold('skill-tree') + chalk.dim(`  ·  real Claude Code agent  ·  model: ${MODEL}`));
say('  ' + chalk.dim('task: ') + chalk.white(trunc(task, 96)));
say('');

const args = [
  '-p', task, '--output-format', 'stream-json', '--verbose',
  '--model', MODEL, '--dangerously-skip-permissions',
  '--allowedTools', 'Bash', '--append-system-prompt', system,
];
const child = spawn('claude', args, {
  cwd: dir,
  env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: '1' },
});

let buf = '';
const render = (ev) => {
  if (ev.type === 'assistant' && ev.message?.content) {
    for (const b of ev.message.content) {
      if (b.type === 'text' && b.text.trim()) {
        say('  ' + chalk.cyan('🤖 agent  ') + chalk.white(trunc(b.text.trim().replace(/\s+/g, ' '), 100)));
      } else if (b.type === 'tool_use' && b.name === 'Bash') {
        const cmd = (b.input?.command ?? '').replace(/\s+/g, ' ');
        const st = cmd.includes('skill-tree');
        say('  ' + chalk.green('$ ') + (st ? chalk.green.bold(cmd) : chalk.white(cmd)));
      }
    }
  } else if (ev.type === 'user' && ev.message?.content) {
    for (const b of ev.message.content) {
      if (b.type === 'tool_result') {
        const out = (typeof b.content === 'string' ? b.content
          : (b.content ?? []).map((c) => c.text ?? '').join('\n')).trim();
        const lines = out.split('\n').map((l) => l.trim())
          .filter((l) => l && !l.startsWith('Base directory:') && !/^-{3,}$/.test(l));
        const shown = lines.slice(0, 2).join('   ·   ');
        if (shown) say('    ' + chalk.dim(trunc(shown, 100)));
      }
    }
  } else if (ev.type === 'result' && ev.subtype === 'success') {
    say('');
    say('  ' + chalk.magenta('✓ answer  ') + chalk.white(ev.result.trim().replace(/\n/g, '\n            ')));
  }
};
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (line.trim()) { try { render(JSON.parse(line)); } catch { /* ignore */ } }
  }
});
child.on('close', () => {
  say('');
  fs.rmSync(dir, { recursive: true, force: true });
});
