/**
 * Quality gates for skill extraction
 * Inspired by Claudeception's quality criteria
 */

import type {
  QualityGate,
  QualityGateResult,
  Skill,
  Trajectory,
  Turn,
} from '../types.js';

/**
 * Default quality gates based on Claudeception criteria
 */
export const DEFAULT_QUALITY_GATES: QualityGate[] = [
  {
    name: 'reusability',
    type: 'reusability',
    description: 'Skill should be applicable across multiple future tasks, not one-off',
    required: true,
  },
  {
    name: 'non-trivial',
    type: 'non-trivial',
    description: 'Skill should involve discovery beyond basic documentation lookup',
    required: true,
  },
  {
    name: 'specific-triggers',
    type: 'specific',
    description: 'Skill should have clear, specific trigger conditions',
    required: true,
  },
  {
    name: 'verified',
    type: 'verified',
    description: 'Skill solution should be verified to actually work',
    required: false,
  },
];

/**
 * Quality gate evaluator
 */
export class QualityGateEvaluator {
  private gates: QualityGate[];

  constructor(gates: QualityGate[] = DEFAULT_QUALITY_GATES) {
    this.gates = gates;
  }

  /**
   * Evaluate all quality gates for a skill candidate
   */
  async evaluate(
    skill: Partial<Skill>,
    trajectory: Trajectory,
    turnRange: [number, number]
  ): Promise<{ passed: boolean; results: QualityGateResult[] }> {
    const results: QualityGateResult[] = [];

    for (const gate of this.gates) {
      const result = await this.evaluateGate(gate, skill, trajectory, turnRange);
      results.push(result);
    }

    // Check if all required gates passed
    const passed = results.every((r) => {
      const gate = this.gates.find((g) => g.name === r.gateName);
      return !gate?.required || r.passed;
    });

    return { passed, results };
  }

  private async evaluateGate(
    gate: QualityGate,
    skill: Partial<Skill>,
    trajectory: Trajectory,
    turnRange: [number, number]
  ): Promise<QualityGateResult> {
    const turns = trajectory.turns.slice(turnRange[0], turnRange[1] + 1);

    switch (gate.type) {
      case 'reusability':
        return this.evaluateReusability(gate, skill, turns);
      case 'non-trivial':
        return this.evaluateNonTrivial(gate, skill, turns);
      case 'specific':
        return this.evaluateSpecificTriggers(gate, skill);
      case 'verified':
        return this.evaluateVerified(gate, trajectory);
      case 'custom':
        return this.evaluateCustom(gate, skill, trajectory, turns);
      default:
        return {
          gateName: gate.name,
          passed: true,
          score: 1.0,
          explanation: 'Unknown gate type, passing by default',
        };
    }
  }

  private evaluateReusability(
    gate: QualityGate,
    skill: Partial<Skill>,
    turns: Turn[]
  ): QualityGateResult {
    let score = 0;
    const reasons: string[] = [];

    // Check if skill has generic patterns vs project-specific
    const description = skill.description || '';
    const problem = skill.problem || '';
    const combined = `${description} ${problem}`.toLowerCase();

    // Positive signals for reusability
    const reusabilitySignals = [
      'error',
      'bug',
      'fix',
      'pattern',
      'when',
      'if',
      'always',
      'common',
      'typical',
      'usually',
    ];
    const signalCount = reusabilitySignals.filter((s) => combined.includes(s)).length;
    score += Math.min(signalCount * 0.15, 0.45);

    // Negative signals (too project-specific)
    const specificSignals = [
      'this project',
      'this repo',
      'our codebase',
      'specific to',
      'only in',
    ];
    const specificCount = specificSignals.filter((s) => combined.includes(s)).length;
    score -= specificCount * 0.2;

    // Check if triggers are generic enough
    if (skill.triggerConditions && skill.triggerConditions.length > 0) {
      const hasGenericTrigger = skill.triggerConditions.some(
        (t) => t.type === 'error' || t.type === 'pattern'
      );
      if (hasGenericTrigger) {
        score += 0.25;
        reasons.push('Has generic trigger conditions');
      }
    }

    // Check tool usage patterns (more diverse = more reusable learning)
    const toolNames = new Set<string>();
    for (const turn of turns) {
      turn.toolCalls?.forEach((tc) => toolNames.add(tc.name));
    }
    if (toolNames.size > 2) {
      score += 0.15;
      reasons.push(`Uses ${toolNames.size} different tools`);
    }

    score = Math.max(0, Math.min(1, score + 0.3)); // Base score of 0.3

    return {
      gateName: gate.name,
      passed: score >= 0.5,
      score,
      explanation:
        reasons.length > 0
          ? reasons.join('; ')
          : score >= 0.5
            ? 'Skill appears reusable'
            : 'Skill may be too project-specific',
    };
  }

