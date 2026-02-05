/**
 * Automatic skill extractor
 * Uses LLM to identify and extract skills from trajectories
 */

import type {
  Skill,
  Trajectory,
  ExtractionResult,
  LLMProvider,
  TriggerCondition,
  SkillExample,
} from '../types.js';
import { BaseExtractor, ExtractOptions } from './base.js';

/**
 * Skill candidate identified by LLM analysis
 */
interface SkillCandidate {
  name: string;
  description: string;
  problem: string;
  solution: string;
  triggerConditions: TriggerCondition[];
  verification: string;
  turnRange: [number, number];
  confidence: number;
  reasoning: string;
}

/**
 * Automatic extractor using LLM for skill identification
 */
export class AutomaticExtractor extends BaseExtractor {
  private llmProvider: LLMProvider | null;

  constructor(config?: {
    llmProvider?: LLMProvider;
    qualityGates?: Parameters<typeof BaseExtractor['prototype']['setQualityGates']>[0];
    minConfidence?: number;
  }) {
    super({
      mode: 'automatic',
      qualityGates: config?.qualityGates,
      minConfidence: config?.minConfidence,
      llmProvider: config?.llmProvider,
    });
    this.llmProvider = config?.llmProvider || null;
  }

  /**
   * Set the LLM provider for automatic extraction
   */
  setLLMProvider(provider: LLMProvider): void {
    this.llmProvider = provider;
    this.config.llmProvider = provider;
  }

  /**
   * Extract skills automatically from a trajectory
   */
  async extract(
    trajectory: Trajectory,
    options?: ExtractOptions
  ): Promise<ExtractionResult[]> {
    if (!this.llmProvider) {
      return [
        {
          success: false,
          confidence: 0,
          gateResults: [],
          failureReason: 'No LLM provider configured for automatic extraction',
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange: options?.turnRange || [0, trajectory.turns.length - 1],
          },
        },
      ];
    }

    // Step 1: Analyze trajectory to identify skill candidates
    const candidates = await this.identifySkillCandidates(trajectory, options);

