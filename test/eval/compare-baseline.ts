/**
 * CI Regression Comparator
 *
 * Compares current evaluation results against stored baselines.
 * Detects regressions in token budget, retrieval recall, scaling,
 * and description quality metrics.
 *
 * Usage:
 *   npx tsx test/eval/compare-baseline.ts [--baseline path/to/baseline.json]
 */

import * as fs from 'fs';
import * as path from 'path';

interface Baseline {
  version: string;
  capturedAt: string;
  model: string;
  tokenBudget: {
    catalogOverview: Record<string, number>;
    findAndLoad1: Record<string, number>;
    flatDumpSummaries: Record<string, number>;
    tokenSavingsRatio: Record<string, number>;
  };
  retrievalRecall: {
    tagRecallAt15: Record<string, number>;
    searchRecallAt15: Record<string, number>;
  };
  scalingCurve: {
    tagRecallAt15: Record<string, number>;
    maxBlackHoleRate: number;
  };
  descriptionQuality: {
    psiD2Average: number;
    psiD3Average: number;
    psiD4Average: number;
  };
}

interface RegressionResult {
  metric: string;
  baseline: number;
  current: number;
  delta: number;
  deltaPercent: number;
  severity: 'ok' | 'warning' | 'failure';
  message: string;
}

const THRESHOLDS = {
  tokenBudgetIncrease: { warning: 0.10, failure: 0.25 },
  recallDrop: { warning: 0.03, failure: 0.05 },
  scalingDrop: { warning: 0.05, failure: 0.10 },
  psiDrop: { warning: 0.05, failure: 0.10 },
};

function compareNumeric(
  metric: string,
  baseline: number,
  current: number,
  thresholds: { warning: number; failure: number },
  higherIsBetter: boolean,
): RegressionResult {
  const delta = current - baseline;
  const deltaPercent = baseline !== 0 ? delta / baseline : (current !== 0 ? 1 : 0);
  const regression = higherIsBetter ? -deltaPercent : deltaPercent;

  let severity: 'ok' | 'warning' | 'failure' = 'ok';
  if (regression > thresholds.failure) severity = 'failure';
  else if (regression > thresholds.warning) severity = 'warning';

  const direction = higherIsBetter ? 'drop' : 'increase';
  const message = severity === 'ok'
    ? `${metric}: OK (${current} vs baseline ${baseline})`
    : `${metric}: ${severity.toUpperCase()} — ${direction} of ${(Math.abs(deltaPercent) * 100).toFixed(1)}% (${current} vs baseline ${baseline})`;

  return { metric, baseline, current, delta, deltaPercent, severity, message };
}

export function compareBaseline(
  baseline: Baseline,
  current: Partial<Baseline>,
): RegressionResult[] {
  const results: RegressionResult[] = [];

  if (current.tokenBudget) {
    for (const [size, baselineVal] of Object.entries(baseline.tokenBudget.catalogOverview)) {
      const currentVal = current.tokenBudget.catalogOverview?.[size];
      if (currentVal !== undefined) {
        results.push(compareNumeric(
          `catalogOverview[${size}]`, baselineVal, currentVal,
          THRESHOLDS.tokenBudgetIncrease, false,
        ));
      }
    }
    for (const [size, baselineVal] of Object.entries(baseline.tokenBudget.findAndLoad1)) {
      const currentVal = current.tokenBudget.findAndLoad1?.[size];
      if (currentVal !== undefined) {
        results.push(compareNumeric(
          `findAndLoad1[${size}]`, baselineVal, currentVal,
          THRESHOLDS.tokenBudgetIncrease, false,
        ));
      }
    }
  }

  if (current.retrievalRecall) {
    for (const [size, baselineVal] of Object.entries(baseline.retrievalRecall.tagRecallAt15)) {
      const currentVal = current.retrievalRecall.tagRecallAt15?.[size];
      if (currentVal !== undefined) {
        results.push(compareNumeric(
          `tagRecall@15[${size}]`, baselineVal, currentVal,
          THRESHOLDS.recallDrop, true,
        ));
      }
    }
  }

  if (current.scalingCurve) {
    for (const [size, baselineVal] of Object.entries(baseline.scalingCurve.tagRecallAt15)) {
      const currentVal = current.scalingCurve.tagRecallAt15?.[size];
      if (currentVal !== undefined) {
        results.push(compareNumeric(
          `scalingR@15[${size}]`, baselineVal, currentVal,
          THRESHOLDS.scalingDrop, true,
        ));
      }
    }
  }

  if (current.descriptionQuality) {
    if (current.descriptionQuality.psiD2Average !== undefined) {
      results.push(compareNumeric(
        'psiD2Average', baseline.descriptionQuality.psiD2Average,
        current.descriptionQuality.psiD2Average,
        THRESHOLDS.psiDrop, true,
      ));
    }
    if (current.descriptionQuality.psiD3Average !== undefined) {
      results.push(compareNumeric(
        'psiD3Average', baseline.descriptionQuality.psiD3Average,
        current.descriptionQuality.psiD3Average,
        THRESHOLDS.psiDrop, true,
      ));
    }
    if (current.descriptionQuality.psiD4Average !== undefined) {
      results.push(compareNumeric(
        'psiD4Average', baseline.descriptionQuality.psiD4Average,
        current.descriptionQuality.psiD4Average,
        THRESHOLDS.psiDrop, true,
      ));
    }
  }

  return results;
}

export function formatReport(results: RegressionResult[]): string {
  const lines: string[] = [];
  lines.push('=== Regression Report ===\n');

  const failures = results.filter(r => r.severity === 'failure');
  const warnings = results.filter(r => r.severity === 'warning');
  const oks = results.filter(r => r.severity === 'ok');

  if (failures.length > 0) {
    lines.push(`FAILURES (${failures.length}):`);
    for (const f of failures) lines.push(`  ✗ ${f.message}`);
    lines.push('');
  }

  if (warnings.length > 0) {
    lines.push(`WARNINGS (${warnings.length}):`);
    for (const w of warnings) lines.push(`  ⚠ ${w.message}`);
    lines.push('');
  }

  lines.push(`OK: ${oks.length} | Warnings: ${warnings.length} | Failures: ${failures.length}`);
  lines.push(`Result: ${failures.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS'}`);

  return lines.join('\n');
}

if (process.argv[1]?.endsWith('compare-baseline.ts')) {
  const baselinePath = process.argv.includes('--baseline')
    ? process.argv[process.argv.indexOf('--baseline') + 1]
    : path.join(__dirname, 'fixtures/baselines/phase1.json');

  if (!fs.existsSync(baselinePath)) {
    console.error(`Baseline not found: ${baselinePath}`);
    process.exit(1);
  }

  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf-8')) as Baseline;
  console.log(`Loaded baseline from ${baselinePath} (captured ${baseline.capturedAt})`);
  console.log('No current results provided — run with eval results piped in.');
  console.log('\nBaseline summary:');
  console.log(`  Token savings ratio @1000: ${baseline.tokenBudget.tokenSavingsRatio['1000']}`);
  console.log(`  Tag Recall@15 @1000: ${baseline.retrievalRecall.tagRecallAt15['1000']}`);
  console.log(`  Ψ (D2): ${baseline.descriptionQuality.psiD2Average}`);
  console.log(`  Ψ (D3): ${baseline.descriptionQuality.psiD3Average}`);
}
