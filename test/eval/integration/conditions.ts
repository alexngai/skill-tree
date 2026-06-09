/**
 * Phase 2: Four-condition evaluation framework.
 *
 * Defines how to set up each experimental condition:
 *   A: No skills — agent gets no skill content
 *   B: Oracle — agent gets the perfect skill injected into system prompt
 *   C: Full dump — agent gets ALL skills in the bank injected into system prompt
 *   D: Served — agent gets the SkillGraphServer's rendered system prompt
 *
 * Each condition produces a system prompt appendix that will be passed
 * to the Claude CLI via --append-system-prompt.
 */

import type { Skill } from '../../../src/types.js';
import {
  MemoryStorageAdapter,
  SkillGraphServer,
  ViewRenderer,
  type LoadoutState,
} from '../../../src/index.js';
import { generateSkillBank } from '../fixtures/skill-generators.js';

export type ConditionId = 'none' | 'oracle' | 'full-dump' | 'served';

export interface ConditionSetup {
  id: ConditionId;
  label: string;
  systemPromptAppendix: string;
  skillCount: number;
}

function renderSkillXml(skill: Skill): string {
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

export async function setupConditionA(): Promise<ConditionSetup> {
  return {
    id: 'none',
    label: 'No Skills',
    systemPromptAppendix: '',
    skillCount: 0,
  };
}

export async function setupConditionB(oracleSkill: Skill): Promise<ConditionSetup> {
  const xml = [
    '<skills_system>',
    '<usage>These skills contain relevant guidance for the current task.</usage>',
    '<available_skills>',
    renderSkillXml(oracleSkill),
    '</available_skills>',
    '</skills_system>',
  ].join('\n');

  return {
    id: 'oracle',
    label: 'Oracle Skill',
    systemPromptAppendix: xml,
    skillCount: 1,
  };
}

export async function setupConditionC(
  oracleSkill: Skill,
  distractorCount: number,
  distractorTags: string[],
): Promise<ConditionSetup> {
  const distractors = generateSkillBank(distractorCount);
  const allSkills = [oracleSkill, ...distractors];

  const lines = [
    '<skills_system>',
    '<usage>All available skills. Use them if relevant.</usage>',
    '<available_skills>',
  ];

  for (const skill of allSkills) {
    lines.push(renderSkillXml(skill));
    lines.push('');
  }

  lines.push('</available_skills>');
  lines.push('</skills_system>');

  return {
    id: 'full-dump',
    label: `Full Dump (${allSkills.length} skills)`,
    systemPromptAppendix: lines.join('\n'),
    skillCount: allSkills.length,
  };
}

export async function setupConditionD(
  oracleSkill: Skill,
  distractorCount: number,
  distractorTags: string[],
): Promise<ConditionSetup> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  await storage.saveSkill(oracleSkill);
  const distractors = generateSkillBank(distractorCount);
  for (const d of distractors) {
    await storage.saveSkill(d);
  }

  const server = new SkillGraphServer(storage, {
    maxExpanded: 5,
    autoExpandRelated: false,
  });

  // Let the serving layer select based on all tags from the oracle skill
  await server.setLoadout({ tags: oracleSkill.tags, maxSkills: 15 });

  const prompt = await server.renderSystemPrompt();

  return {
    id: 'served',
    label: `Served (from ${distractorCount + 1} skills)`,
    systemPromptAppendix: prompt,
    skillCount: distractorCount + 1,
  };
}
