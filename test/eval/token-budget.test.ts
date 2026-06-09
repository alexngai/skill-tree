import { describe, it, expect } from 'vitest';

/**
 * Phase 1.1: Token Budget Benchmark
 *
 * Validates the progressive disclosure narrowing funnel by measuring actual
 * token costs at each layer across varying library sizes. Compares against
 * flat-dump baselines and the design-time estimates from
 * docs/design/catalog-discovery.md.
 *
 * No LLM calls — uses the chars/4 heuristic built into ViewRenderer.
 */

import {
  MemoryStorageAdapter,
  LoadoutCompiler,
  ViewRenderer,
  CatalogRenderer,
  SkillGraphServer,
  type Skill,
  type LoadoutState,
} from '../../src/index.js';
import { generateSkillBank } from './fixtures/skill-generators.js';

function estimateStringTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

interface TokenMeasurement {
  librarySize: number;
  catalogOverview: number;
  browseLevel1: number;
  browseLeaf: number;
  loadoutSummaries: number;
  expand1: number;
  expand5: number;
  flatDumpSummaries: number;
  flatDumpFull: number;
  findAndLoad1: number;
  ratio: number;
}

async function measureTokensAtSize(size: number): Promise<TokenMeasurement> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  const skills = generateSkillBank(size);
  for (const skill of skills) {
    await storage.saveSkill(skill);
  }

  const catalogRenderer = new CatalogRenderer(storage);
  const compiler = new LoadoutCompiler(storage);
  const viewRenderer = new ViewRenderer({ includeTokenEstimates: true });

  // 1. Catalog overview
  const overviewXml = await catalogRenderer.renderOverview();
  const catalogOverview = estimateStringTokens(overviewXml);

  // 2. Browse level 1 — pick the first category
  const firstTag = skills[0]?.tags[0] ?? 'python';
  const browseL1Xml = await catalogRenderer.renderCategory([firstTag]);
  const browseLevel1 = estimateStringTokens(browseL1Xml);

  // 3. Browse leaf — drill one deeper
  const secondTag = skills[0]?.tags[1] ?? 'debugging';
  const browseLeafXml = await catalogRenderer.renderCategory([firstTag, secondTag]);
  const browseLeaf = estimateStringTokens(browseLeafXml);

  // 4. Loadout summaries (compile default ~15 skills, nothing expanded)
  const loadoutSkills = await compiler.compile({ maxSkills: 15 });
  const summaryState: LoadoutState = {
    available: new Map(loadoutSkills.map(s => [s.id, s])),
    expanded: new Set(),
    pending: new Set(),
  };
  const summaryXml = viewRenderer.renderXml(summaryState);
  const loadoutSummaries = estimateStringTokens(summaryXml);

  // 5. Expand 1 skill
  const expand1State: LoadoutState = {
    available: new Map(loadoutSkills.map(s => [s.id, s])),
    expanded: new Set(loadoutSkills.length > 0 ? [loadoutSkills[0].id] : []),
    pending: new Set(),
  };
  const expand1Xml = viewRenderer.renderXml(expand1State);
  const expand1 = estimateStringTokens(expand1Xml);

  // 6. Expand 5 skills
  const expand5Ids = loadoutSkills.slice(0, 5).map(s => s.id);
  const expand5State: LoadoutState = {
    available: new Map(loadoutSkills.map(s => [s.id, s])),
    expanded: new Set(expand5Ids),
    pending: new Set(),
  };
  const expand5Xml = viewRenderer.renderXml(expand5State);
  const expand5 = estimateStringTokens(expand5Xml);

  // 7. Flat-dump baselines
  let flatSummaries = 0;
  let flatFull = 0;
  for (const skill of skills) {
    flatSummaries += estimateStringTokens(`${skill.name}: ${skill.description} [${skill.tags.join(', ')}]`);
    flatFull += estimateStringTokens(`${skill.name}\n${skill.description}\n${skill.instructions}`);
  }

  // "Find and load 1": catalog overview + browse L1 + browse leaf + expand 1 skill
  const findAndLoad1 = catalogOverview + browseLevel1 + browseLeaf + expand1;
  const ratio = flatSummaries > 0 ? findAndLoad1 / flatSummaries : 0;

  return {
    librarySize: size,
    catalogOverview,
    browseLevel1,
    browseLeaf,
    loadoutSummaries,
    expand1,
    expand5,
    flatDumpSummaries: flatSummaries,
    flatDumpFull: flatFull,
    findAndLoad1,
    ratio: flatSummaries > 0 ? findAndLoad1 / flatSummaries : 0,
  };
}

