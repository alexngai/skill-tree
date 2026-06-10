import { describe, it, expect } from 'vitest';

/**
 * Phase 3.5: Scale Stress Test
 *
 * Measures how progressive disclosure strategies perform as the skill
 * library grows. Tests whether the catalog and loadout layers prevent
 * attention dilution at scale.
 *
 * Based on:
 * - Lost in the Middle (arxiv 2307.03172): positional attention bias
 * - Scaling Laws of Skills (arxiv 2605.16508): logarithmic decay
 *
 * Enable with: RUN_DISCLOSURE_EVAL=1
 */

import { execSync } from 'child_process';
import { DISCLOSURE_TASKS, type DisclosureTask } from './tasks.js';
import { setupStrategy, type StrategyId } from './strategies.js';
import { runTaskWithStrategy, type DisclosureRunResult } from './runner.js';

const LIBRARY_SIZES = [20, 100, 500];
const SCALE_STRATEGIES: StrategyId[] = ['S2', 'S3', 'S6'];

function isClaudeInstalled(): boolean {
  try {
    execSync('which claude', { encoding: 'utf-8', stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

const shouldRun =
  process.env.RUN_DISCLOSURE_EVAL === '1' && isClaudeInstalled();

const describeOrSkip = shouldRun ? describe : describe.skip;

describeOrSkip('Phase 3.5: Scale Stress Test', () => {
  const allResults: (DisclosureRunResult & { librarySize: number })[] = [];

  it('runs tasks at varying library sizes', async () => {
    // Use medium tasks only (hard tasks take too long at scale)
    const tasks = DISCLOSURE_TASKS.filter(t => t.difficulty === 'medium');

    for (const task of tasks) {
      console.log(`\n========== Task: ${task.id} ==========`);

      for (const size of LIBRARY_SIZES) {
        console.log(`\n  Library size: ${size}`);

        for (const strategyId of SCALE_STRATEGIES) {
          const strategy = await setupStrategy(strategyId, task, size);
          console.log(`    ${strategyId} (${strategy.label})...`);

          const result = runTaskWithStrategy(task, strategy);
          allResults.push({ ...result, librarySize: size });

          console.log(
            `      ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} | ` +
            `skill ctx: ${result.skillContextTokens} | ${result.durationMs}ms`,
          );
        }
      }
    }

    // Summary table
    console.log('\n\n========== SCALE STRESS SUMMARY ==========\n');

    for (const strategyId of SCALE_STRATEGIES) {
      console.log(`\n${strategyId}:`);
      console.log('  Size  | Pass Rate | Avg Tokens | Avg Skill Ctx');
      console.log('  ' + '─'.repeat(55));

      for (const size of LIBRARY_SIZES) {
        const results = allResults.filter(
          r => r.strategyId === strategyId && r.librarySize === size,
        );
        if (results.length === 0) continue;

        const passCount = results.filter(r => r.passed).length;
        const avgTokens = Math.round(
          results.reduce((sum, r) => sum + r.tokenCost, 0) / results.length,
        );
        const avgCtx = Math.round(
          results.reduce((sum, r) => sum + r.skillContextTokens, 0) / results.length,
        );

        console.log(
          `  ${size.toString().padEnd(5)} | ` +
          `${passCount}/${results.length} (${(passCount / results.length * 100).toFixed(0)}%)`.padEnd(9) +
          ` | ${avgTokens.toString().padEnd(10)} | ${avgCtx}`,
        );
      }
    }

    // Scale crossover detection
    console.log('\n--- Scale Crossover Analysis ---');
    for (const size of LIBRARY_SIZES) {
      const s2Results = allResults.filter(r => r.strategyId === 'S2' && r.librarySize === size);
      const s6Results = allResults.filter(r => r.strategyId === 'S6' && r.librarySize === size);

      const s2Pass = s2Results.filter(r => r.passed).length;
      const s6Pass = s6Results.filter(r => r.passed).length;
      const s2Tokens = s2Results.length > 0
        ? Math.round(s2Results.reduce((sum, r) => sum + r.tokenCost, 0) / s2Results.length)
        : 0;
      const s6Tokens = s6Results.length > 0
        ? Math.round(s6Results.reduce((sum, r) => sum + r.tokenCost, 0) / s6Results.length)
        : 0;

      const betterStrategy = s6Pass > s2Pass ? 'S6' :
        s6Pass === s2Pass && s6Tokens < s2Tokens ? 'S6' : 'S2';

      console.log(
        `  Size ${size}: S2 ${s2Pass}/${s2Results.length} (${s2Tokens} tok) vs ` +
        `S6 ${s6Pass}/${s6Results.length} (${s6Tokens} tok) → ${betterStrategy} wins`,
      );
    }
  }, 600_000);

  it('S6 token cost grows sub-linearly with library size', () => {
    if (allResults.length === 0) return;

    const tokensBySize: Record<number, number[]> = {};
    for (const r of allResults.filter(r => r.strategyId === 'S6')) {
      if (!tokensBySize[r.librarySize]) tokensBySize[r.librarySize] = [];
      tokensBySize[r.librarySize].push(r.skillContextTokens);
    }

    const sizes = Object.keys(tokensBySize).map(Number).sort((a, b) => a - b);
    if (sizes.length < 2) return;

    const avgBySize = sizes.map(s => {
      const vals = tokensBySize[s];
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    });

    // S6 skill context should not grow linearly with library size
    // If it did, doubling the library would double the context
    const firstSize = sizes[0];
    const lastSize = sizes[sizes.length - 1];
    const sizeRatio = lastSize / firstSize;
    const tokenRatio = avgBySize[avgBySize.length - 1] / avgBySize[0];

    console.log(
      `\nS6 scaling: library ${firstSize}→${lastSize} (${sizeRatio}x), ` +
      `tokens ${Math.round(avgBySize[0])}→${Math.round(avgBySize[avgBySize.length - 1])} (${tokenRatio.toFixed(1)}x)`,
    );

    // Token growth should be less than size growth (sub-linear)
    expect(tokenRatio).toBeLessThan(sizeRatio);
  });
});
