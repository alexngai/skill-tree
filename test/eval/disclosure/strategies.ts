/**
 * Phase 3: Disclosure strategy definitions.
 *
 * Each strategy represents a different point on the progressive
 * disclosure spectrum, from no skills through full dump to
 * selective serving with summaries-only.
 *
 * Strategies S0-S3, S6, and S7 are single-turn (system prompt only).
 * Strategies S4, S5 require multi-turn MCP interaction (future).
 */

import type { Skill } from '../../../src/types.js';
import {
  MemoryStorageAdapter,
  SkillGraphServer,
  ViewRenderer,
  type LoadoutState,
} from '../../../src/index.js';
import { termSimilarity } from '../../../src/serving/term-similarity.js';
import { generateSkillBank } from '../fixtures/skill-generators.js';
import type { DisclosureTask } from './tasks.js';

export type StrategyId = 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'SP';

export interface StrategySetup {
  id: StrategyId;
  label: string;
  systemPromptAppendix: string;
  skillCount: number;
  /** Token estimate for the skill context portion only */
  skillContextTokens: number;
  /** MCP config for multi-turn strategies (S4, S5) */
  mcpConfig?: McpStrategyConfig;
}

export interface McpStrategyConfig {
  skills: import('../../../src/types.js').Skill[];
  tags: string[];
  strategyId: 'S4' | 'S5';
  taskId: string;
}

