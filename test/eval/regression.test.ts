/**
 * CI Regression Tests
 *
 * Fast smoke tests for evaluation framework health.
 * No CLI needed — runnable in CI on every commit.
 *
 * For full Phase 1 benchmarks, run:
 *   npx vitest run test/eval/token-budget.test.ts
 *   npx vitest run test/eval/retrieval-recall.test.ts
 *   npx vitest run test/eval/scaling-curve.test.ts
 */

import { describe, it, expect } from 'vitest';
import { DISCLOSURE_TASKS } from './disclosure/tasks.js';
import { computePsi, getEnrichedDescription } from './disclosure/description-quality-utils.js';
import { setupS7, setupStrategy } from './disclosure/strategies.js';
import baseline from './fixtures/baselines/phase1.json';
import { MemoryStorageAdapter, SkillGraphServer, LoadoutCompiler, CatalogRenderer } from '../../src/index.js';
import { generateTargetAndDistractors, generateSkillBank } from './fixtures/skill-generators.js';
import { compareBaseline } from './compare-baseline.js';

describe('CI Regression: Evaluation Framework', () => {

  it('all tasks have oracle skills with non-empty instructions', () => {
    for (const task of DISCLOSURE_TASKS) {
      expect(task.oracleSkill.instructions.length).toBeGreaterThan(50);
      expect(task.oracleSkillIds.length).toBeGreaterThanOrEqual(1);
      expect(task.distractorTags.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('task set covers all difficulty tiers', () => {
    const easy = DISCLOSURE_TASKS.filter(t => t.difficulty === 'easy');
    const medium = DISCLOSURE_TASKS.filter(t => t.difficulty === 'medium');
    const hard = DISCLOSURE_TASKS.filter(t => t.difficulty === 'hard');
    expect(easy.length).toBeGreaterThanOrEqual(2);
    expect(medium.length).toBeGreaterThanOrEqual(3);
    expect(hard.length).toBeGreaterThanOrEqual(7);
    console.log(`Tasks: ${easy.length} easy, ${medium.length} medium, ${hard.length} hard (${DISCLOSURE_TASKS.length} total)`);
  });

  it('enriched descriptions (D3) achieve Ψ ≥ 40%', () => {
    const d2Values: number[] = [];
    const d3Values: number[] = [];

    for (const task of DISCLOSURE_TASKS) {
      if (task.difficulty === 'easy') continue;
      const d2 = computePsi(task, task.oracleSkill.description);
      const d3 = computePsi(task, getEnrichedDescription(task.oracleSkill));
      if (d2.total > 0) {
        d2Values.push(d2.psi);
        d3Values.push(d3.psi);
      }
    }

    const avgD2 = d2Values.reduce((s, v) => s + v, 0) / d2Values.length;
    const avgD3 = d3Values.reduce((s, v) => s + v, 0) / d3Values.length;
    console.log(`Ψ (D2): ${(avgD2 * 100).toFixed(1)}% | Ψ (D3): ${(avgD3 * 100).toFixed(1)}%`);

    expect(avgD3).toBeGreaterThanOrEqual(0.4);
    expect(avgD2).toBeGreaterThanOrEqual(0.2);
  });

  it('all non-easy tasks have critical instructions defined', () => {
    for (const task of DISCLOSURE_TASKS) {
      if (task.difficulty === 'easy') continue;
      const result = computePsi(task, task.oracleSkill.instructions);
      expect(result.total).toBeGreaterThanOrEqual(2);
      // Multi-skill tasks may reference keywords from other oracle skills
      // so checking psi only on the primary oracle skill isn't meaningful
      if (task.oracleSkillIds.length === 1) {
        expect(result.psi).toBeGreaterThanOrEqual(0.5);
      }
    }
  });

  it('multi-skill tasks reference multiple oracle skill IDs', () => {
    const multiSkill = DISCLOSURE_TASKS.filter(t => t.oracleSkillIds.length > 1);
    expect(multiSkill.length).toBeGreaterThanOrEqual(3);
    console.log(`Multi-skill tasks: ${multiSkill.map(t => t.id).join(', ')}`);
  });

  it('verification specs are defined for all tasks', () => {
    for (const task of DISCLOSURE_TASKS) {
      expect(task.verify.filesExist?.length ?? 0).toBeGreaterThanOrEqual(1);
      expect(task.verify.fileContains?.length ?? 0).toBeGreaterThanOrEqual(2);
    }
  });

  it('S7 auto-expands oracle skill for non-easy tasks', async () => {
    let oracleExpanded = 0;
    let total = 0;

    for (const task of DISCLOSURE_TASKS) {
      if (task.difficulty === 'easy') continue;
      const setup = await setupS7(task, 20);
      const hasOracle = setup.systemPromptAppendix.includes(`id="${task.oracleSkill.id}" state="expanded"`);
      if (hasOracle) oracleExpanded++;
      total++;
    }

    const rate = oracleExpanded / total;
    console.log(`S7 oracle auto-expand rate: ${oracleExpanded}/${total} (${(rate * 100).toFixed(0)}%)`);
    expect(rate).toBeGreaterThanOrEqual(0.5);
  });

  it('S7 produces fewer tokens than S2 full dump', async () => {
    const task = DISCLOSURE_TASKS.find(t => t.difficulty === 'hard')!;
    const s2 = await setupStrategy('S2', task, 50);
    const s7 = await setupStrategy('S7', task, 50);

    console.log(`S2 tokens: ${s2.skillContextTokens} | S7 tokens: ${s7.skillContextTokens}`);
    expect(s7.skillContextTokens).toBeLessThan(s2.skillContextTokens);
  });

  it('phase1 baseline data is structurally valid', () => {
    expect(baseline.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(baseline.tokenBudget.catalogOverview).toBeDefined();
    expect(baseline.retrievalRecall.tagRecallAt15).toBeDefined();
    expect(baseline.scalingCurve.tagRecallAt15).toBeDefined();
    expect(baseline.descriptionQuality.psiD3Average).toBeGreaterThanOrEqual(0.4);

    const s0 = baseline.cliValidation.harderTasksS0Baseline;
    expect(s0.passRate).toBeLessThan(0.5);
    const results = Object.values(s0.results);
    const passCount = results.filter(r => r === 'pass').length;
    expect(passCount / results.length).toBeCloseTo(s0.passRate, 1);
  });

  it('S7 does not over-expand distractors', async () => {
    const harderTasks = DISCLOSURE_TASKS.filter(t => t.difficulty === 'hard');
    let totalDistraExpanded = 0;
    let totalTasks = 0;

    for (const task of harderTasks.slice(0, 5)) {
      const setup = await setupS7(task, 50);
      const expandedMatches = setup.systemPromptAppendix.match(/state="expanded"/g) ?? [];
      const oracleExpanded = setup.systemPromptAppendix.includes(`id="${task.oracleSkill.id}" state="expanded"`);
      const distractorExpanded = expandedMatches.length - (oracleExpanded ? 1 : 0);
      totalDistraExpanded += distractorExpanded;
      totalTasks++;
    }

    const avgDistractorExpansion = totalDistraExpanded / totalTasks;
    console.log(`S7 avg distractor expansions per task: ${avgDistractorExpansion.toFixed(1)}`);
    expect(avgDistractorExpansion).toBeLessThan(10);
  });

  it('token budget has not regressed vs baseline', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    const skills = generateSkillBank(100);
    for (const s of skills) await storage.saveSkill(s);

    const catalogRenderer = new CatalogRenderer(storage);
    const overviewXml = await catalogRenderer.renderOverview();
    const catalogTokens = Math.ceil(overviewXml.length / 4);

    const results = compareBaseline(baseline as any, {
      tokenBudget: {
        catalogOverview: { '100': catalogTokens },
        findAndLoad1: {},
        flatDumpSummaries: {},
        tokenSavingsRatio: {},
      },
    });

    const failures = results.filter(r => r.severity === 'failure');
    if (failures.length > 0) {
      console.log('Token budget regressions:', failures.map(f => f.message).join('; '));
    }
    expect(failures.length).toBe(0);
  });

  it('BM25 search recall has not regressed (spot check)', async () => {
    const { targets, distractors } = generateTargetAndDistractors(20, 80);
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    for (const s of [...targets, ...distractors.slice(0, 80)]) {
      await storage.saveSkill(s);
    }

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    const cacheResults = await server.agentSearchSkills('caching strategies with Redis and invalidation', 15);
    expect(cacheResults.length).toBeGreaterThan(0);
    expect(cacheResults[0].id).toContain('caching');

    const authResults = await server.agentSearchSkills('authentication OAuth JWT session', 15);
    expect(authResults.length).toBeGreaterThan(0);
    expect(authResults[0].id).toContain('auth');
  });
});
