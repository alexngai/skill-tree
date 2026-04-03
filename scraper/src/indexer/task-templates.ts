/**
 * TaskTemplate implementations for skill classification and relationship detection.
 *
 * These are agent-workspace TaskTemplate objects that define the full workspace
 * recipe: what input to prepare, what prompt to send, what output to expect,
 * and how to collect results. Any consumer with an AgentBackend can run them.
 */

import type { TaskTemplate } from 'agent-workspace';
import {
  buildClassificationPrompt,
  buildRelationshipPrompt,
  ClassificationOutputSchema,
  RelationshipOutputSchema,
  CLASSIFICATION_OUTPUT_SPEC,
  RELATIONSHIP_OUTPUT_SPEC,
  type ClassificationOutput,
  type RelationshipOutput,
} from './templates.js';

// ── Input Types ───────────────────────────────────────────────────────────────

export interface ClassificationInput {
  /** Skill data to classify. */
  skill: {
    id: string;
    name: string;
    description: string;
    content: string;
  };
  /** Pre-formatted taxonomy string for prompt injection. */
  taxonomy: string;
}

export interface RelationshipInput {
  /** First skill in the pair. */
  skill1: {
    id: string;
    name: string;
    description: string;
    content: string;
  };
  /** Second skill in the pair. */
  skill2: {
    id: string;
    name: string;
    description: string;
    content: string;
  };
}

// ── Classification Template ───────────────────────────────────────────────────

export const classificationTemplate: TaskTemplate<ClassificationInput, ClassificationOutput> = {
  taskType: 'skill-classification',
  domain: 'skill-indexing',
  description: 'Classify a skill into the taxonomy hierarchy',

  assessComplexity: () => 'lightweight',

  prepareWorkspace: async (input, handle) => {
    await handle.writeJson('input', 'skill.json', input.skill);
    await handle.writeRaw('input', 'taxonomy.txt', input.taxonomy);
  },

  buildTaskPrompt: (input) => buildClassificationPrompt({
    name: input.skill.name,
    description: input.skill.description,
    content: input.skill.content,
    taxonomy: input.taxonomy,
  }, { outputMode: 'workspace' }),

  getSkills: () => [],
  getResources: () => [],

  outputConfig: CLASSIFICATION_OUTPUT_SPEC,

  collectOutput: async (handle) => {
    return handle.readJson<ClassificationOutput>('output', 'classification.json', {
      schema: ClassificationOutputSchema,
    });
  },
};

// ── Relationship Template ─────────────────────────────────────────────────────

export const relationshipTemplate: TaskTemplate<RelationshipInput, RelationshipOutput> = {
  taskType: 'skill-relationship',
  domain: 'skill-indexing',
  description: 'Detect the relationship between two skills',

  assessComplexity: () => 'lightweight',

  prepareWorkspace: async (input, handle) => {
    await handle.writeJson('input', 'pair.json', {
      skill1: input.skill1,
      skill2: input.skill2,
    });
  },

  buildTaskPrompt: (input) => buildRelationshipPrompt({
    skill1: {
      name: input.skill1.name,
      description: input.skill1.description,
      content: input.skill1.content,
    },
    skill2: {
      name: input.skill2.name,
      description: input.skill2.description,
      content: input.skill2.content,
    },
  }, { outputMode: 'workspace' }),

  getSkills: () => [],
  getResources: () => [],

  outputConfig: RELATIONSHIP_OUTPUT_SPEC,

  collectOutput: async (handle) => {
    return handle.readJson<RelationshipOutput>('output', 'relationship.json', {
      schema: RelationshipOutputSchema,
    });
  },
};
