import { describe, it, expect } from 'vitest';

/**
 * Phase 3.3: Description Quality & Information Scent
 *
 * Tests whether skill descriptions carry enough "information scent"
 * for agents to make good routing decisions. Two components:
 *
 * 1. Instruction Survival Probability (Ψ) — unit test measuring how
 *    many critical instructions survive in the description (no CLI needed)
 *
 * 2. Routing accuracy — CLI test measuring whether agents can identify
 *    the right skill from summaries alone (gated by RUN_DISCLOSURE_EVAL=1)
 *
 * Based on:
 * - SkillRouter (arxiv 2603.22455): 31-44pp routing drop from hiding bodies
 * - Instruction Survival (arxiv 2603.23527): Ψ metric
 * - Information Foraging (arxiv 2505.09316): information scent concept
 */

import { execSync } from 'child_process';
import { DISCLOSURE_TASKS } from './tasks.js';
import { generateSkillBank } from '../fixtures/skill-generators.js';
import { computePsi, getEnrichedDescription } from './description-quality-utils.js';

export { computePsi, getEnrichedDescription };

describe('Phase 3.3: Description Quality', () => {

  describe('Instruction Survival Probability (Ψ)', () => {
    it('measures Ψ for each task at description, enriched, and instruction levels', () => {
      console.log('\n--- Instruction Survival Probability (Ψ) ---\n');
      console.log('Task                 | Ψ (D2)   | Ψ (D3)   | Ψ (D4)   | Survived D2/D3/D4 | Total');
      console.log('─'.repeat(100));

      const psiResults: { taskId: string; psiDesc: number; psiEnriched: number; psiInstr: number }[] = [];

      for (const task of DISCLOSURE_TASKS) {
        if (task.difficulty === 'easy') continue;

        const descResult = computePsi(task, task.oracleSkill.description);
        const enrichedDesc = getEnrichedDescription(task.oracleSkill);
        const enrichedResult = computePsi(task, enrichedDesc);
        const instrResult = computePsi(task, task.oracleSkill.instructions);

        psiResults.push({
          taskId: task.id,
          psiDesc: descResult.psi,
          psiEnriched: enrichedResult.psi,
          psiInstr: instrResult.psi,
        });

        console.log(
          `${task.id.padEnd(20)} | ${descResult.psi.toFixed(2).padStart(8)} | ` +
          `${enrichedResult.psi.toFixed(2).padStart(8)} | ` +
          `${instrResult.psi.toFixed(2).padStart(8)} | ` +
          `${descResult.survived}/${enrichedResult.survived}/${instrResult.survived}`.padStart(17) + ` | ` +
          `${descResult.total.toString().padStart(5)}`,
        );
      }

      const avgPsiDesc = psiResults.reduce((sum, r) => sum + r.psiDesc, 0) / psiResults.length;
      const avgPsiEnriched = psiResults.reduce((sum, r) => sum + r.psiEnriched, 0) / psiResults.length;
      const avgPsiInstr = psiResults.reduce((sum, r) => sum + r.psiInstr, 0) / psiResults.length;
      console.log(`\nAverage Ψ (D2 description): ${(avgPsiDesc * 100).toFixed(1)}%`);
      console.log(`Average Ψ (D3 enriched):    ${(avgPsiEnriched * 100).toFixed(1)}%`);
      console.log(`Average Ψ (D4 instructions): ${(avgPsiInstr * 100).toFixed(1)}%`);
      console.log(`\nD3 lift over D2: +${((avgPsiEnriched - avgPsiDesc) * 100).toFixed(1)}pp`);

      expect(avgPsiInstr).toBeGreaterThanOrEqual(0.8);
    });

    it('enriched descriptions (D3) survive at least 40% of critical instructions', () => {
      const d2Values: number[] = [];
      const d3Values: number[] = [];

      for (const task of DISCLOSURE_TASKS) {
        if (task.difficulty === 'easy') continue;
        const d2 = computePsi(task, task.oracleSkill.description);
        const enriched = getEnrichedDescription(task.oracleSkill);
        const d3 = computePsi(task, enriched);
        if (d2.total > 0) {
          d2Values.push(d2.psi);
          d3Values.push(d3.psi);
        }
      }

      if (d3Values.length === 0) return;
      const avgD2 = d2Values.reduce((sum, v) => sum + v, 0) / d2Values.length;
      const avgD3 = d3Values.reduce((sum, v) => sum + v, 0) / d3Values.length;
      console.log(`\nAverage D2 Ψ: ${(avgD2 * 100).toFixed(1)}% | Average D3 Ψ: ${(avgD3 * 100).toFixed(1)}% (target: ≥40%)`);
      expect(avgD3).toBeGreaterThanOrEqual(0.4);
    });

    it('full instructions achieve Ψ ≥ 0.8', () => {
      const psiValues: number[] = [];

      for (const task of DISCLOSURE_TASKS) {
        if (task.difficulty === 'easy') continue;
        const result = computePsi(task, task.oracleSkill.instructions);
        if (result.total > 0) {
          psiValues.push(result.psi);
        }
      }

      if (psiValues.length === 0) return;
      const avgPsi = psiValues.reduce((sum, v) => sum + v, 0) / psiValues.length;
      expect(avgPsi).toBeGreaterThanOrEqual(0.8);
    });
  });

  describe('Description variant comparison', () => {
    it('measures token cost at each description depth', () => {
      console.log('\n--- Description Depth Token Comparison ---\n');
      console.log('Task                 | D0 (name) | D1 (+tags) | D2 (desc) | D3 (enriched) | D4 (full)');
      console.log('─'.repeat(100));

      for (const task of DISCLOSURE_TASKS) {
        if (task.difficulty === 'easy') continue;

        const skill = task.oracleSkill;
        const enriched = getEnrichedDescription(skill);
        const d0 = Math.ceil(skill.name.length / 4);
        const d1 = Math.ceil((skill.name + ' ' + skill.tags.join(', ')).length / 4);
        const d2 = Math.ceil((skill.name + ' ' + skill.description).length / 4);
        const d3 = Math.ceil((skill.name + ' ' + enriched).length / 4);
        const d4 = Math.ceil((skill.name + ' ' + skill.description + ' ' + skill.instructions).length / 4);

        console.log(
          `${task.id.padEnd(20)} | ${d0.toString().padStart(9)} | ` +
          `${d1.toString().padStart(10)} | ${d2.toString().padStart(9)} | ` +
          `${d3.toString().padStart(13)} | ` +
          `${d4.toString().padStart(9)}`,
        );
      }
    });
  });

  describe('Routing accuracy via CLI', () => {
    const shouldRunCli =
      process.env.RUN_DISCLOSURE_EVAL === '1' &&
      (() => {
        try {
          execSync('which claude', { encoding: 'utf-8', stdio: 'pipe' });
          return true;
        } catch {
          return false;
        }
      })();

    const itOrSkip = shouldRunCli ? it : it.skip;

    itOrSkip('agents can identify the correct skill from summaries', async () => {
      console.log('\n--- Routing Accuracy from Summaries ---\n');
      let correct = 0;
      let total = 0;

      for (const task of DISCLOSURE_TASKS) {
        if (task.difficulty === 'easy') continue;

        const distractors = generateSkillBank(20);
        const allSkills = [task.oracleSkill, ...distractors];
        const shuffled = allSkills.sort(() => Math.random() - 0.5);

        const summaryList = shuffled.map(s =>
          `- ID: ${s.id} | Name: ${s.name} | Description: ${s.description} | Tags: ${s.tags.join(', ')}`,
        ).join('\n');

        const prompt = [
          `Given the following task, identify which skill ID would be most helpful.`,
          `\nTask: ${task.prompt.slice(0, 300)}`,
          `\nAvailable skills:\n${summaryList}`,
          `\nRespond with ONLY the skill ID, nothing else.`,
        ].join('\n');

        try {
          const { execFileSync } = await import('child_process');
          const result = execFileSync('claude', [
            '-p', prompt,
            '--output-format', 'json',
            '--no-session-persistence',
            '--model', process.env.EVAL_MODEL ?? 'haiku',
          ], {
            encoding: 'utf-8',
            timeout: 30_000,
            env: { ...process.env, NO_COLOR: '1' },
          });

          const parsed = JSON.parse(result) as Record<string, unknown>;
          const answer = (typeof parsed.result === 'string' ? parsed.result : '').trim();
          const isCorrect = answer.includes(task.oracleSkill.id);
          if (isCorrect) correct++;
          total++;

          console.log(
            `  ${task.id}: ${isCorrect ? 'CORRECT' : 'WRONG'} ` +
            `(answered: ${answer.slice(0, 40)}, expected: ${task.oracleSkill.id})`,
          );
        } catch (e: any) {
          console.log(`  ${task.id}: ERROR — ${e.message?.slice(0, 100)}`);
          total++;
        }
      }

      if (total > 0) {
        const accuracy = correct / total;
        console.log(`\nRouting accuracy: ${correct}/${total} (${(accuracy * 100).toFixed(0)}%)`);
      }
    }, 300_000);
  });
});