  private evaluateNonTrivial(
    gate: QualityGate,
    skill: Partial<Skill>,
    turns: Turn[]
  ): QualityGateResult {
    let score = 0;
    const reasons: string[] = [];

    // Check turn count (more turns = more investigation)
    if (turns.length >= 5) {
      score += 0.2;
      reasons.push(`${turns.length} turns of investigation`);
    } else if (turns.length >= 3) {
      score += 0.1;
    }

    // Check for error-recovery patterns
    const hasErrors = turns.some(
      (t) => t.toolResults?.some((r) => !r.success) || t.content?.toLowerCase().includes('error')
    );
    if (hasErrors) {
      score += 0.25;
      reasons.push('Involves error diagnosis/recovery');
    }

    // Check for iteration/refinement
    const toolCallCounts = new Map<string, number>();
    for (const turn of turns) {
      turn.toolCalls?.forEach((tc) => {
        toolCallCounts.set(tc.name, (toolCallCounts.get(tc.name) || 0) + 1);
      });
    }
    const hasIteration = Array.from(toolCallCounts.values()).some((count) => count >= 3);
    if (hasIteration) {
      score += 0.2;
      reasons.push('Shows iterative refinement');
    }

    // Check solution complexity
    const solutionLength = (skill.solution || '').length;
    if (solutionLength > 500) {
      score += 0.2;
      reasons.push('Detailed solution');
    } else if (solutionLength > 200) {
      score += 0.1;
    }

    // Check for non-obvious keywords in problem/solution
    const nonObviousSignals = [
      'workaround',
      'trick',
      'gotcha',
      'subtle',
      'hidden',
      'unexpected',
      'actually',
      'turns out',
      'discovered',
      'realized',
    ];
    const content = `${skill.problem || ''} ${skill.solution || ''}`.toLowerCase();
    const nonObviousCount = nonObviousSignals.filter((s) => content.includes(s)).length;
    score += Math.min(nonObviousCount * 0.1, 0.25);
    if (nonObviousCount > 0) {
      reasons.push('Contains non-obvious discoveries');
    }

    score = Math.max(0, Math.min(1, score));

    return {
      gateName: gate.name,
      passed: score >= 0.4,
      score,
      explanation:
        reasons.length > 0
          ? reasons.join('; ')
          : score >= 0.4
            ? 'Skill involves non-trivial discovery'
            : 'Skill may be too trivial (basic documentation lookup)',
    };
  }

  private evaluateSpecificTriggers(gate: QualityGate, skill: Partial<Skill>): QualityGateResult {
    const triggers = skill.triggerConditions || [];

    if (triggers.length === 0) {
      return {
        gateName: gate.name,
        passed: false,
        score: 0,
        explanation: 'No trigger conditions defined',
      };
    }

    let score = 0;
    const reasons: string[] = [];

    // Check trigger quality
    for (const trigger of triggers) {
      // Has a meaningful value
      if (trigger.value && trigger.value.length > 10) {
        score += 0.2;
      }

      // Has a description
      if (trigger.description) {
        score += 0.1;
      }

      // Error triggers with specific messages are valuable
      if (trigger.type === 'error' && trigger.value.length > 20) {
        score += 0.15;
        reasons.push('Has specific error trigger');
      }

      // Pattern triggers with regex are valuable
      if (trigger.type === 'pattern') {
        score += 0.15;
        reasons.push('Has pattern-based trigger');
      }
    }

    score = Math.min(1, score);

    return {
      gateName: gate.name,
      passed: score >= 0.4,
      score,
      explanation:
        reasons.length > 0
          ? reasons.join('; ')
          : score >= 0.4
            ? 'Has specific trigger conditions'
            : 'Trigger conditions need more specificity',
    };
  }

  private evaluateVerified(gate: QualityGate, trajectory: Trajectory): QualityGateResult {
    // Check if the trajectory ended successfully
    const success = trajectory.outcome?.success ?? false;
    const hasVerification = trajectory.turns.some((t) => {
      const content = t.content?.toLowerCase() || '';
      return (
        content.includes('works') ||
        content.includes('fixed') ||
        content.includes('solved') ||
        content.includes('success')
      );
    });

    const score = success ? 0.7 : hasVerification ? 0.5 : 0.2;

    return {
      gateName: gate.name,
      passed: score >= 0.5,
      score,
      explanation: success
        ? 'Session completed successfully'
        : hasVerification
          ? 'Solution appears verified in conversation'
          : 'Solution verification unclear',
    };
  }

  private evaluateCustom(
    gate: QualityGate,
    _skill: Partial<Skill>,
    _trajectory: Trajectory,
    _turns: Turn[]
  ): QualityGateResult {
    // Custom gates would be implemented by subclasses or callbacks
    return {
      gateName: gate.name,
      passed: true,
      score: 1.0,
      explanation: 'Custom gate - no implementation provided',
    };
  }

  /**
   * Add a custom quality gate
   */
  addGate(gate: QualityGate): void {
    this.gates.push(gate);
  }

  /**
   * Remove a quality gate by name
   */
  removeGate(name: string): boolean {
    const index = this.gates.findIndex((g) => g.name === name);
    if (index >= 0) {
      this.gates.splice(index, 1);
      return true;
    }
    return false;
  }

  /**
   * Get all configured gates
   */
  getGates(): QualityGate[] {
    return [...this.gates];
  }
}