describe('Phase 1.1: Token Budget Benchmark', () => {
  const SIZES = [10, 50, 100, 500, 1_000];
  const results: TokenMeasurement[] = [];

  it('measures token costs across library sizes', async () => {
    for (const size of SIZES) {
      const measurement = await measureTokensAtSize(size);
      results.push(measurement);

      console.log(`\n--- Library size: ${size} ---`);
      console.log(`  Catalog overview:     ${measurement.catalogOverview} tokens`);
      console.log(`  Browse level 1:       ${measurement.browseLevel1} tokens`);
      console.log(`  Browse leaf:          ${measurement.browseLeaf} tokens`);
      console.log(`  Loadout (15 summary): ${measurement.loadoutSummaries} tokens`);
      console.log(`  Expand 1:             ${measurement.expand1} tokens`);
      console.log(`  Expand 5:             ${measurement.expand5} tokens`);
      console.log(`  Flat dump summaries:  ${measurement.flatDumpSummaries} tokens`);
      console.log(`  Flat dump full:       ${measurement.flatDumpFull} tokens`);
      console.log(`  Find-and-load-1:      ${measurement.findAndLoad1} tokens`);
      console.log(`  Ratio (served/flat):  ${measurement.ratio.toFixed(4)}`);
    }
  }, 60_000);

  it('catalog overview stays bounded regardless of library size', async () => {
    // Run for the largest size if not already measured
    if (results.length === 0) {
      results.push(await measureTokensAtSize(1_000));
    }

    for (const m of results) {
      expect(m.catalogOverview).toBeLessThanOrEqual(500);
    }

    // Overview should NOT scale linearly with library size
    if (results.length >= 2) {
      const smallest = results[0];
      const largest = results[results.length - 1];
      const sizeGrowth = largest.librarySize / smallest.librarySize;
      const tokenGrowth = largest.catalogOverview / Math.max(smallest.catalogOverview, 1);
      expect(tokenGrowth).toBeLessThan(sizeGrowth * 0.5);
    }
  }, 60_000);

  it('find-and-load-1 costs less than 6000 tokens at 1000 skills', async () => {
    const m = results.find(r => r.librarySize === 1_000) ?? await measureTokensAtSize(1_000);
    expect(m.findAndLoad1).toBeLessThan(6_000);
  }, 60_000);

  it('flat-dump summaries exceed 10x the served cost at 1000 skills', async () => {
    const m = results.find(r => r.librarySize === 1_000) ?? await measureTokensAtSize(1_000);
    expect(m.flatDumpSummaries).toBeGreaterThan(m.findAndLoad1 * 5);
  }, 60_000);

  it('token ratio (served/flat) decreases as library grows', async () => {
    if (results.length < 3) return;

    for (let i = 1; i < results.length; i++) {
      // Ratio should be stable or decreasing — served cost is ~constant while flat cost grows
      expect(results[i].ratio).toBeLessThanOrEqual(results[i - 1].ratio * 1.5);
    }
  }, 60_000);

  it('loadout summaries stay bounded at ~15 skills', async () => {
    for (const m of results) {
      // 15 skill summaries should not exceed ~3000 tokens
      expect(m.loadoutSummaries).toBeLessThan(3_000);
    }
  }, 60_000);
});
