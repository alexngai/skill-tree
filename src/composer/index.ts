/**
 * Skill composition module
 * Enables combining atomic skills into compound skills
 */

export {
  SkillComposer,
  type ComposerConfig,
  type CompositionResult,
  type CompositionConflict,
  type CompositionSuggestion,
} from './composer.js';

export {
  DependencyGraph,
  type GraphNode,
  type GraphEdge,
  type DependencyType,
} from './dependency-graph.js';

export type {
  CompoundSkill,
  SkillComponent,
  CompositionMode,
  ExecutionOrder,
} from './types.js';