function renderSkillXml(skill: Skill, expanded: boolean): string {
  if (expanded) {
    return [
      `<skill id="${skill.id}" state="expanded">`,
      `  <name>${skill.name}</name>`,
      `  <description>${skill.description}</description>`,
      `  <content>`,
      `    ${skill.instructions}`,
      `  </content>`,
      `  <tags>${skill.tags.join(', ')}</tags>`,
      `</skill>`,
    ].join('\n');
  }
  return [
    `<skill id="${skill.id}" state="available">`,
    `  <name>${skill.name}</name>`,
    `  <description>${skill.description}</description>`,
    `  <tags>${skill.tags.join(', ')}</tags>`,
    `</skill>`,
  ].join('\n');
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function wrapSkillsXml(usage: string, skillsXml: string): string {
  return [
    '<skills_system>',
    `<usage>${usage}</usage>`,
    '<available_skills>',
    skillsXml,
    '</available_skills>',
    '</skills_system>',
  ].join('\n');
}

/**
 * S0: No skills — baseline with no skill content.
 */
export async function setupS0(): Promise<StrategySetup> {
  return {
    id: 'S0',
    label: 'No Skills',
    systemPromptAppendix: '',
    skillCount: 0,
    skillContextTokens: 0,
  };
}

/**
 * S1: Oracle — the perfect skill pre-expanded in context.
 */
export async function setupS1(task: DisclosureTask): Promise<StrategySetup> {
  const xml = wrapSkillsXml(
    'These skills contain relevant guidance for the current task.',
    renderSkillXml(task.oracleSkill, true),
  );
  return {
    id: 'S1',
    label: 'Oracle',
    systemPromptAppendix: xml,
    skillCount: 1,
    skillContextTokens: estimateTokens(xml),
  };
}

/**
 * S2: Full dump — all skills (oracle + distractors) fully expanded.
 */
export async function setupS2(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [task.oracleSkill, ...distractors];

  const skillsXml = allSkills
    .map(s => renderSkillXml(s, true))
    .join('\n\n');

  const xml = wrapSkillsXml(
    'All available skills. Use them if relevant.',
    skillsXml,
  );

  return {
    id: 'S2',
    label: `Full Dump (${allSkills.length} skills)`,
    systemPromptAppendix: xml,
    skillCount: allSkills.length,
    skillContextTokens: estimateTokens(xml),
  };
}

/**
 * S3: Summaries only — all skills shown as descriptions + tags, NO instructions.
 * Tests the "less is more" / adaptive retrieval paradox hypothesis:
 * agents may perform better with summary-level context than full dumps.
 */
export async function setupS3(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [task.oracleSkill, ...distractors];

  const skillsXml = allSkills
    .map(s => renderSkillXml(s, false))
    .join('\n\n');

  const xml = wrapSkillsXml(
    'Available skills shown as summaries. These provide context about what guidance exists but do not include full instructions.',
    skillsXml,
  );

  return {
    id: 'S3',
    label: `Summaries Only (${allSkills.length} skills)`,
    systemPromptAppendix: xml,
    skillCount: allSkills.length,
    skillContextTokens: estimateTokens(xml),
  };
}

/**
 * S4: Summaries + expand — descriptions in system prompt context,
 * agent calls expand_skill MCP tool to load full instructions.
 * Tests: does on-demand expansion beat static summaries?
 */
export async function setupS4(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [task.oracleSkill, ...distractors];

  const skillsXml = allSkills
    .map(s => renderSkillXml(s, false))
    .join('\n\n');

  const xml = wrapSkillsXml(
    'Available skills shown as summaries. To see full instructions for a skill, use the expand_skill tool with the skill ID. Only expand skills you think are relevant to the task.',
    skillsXml,
  );

  return {
    id: 'S4',
    label: `Summaries + Expand (${allSkills.length} skills)`,
    systemPromptAppendix: xml,
    skillCount: allSkills.length,
    skillContextTokens: estimateTokens(xml),
    mcpConfig: {
      skills: allSkills,
      tags: task.oracleSkill.tags,
      strategyId: 'S4',
      taskId: task.id,
    },
  };
}

/**
 * S5: Catalog + expand — no summaries in context, agent browses
 * the catalog and then expands. Tests: does browsing add value?
 */
export async function setupS5(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [task.oracleSkill, ...distractors];

  const xml = wrapSkillsXml(
    'A skill catalog is available. Use the browse_catalog tool to explore categories, list_skills to see your current loadout, and expand_skill to load full instructions. Only expand skills you think are relevant to the task.',
    '',
  );

  return {
    id: 'S5',
    label: `Catalog + Expand (${allSkills.length} skills)`,
    systemPromptAppendix: xml,
    skillCount: allSkills.length,
    skillContextTokens: estimateTokens(xml),
    mcpConfig: {
      skills: allSkills,
      tags: task.oracleSkill.tags,
      strategyId: 'S5',
      taskId: task.id,
    },
  };
}

/**
 * S6: Served — SkillGraphServer selects a loadout based on oracle tags
 * and renders via ViewRenderer (some expanded, most collapsed).
 */
export async function setupS6(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  await storage.saveSkill(task.oracleSkill);
  const distractors = generateSkillBank(distractorCount);
  for (const d of distractors) {
    await storage.saveSkill(d);
  }

  const server = new SkillGraphServer(storage, {
    maxExpanded: 5,
    autoExpandRelated: false,
  });

  await server.setLoadout({ tags: task.oracleSkill.tags, maxSkills: 15 });

  const prompt = await server.renderSystemPrompt();
  const tokens = server.estimateTokens();

  return {
    id: 'S6',
    label: `Served (from ${distractorCount + 1} skills)`,
    systemPromptAppendix: prompt,
    skillCount: distractorCount + 1,
    skillContextTokens: tokens,
  };
}

/**
 * S7: Adaptive — uses term similarity between task description and
 * skill descriptions to decide which skills to auto-expand.
 * Only skills above the threshold are expanded in the system prompt.
 * Tests the DTR (arxiv 2601.03908) uncertainty-guided approach.
 */
export async function setupS7(
  task: DisclosureTask,
  distractorCount: number,
  expandThreshold: number = 0.15,
): Promise<StrategySetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [task.oracleSkill, ...distractors];

  // Score each skill's relevance to the task
  const scored = allSkills.map(skill => ({
    skill,
    similarity: termSimilarity(
      task.prompt + ' ' + task.description,
      skill.name + ' ' + skill.description + ' ' + skill.tags.join(' '),
    ),
  }));

  // Sort by similarity descending
  scored.sort((a, b) => b.similarity - a.similarity);

  // Auto-expand skills above threshold; show rest as summaries
  const expanded = scored.filter(s => s.similarity >= expandThreshold);
  const collapsed = scored.filter(s => s.similarity < expandThreshold);

  const expandedXml = expanded
    .map(s => renderSkillXml(s.skill, true))
    .join('\n\n');

  const collapsedXml = collapsed
    .slice(0, 15) // Cap summaries to reduce noise
    .map(s => renderSkillXml(s.skill, false))
    .join('\n\n');

  const combinedXml = [expandedXml, collapsedXml].filter(Boolean).join('\n\n');

  const xml = wrapSkillsXml(
    `Skills adaptively selected. ${expanded.length} auto-expanded (similarity ≥ ${expandThreshold}), ` +
    `${Math.min(collapsed.length, 15)} shown as summaries.`,
    combinedXml,
  );

  return {
    id: 'S7',
    label: `Adaptive (threshold=${expandThreshold}, ${expanded.length} expanded)`,
    systemPromptAppendix: xml,
    skillCount: allSkills.length,
    skillContextTokens: estimateTokens(xml),
  };
}