    if (candidates.length === 0) {
      return [
        {
          success: false,
          confidence: 0,
          gateResults: [],
          failureReason: 'No extractable skills identified in trajectory',
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange: options?.turnRange || [0, trajectory.turns.length - 1],
          },
        },
      ];
    }

    // Step 2: Extract and validate each candidate
    const results: ExtractionResult[] = [];
    const minConfidence = options?.minConfidence ?? this.config.minConfidence ?? 0.6;

    for (const candidate of candidates) {
      // Skip low-confidence candidates
      if (candidate.confidence < minConfidence) {
        results.push({
          success: false,
          confidence: candidate.confidence,
          gateResults: [],
          failureReason: `Confidence ${candidate.confidence} below threshold ${minConfidence}`,
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange: candidate.turnRange,
          },
        });
        continue;
      }

      // Build skill from candidate
      const skill = this.buildSkillFromCandidate(candidate, trajectory);

      // Run quality gates
      if (!options?.skipValidation) {
        const validation = await this.validateWithGates(
          skill,
          trajectory,
          candidate.turnRange
        );

        if (!validation.passed) {
          results.push({
            success: false,
            skill: skill as Skill,
            confidence: candidate.confidence,
            gateResults: validation.results,
            failureReason: 'Quality gates not passed',
            sourceTrajectory: {
              sessionId: trajectory.sessionId,
              turnRange: candidate.turnRange,
            },
          });
          continue;
        }

        results.push({
          success: true,
          skill: skill as Skill,
          confidence: candidate.confidence,
          gateResults: validation.results,
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange: candidate.turnRange,
          },
        });
      } else {
        results.push({
          success: true,
          skill: skill as Skill,
          confidence: candidate.confidence,
          gateResults: [],
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange: candidate.turnRange,
          },
        });
      }
    }

    return results;
  }

  /**
   * Identify skill candidates using LLM analysis
   */
  private async identifySkillCandidates(
    trajectory: Trajectory,
    options?: ExtractOptions
  ): Promise<SkillCandidate[]> {
    const prompt = this.buildAnalysisPrompt(trajectory, options);

    try {
      const response = await this.llmProvider!.completeStructured<{
        candidates: SkillCandidate[];
      }>(prompt, SKILL_CANDIDATE_SCHEMA, { temperature: 0.3 });

      return response.candidates || [];
    } catch (error) {
      // Fallback to text completion if structured fails
      try {
        const textResponse = await this.llmProvider!.complete(prompt, {
          temperature: 0.3,
        });
        return this.parseTextResponse(textResponse);
      } catch {
        return [];
      }
    }
  }

  /**
   * Build the analysis prompt for skill identification
   */
  private buildAnalysisPrompt(trajectory: Trajectory, options?: ExtractOptions): string {
    const turns = options?.turnRange
      ? trajectory.turns.slice(options.turnRange[0], options.turnRange[1] + 1)
      : trajectory.turns;

    const trajectoryText = this.formatTrajectoryForPrompt(turns);

    return `Analyze the following agent conversation trajectory and identify any reusable skills that could be extracted.

A skill is extractable if it meets these criteria:
1. **Reusability**: The solution applies to multiple future tasks, not just this specific case
2. **Non-trivial**: It involves discovery beyond basic documentation lookup
3. **Specific triggers**: Has clear conditions for when to apply (error messages, patterns, contexts)
4. **Verified**: The solution demonstrably worked in this trajectory

For each skill you identify, provide:
- name: A descriptive kebab-case name
- description: 1-2 sentences optimized for semantic search/matching
- problem: What problem does this skill solve?
- solution: Step-by-step instructions to apply this skill
- triggerConditions: Array of {type, value, description} for when to use this skill
- verification: How to verify the skill worked
- turnRange: [startTurn, endTurn] indices in the trajectory
- confidence: 0-1 score for how extractable this skill is
- reasoning: Why this is or isn't a good skill candidate

If no skills are extractable, return an empty candidates array.

TRAJECTORY:
${trajectoryText}

${options?.context ? `ADDITIONAL CONTEXT: ${options.context}` : ''}

Respond with a JSON object containing a "candidates" array.`;
  }

  /**
   * Format trajectory turns for the prompt
   */
  private formatTrajectoryForPrompt(turns: Trajectory['turns']): string {
    return turns
      .map((turn, i) => {
        let text = `[Turn ${i}] ${turn.role.toUpperCase()}:\n${turn.content || '(no content)'}`;

        if (turn.toolCalls && turn.toolCalls.length > 0) {
          text += '\nTool calls:';
          for (const call of turn.toolCalls) {
            text += `\n  - ${call.name}: ${JSON.stringify(call.input).substring(0, 200)}`;
          }
        }

        if (turn.toolResults && turn.toolResults.length > 0) {
          text += '\nTool results:';
          for (const result of turn.toolResults) {
            const status = result.success ? 'SUCCESS' : 'ERROR';
            text += `\n  - ${result.name} [${status}]: ${result.output.substring(0, 200)}`;
          }
        }

        return text;
      })
      .join('\n\n---\n\n');
  }

  /**
   * Parse text response into skill candidates (fallback)
   */
  private parseTextResponse(response: string): SkillCandidate[] {
    try {
      // Try to extract JSON from the response
      const jsonMatch = response.match(/\{[\s\S]*"candidates"[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return parsed.candidates || [];
      }
    } catch {
      // Failed to parse
    }
    return [];
  }

  /**
   * Build a Skill from a candidate
   */
  private buildSkillFromCandidate(
    candidate: SkillCandidate,
    trajectory: Trajectory
  ): Partial<Skill> {
    const id = candidate.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    // Build example from the relevant turns
    const turns = trajectory.turns.slice(candidate.turnRange[0], candidate.turnRange[1] + 1);
    const example = this.buildExample(turns);

    const partialSkill: Partial<Skill> = {
      id,
      name: candidate.name,
      version: '1.0.0',
      description: candidate.description,
      problem: candidate.problem,
      triggerConditions: candidate.triggerConditions,
      solution: candidate.solution,
      verification: candidate.verification,
      examples: example ? [example] : [],
      author: 'auto-extracted',
      tags: this.inferTags(candidate),
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'draft',
      metrics: this.createInitialMetrics(),
      source: {
        type: 'extracted',
        sessionId: trajectory.sessionId,
        importedAt: new Date(),
      },
    };

    // Populate serving metadata for context budgeting and auto-expansion
    partialSkill.serving = this.computeServingMetadata(partialSkill);

    return partialSkill;
  }

  /**
   * Build an example from turns
   */
  private buildExample(turns: Trajectory['turns']): SkillExample | null {
    const firstUser = turns.find((t) => t.role === 'user');
    const lastAssistant = [...turns].reverse().find((t) => t.role === 'assistant');

    if (!firstUser || !lastAssistant) return null;

    return {
      scenario: 'Extracted from conversation',
      before: (firstUser.content || '').substring(0, 500),
      after: (lastAssistant.content || '').substring(0, 500),
    };
  }

  /**
   * Infer tags from candidate
   */
  private inferTags(candidate: SkillCandidate): string[] {
    const tags: string[] = [];
    const content = `${candidate.problem} ${candidate.solution}`.toLowerCase();

    const techPatterns: [RegExp, string][] = [
      [/typescript/i, 'typescript'],
      [/javascript/i, 'javascript'],
      [/python/i, 'python'],
      [/react/i, 'react'],
      [/node/i, 'nodejs'],
      [/docker/i, 'docker'],
      [/git\b/i, 'git'],
      [/test/i, 'testing'],
      [/error/i, 'debugging'],
    ];

    for (const [pattern, tag] of techPatterns) {
      if (pattern.test(content)) {
        tags.push(tag);
      }
    }

    return [...new Set(tags)];
  }
}

/**
 * JSON schema for skill candidates (for structured output)
 */
const SKILL_CANDIDATE_SCHEMA = {
  type: 'object',
  properties: {
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          problem: { type: 'string' },
          solution: { type: 'string' },
          triggerConditions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['error', 'pattern', 'context', 'keyword', 'custom'] },
                value: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['type', 'value'],
            },
          },
          verification: { type: 'string' },
          turnRange: {
            type: 'array',
            items: { type: 'number' },
            minItems: 2,
            maxItems: 2,
          },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          reasoning: { type: 'string' },
        },
        required: ['name', 'description', 'problem', 'solution', 'turnRange', 'confidence'],
      },
    },
  },
  required: ['candidates'],
};
