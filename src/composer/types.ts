/**
 * Types for skill composition
 */

import type { Skill } from '../types.js';

/**
 * How skills are composed together
 */
export type CompositionMode =
  | 'sequential' // Execute skills in order
  | 'parallel' // Execute skills independently
  | 'conditional' // Execute based on conditions
  | 'fallback'; // Try skills until one succeeds

/**
 * Order of execution for sequential composition
 */
export type ExecutionOrder = 'fixed' | 'priority' | 'dependency';

/**
 * A component skill within a compound skill
 */
export interface SkillComponent {
  /** The skill ID */
  skillId: string;
  /** Specific version (or latest if not specified) */
  version?: string;
  /** Execution priority (lower = earlier, for priority ordering) */
  priority?: number;
  /** Condition for conditional composition */
  condition?: SkillCondition;
  /** Input mappings from parent context */
  inputMappings?: Record<string, string>;
  /** Output mappings to parent context */
  outputMappings?: Record<string, string>;
  /** Whether this component is optional */
  optional?: boolean;
}

/**
 * Condition for conditional skill execution
 */
export interface SkillCondition {
  /** Type of condition */
  type: 'trigger-match' | 'context-match' | 'previous-success' | 'previous-failure' | 'custom';
  /** Condition value/pattern */
  value?: string;
  /** Custom condition function (serialized) */
  customFn?: string;
}

/**
 * A compound skill composed of multiple atomic skills
 */
export interface CompoundSkill extends Skill {
  /** Mark this as a compound skill */
  isCompound: true;
  /** Composition configuration */
  composition: {
    /** How skills are composed */
    mode: CompositionMode;
    /** Execution order for sequential mode */
    executionOrder?: ExecutionOrder;
    /** Component skills */
    components: SkillComponent[];
    /** Shared context between components */
    sharedContext?: Record<string, unknown>;
    /** Whether to stop on first failure */
    stopOnFailure?: boolean;
    /** Maximum parallel executions (for parallel mode) */
    maxParallel?: number;
  };
}

/**
 * Check if a skill is a compound skill
 */
export function isCompoundSkill(skill: Skill): skill is CompoundSkill {
  return 'isCompound' in skill && (skill as CompoundSkill).isCompound === true;
}