/**
 * S8: Hybrid — uses SkillGraphServer with confidence-tiered loadout
 * compilation and relevance-weighted eviction. High-confidence skills
 * are auto-expanded, medium-confidence shown as summaries, low excluded.
 *
 * This is the system-level improvement to S6/S7: it combines S7's
 * term-similarity scoring with S6's serving infrastructure, using
 * the new compileWithScoring + partitionByConfidence pipeline.
 */
export async function setupS8(
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  await storage.saveSkill(task.oracleSkill);
  const distractors = generateSkillBank(distractorCount);
  for (const d of distractors) {
    await storage.saveSkill(d);
  }

  const server = new SkillGraphServer(storage, {
    maxExpanded: 5,
    autoExpandRelated: false,
    evictionStrategy: 'relevance',
    confidenceThresholds: {
      expandAbove: 0.3,
      includeAbove: 0.15,
    },
  });

  await server.setLoadoutForTask(task.prompt + ' ' + task.description);

  const state = server.getState();
  const prompt = await server.renderSystemPrompt();
  const tokens = server.estimateTokens();

  return {
    id: 'S8',
    label: `Hybrid (${state.expanded.size} expanded, ${state.available.size - state.expanded.size} summaries)`,
    systemPromptAppendix: prompt,
    skillCount: distractorCount + 1,
    skillContextTokens: tokens,
  };
}

/**
 * SP: Placebo — a single wrong-family skill pre-expanded with the SAME framing
 * as S1 (Oracle). Identical presentation, irrelevant content: isolates "the
 * specific insight helped" (oracle delta) from "any plausible skill text
 * helped" (placebo delta). Requires task.placeboSkill (family suite only).
 */
export async function setupSP(task: DisclosureTask): Promise<StrategySetup> {
  if (!task.placeboSkill) {
    throw new Error(`SP (placebo) requires task.placeboSkill — not set for ${task.id}`);
  }
  const xml = wrapSkillsXml(
    'These skills contain relevant guidance for the current task.',
    renderSkillXml(task.placeboSkill, true),
  );
  return {
    id: 'SP',
    label: 'Placebo',
    systemPromptAppendix: xml,
    skillCount: 1,
    skillContextTokens: estimateTokens(xml),
  };
}

/**
 * Set up a strategy by ID.
 */
export async function setupStrategy(
  strategyId: StrategyId,
  task: DisclosureTask,
  distractorCount: number,
): Promise<StrategySetup> {
  switch (strategyId) {
    case 'S0': return setupS0();
    case 'S1': return setupS1(task);
    case 'S2': return setupS2(task, distractorCount);
    case 'S3': return setupS3(task, distractorCount);
    case 'S4': return setupS4(task, distractorCount);
    case 'S5': return setupS5(task, distractorCount);
    case 'S6': return setupS6(task, distractorCount);
    case 'S7': return setupS7(task, distractorCount);
    case 'S8': return setupS8(task, distractorCount);
    case 'SP': return setupSP(task);
    default:
      throw new Error(`Unknown strategy: ${strategyId}`);
  }
}

/** Single-turn strategies (system prompt only). */
export const SINGLE_TURN_STRATEGY_IDS: StrategyId[] = ['S0', 'S1', 'S2', 'S3', 'S6', 'S7', 'S8'];

/** Multi-turn strategies (require MCP server). */
export const MULTI_TURN_STRATEGY_IDS: StrategyId[] = ['S4', 'S5'];

/** All strategies available for evaluation. */
export const STRATEGY_IDS: StrategyId[] = ['S0', 'S1', 'S2', 'S3', 'S6', 'S7', 'S8'];

export const ALL_STRATEGY_IDS: StrategyId[] = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'];

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  'S0': 'No Skills',
  'S1': 'Oracle',
  'S2': 'Full Dump',
  'S3': 'Summaries Only',
  'S4': 'Summaries + Expand',
  'S5': 'Catalog + Expand',
  'S6': 'Served',
  'S7': 'Adaptive',
  'S8': 'Hybrid',
  'SP': 'Placebo',
};

/**
 * Phase 2 family-suite strategy set: baseline, oracle (correct family skill),
 * placebo (wrong family skill), and two served variants. S0/S1/SP are the
 * minimum needed for the rescue + placebo acceptance criteria.
 */
export const FAMILY_STRATEGY_IDS: StrategyId[] = ['S0', 'S1', 'SP', 'S6', 'S8'];
