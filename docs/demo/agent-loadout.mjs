// Demo: an agent using skill-tree's serving layer.
// The orchestrator compiles a task-specific loadout from a larger bank; the agent
// browses a compact catalog, expands the one skill it needs, and its dependency
// comes along automatically via the relationship graph — all within a bounded
// number of expanded skills.
//
// Run from the repo root:  npm run build && node docs/demo/agent-loadout.mjs
import { createSkillBank } from '../../dist/index.mjs';
import chalk from 'chalk';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s = '') => process.stdout.write(s + '\n');

const skill = (id, name, description, instructions, opts = {}) => ({
  id, name, version: '1.0.0', description, instructions,
  tags: opts.tags ?? [], status: 'active',
  createdAt: new Date(), updatedAt: new Date(),
  taxonomy: opts.taxonomy, relationships: opts.relationships,
});

const bank = createSkillBank({ storage: { type: 'memory' } });
await bank.initialize();
await bank.importSkills([
  skill('react-component-testing', 'React Component Testing',
    'Test React components with Testing Library — render, query by role, assert on behavior.',
    '# React Component Testing\nTest what the user sees. render(), getByRole(), userEvent…',
    { tags: ['react', 'testing'],
      taxonomy: { primaryPath: ['Development', 'Frontend', 'Testing'] },
      relationships: [{ targetSkillId: 'jest-setup', type: 'depends_on', confidence: 0.9 }] }),
  skill('jest-setup', 'Jest Setup',
    'Configure Jest for a TypeScript project — ts-jest, module mapping, coverage thresholds.',
    '# Jest Setup\nInstall ts-jest, map path aliases, gate CI with coverageThreshold…',
    { tags: ['jest', 'testing', 'config'], taxonomy: { primaryPath: ['Development', 'Testing'] } }),
  skill('vitest-migration', 'Vitest Migration',
    'Migrate a Jest suite to Vitest — config, globals, and mock API differences.',
    '# Migrate Jest → Vitest\nvi.fn(), vi.mock(), globals: true…',
    { tags: ['vitest', 'testing'],
      relationships: [{ targetSkillId: 'jest-setup', type: 'alternative', confidence: 0.7 }] }),
  skill('typescript-esm-import-fix', 'TypeScript ESM Import Fix',
    'Fix TypeScript ES module import errors by adding .js extensions to relative imports.',
    '# ESM imports\nAdd .js to relative imports, even for .ts files…', { tags: ['typescript', 'esm'] }),
  skill('postgres-index-tuning', 'Postgres Index Tuning',
    'Diagnose a slow Postgres query and add the right index using EXPLAIN ANALYZE.',
    '# Index tuning\nEXPLAIN (ANALYZE, BUFFERS), add a targeted index…', { tags: ['postgres', 'database'] }),
]);

const { server } = await bank.createServingLayer({
  maxExpanded: 3,
  autoExpandRelated: true,
  // Keep everything collapsed until the agent explicitly expands, so the
  // graph cascade is visible rather than pre-applied.
  confidenceThresholds: { expandAbove: 1.1, includeAbove: 0 },
});

const catalog = (note = {}) => {
  for (const s of server.agentListLoadout().available) {
    const mark = s.expanded ? chalk.green('●') : chalk.dim('○');
    const tag = s.expanded ? chalk.green('  [expanded]') : '';
    const via = note[s.id] ? chalk.green(`  ← ${note[s.id]}`) : '';
    say(`     ${mark} ${chalk.white(s.id)}${tag}${via}`);
    say(`       ${chalk.dim(s.description)}`);
  }
};

say('');
say('  ' + chalk.magenta.bold('skill-tree') + chalk.dim('  ·  agent serving-layer session'));
say('  ' + chalk.dim('bank: 5 skills   ·   budget: at most 3 expanded at once'));
say('');
await sleep(1500);

const task = 'Add tests to a React component';
say('  ' + chalk.cyan('▸ orchestrator') + chalk.dim('  server.setLoadout({ task: ') + chalk.yellow(`"${task}"`) + chalk.dim(', tags: ["testing"] })'));
await server.setLoadout({ taskDescription: task, tags: ['testing'] });
await sleep(1200);
const n = server.agentListLoadout().available.length;
say('  ' + chalk.dim(`    narrowed 5 skills → ${n}. the agent sees summaries only:`));
say('');
catalog();
say('');
await sleep(2800);

say('  ' + chalk.cyan('▸ agent') + chalk.dim('  server.agentExpandSkill(') + chalk.yellow('"react-component-testing"') + chalk.dim(')'));
server.agentExpandSkill('react-component-testing');
await sleep(1100);
say('  ' + chalk.dim('    full instructions load — and the ') + chalk.green('depends_on') + chalk.dim(' edge auto-expands jest-setup:'));
say('');
catalog({ 'jest-setup': 'via depends_on' });
say('');
await sleep(2800);

const prompt = await server.renderSystemPrompt();
const expanded = server.agentListLoadout().available.filter((s) => s.expanded).length;
const tokens = Math.round(prompt.length / 4);
say('  ' + chalk.cyan('▸ context') + '  '
  + chalk.green(`${expanded} skills expanded`) + chalk.dim(`  ·  ~${tokens} tokens  ·  budget ${expanded}/3 used`));
say('  ' + chalk.dim('    only the relevant branch of the tree is in the context window.'));
say('');
await sleep(1600);

await bank.shutdown();
