/**
 * Manual skill extractor
 * For explicit/targeted skill extraction with user guidance
 */

import type {
  Skill,
  Trajectory,
  ExtractionResult,
  TriggerCondition,
  SkillExample,
  ManualExtractionRequest,
  ToolCall,
} from '../types.js';
import { BaseExtractor, ExtractOptions } from './base.js';

/**
 * Manual extractor for explicit skill extraction
 * User provides guidance on what to extract
 */
export class ManualExtractor extends BaseExtractor {
  constructor(config?: Parameters<typeof BaseExtractor['prototype']['setQualityGates']>[0]) {
    super({ mode: 'manual', qualityGates: config });
  }

  /**
   * Extract a skill from a trajectory with manual guidance
   */
  async extract(
    trajectory: Trajectory,
    options?: ExtractOptions & ManualExtractionRequest
  ): Promise<ExtractionResult[]> {
    const turnRange: [number, number] = options?.turnRange || [
      0,
      trajectory.turns.length - 1,
    ];
    const turns = trajectory.turns.slice(turnRange[0], turnRange[1] + 1);

    // Build skill from trajectory content
    const skill = this.buildSkillFromTurns(trajectory, turns, options);

    // Run quality gates unless skipped
    if (!options?.skipValidation) {
      const validation = await this.validateWithGates(skill, trajectory, turnRange);

      if (!validation.passed) {
        return [
          {
            success: false,
            confidence: this.calculateConfidence(validation.results),
            gateResults: validation.results,
            failureReason: 'Quality gates not passed',
            sourceTrajectory: {
              sessionId: trajectory.sessionId,
              turnRange,
            },
          },
        ];
      }

      return [
        {
          success: true,
          skill: skill as Skill,
          confidence: this.calculateConfidence(validation.results),
          gateResults: validation.results,
          sourceTrajectory: {
            sessionId: trajectory.sessionId,
            turnRange,
          },
        },
      ];
    }

    // Skip validation, return with high confidence
    return [
      {
        success: true,
        skill: skill as Skill,
        confidence: 0.8,
        gateResults: [],
        sourceTrajectory: {
          sessionId: trajectory.sessionId,
          turnRange,
        },
      },
    ];
  }

  /**
   * Build a skill object from trajectory turns
   */
  private buildSkillFromTurns(
    trajectory: Trajectory,
    turns: Trajectory['turns'],
    options?: ExtractOptions & Partial<ManualExtractionRequest>
  ): Partial<Skill> {
    // Extract problem from initial user message
    const firstUserTurn = turns.find((t) => t.role === 'user');
    const problem = firstUserTurn?.content || 'Problem not specified';

    // Extract solution from assistant turns
    const assistantTurns = turns.filter((t) => t.role === 'assistant');
    const solution = this.buildSolutionFromTurns(assistantTurns);

    // Infer trigger conditions
    const triggerConditions = this.inferTriggerConditions(turns);

    // Build example from the trajectory itself
    const example = this.buildExampleFromTurns(turns);

    // Generate name
    const name = options?.suggestedName || this.inferSkillName(problem, solution);
    const id = this.generateSkillId(name);

    // Generate description optimized for semantic matching
    const description =
      options?.description || this.generateDescription(problem, triggerConditions);

    const partialSkill: Partial<Skill> = {
      id,
      name,
      version: '1.0.0',
      description,
      problem: this.truncate(problem, 1000),
      triggerConditions,
      solution,
      verification: this.inferVerification(trajectory),
      examples: example ? [example] : [],
      notes: this.extractNotes(turns),
      author: 'extracted',
      tags: options?.tags || this.inferTags(problem, solution),
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'draft',
      metrics: this.createInitialMetrics(),
      source: this.createSource(trajectory, 'extracted'),
    };

    // Populate serving metadata for context budgeting and auto-expansion
    partialSkill.serving = this.computeServingMetadata(partialSkill);

    return partialSkill;
  }

  /**
   * Build solution text from assistant turns
   */
  private buildSolutionFromTurns(assistantTurns: Trajectory['turns']): string {
    const steps: string[] = [];

    for (let i = 0; i < assistantTurns.length; i++) {
      const turn = assistantTurns[i];

      // Add text content
      if (turn.content && turn.content.trim()) {
        steps.push(turn.content.trim());
      }

      // Add tool actions as steps
      if (turn.toolCalls) {
        for (const call of turn.toolCalls) {
          const toolStep = this.formatToolCallAsStep(call);
          if (toolStep) {
            steps.push(toolStep);
          }
        }
      }
    }

    // Number the steps
    return steps
      .filter((s) => s.length > 10) // Filter out trivial steps
      .slice(0, 10) // Limit to 10 steps
      .map((step, i) => `${i + 1}. ${step}`)
      .join('\n\n');
  }

  /**
   * Format a tool call as a solution step
   */
  private formatToolCallAsStep(call: ToolCall): string | null {
    const { name, input } = call;

    switch (name) {
      case 'Read':
        return `Read file: \`${input.file_path || input.path}\``;
      case 'Write':
        return `Create/write file: \`${input.file_path || input.path}\``;
      case 'Edit':
        return `Edit file: \`${input.file_path || input.path}\``;
      case 'Bash':
        return `Run command: \`${this.truncate(String(input.command || ''), 100)}\``;
      case 'Grep':
        return `Search for: \`${input.pattern}\``;
      case 'Glob':
        return `Find files matching: \`${input.pattern}\``;
      default:
        return null; // Skip unknown tools
    }
  }

  /**
   * Infer trigger conditions from turns
   */
  private inferTriggerConditions(turns: Trajectory['turns']): TriggerCondition[] {
    const conditions: TriggerCondition[] = [];

    for (const turn of turns) {
      // Look for error messages in tool results
      if (turn.toolResults) {
        for (const result of turn.toolResults) {
          if (!result.success && result.error) {
            conditions.push({
              type: 'error',
              value: this.extractErrorSignature(result.error),
              description: `Error from ${result.name}`,
            });
          }
        }
      }

      // Look for error patterns in content
      const content = turn.content || '';
      const errorMatch = content.match(/error[:\s]+([^\n]+)/i);
      if (errorMatch) {
        conditions.push({
          type: 'error',
          value: errorMatch[1].trim(),
        });
      }
    }

    // Add keyword triggers from problem description
    const firstUserTurn = turns.find((t) => t.role === 'user');
    if (firstUserTurn?.content) {
      const keywords = this.extractKeywords(firstUserTurn.content);
      if (keywords.length > 0) {
        conditions.push({
          type: 'keyword',
          value: keywords.join(', '),
          description: 'Keywords from original problem',
        });
      }
    }

    // Deduplicate
    return this.deduplicateTriggers(conditions);
  }

  /**
   * Extract a representative error signature
   */
  private extractErrorSignature(error: string): string {
    // Try to extract the core error message
    const lines = error.split('\n');
    const errorLine = lines.find(
      (l) =>
        l.toLowerCase().includes('error') ||
        l.toLowerCase().includes('exception') ||
        l.toLowerCase().includes('failed')
    );
    return this.truncate(errorLine || lines[0] || error, 200);
  }

  /**
   * Extract meaningful keywords from text
   */
  private extractKeywords(text: string): string[] {
    // Simple keyword extraction - could be enhanced with NLP
    const words = text.toLowerCase().split(/\W+/);
    const stopWords = new Set([
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been',
      'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
      'would', 'could', 'should', 'may', 'might', 'can', 'this',
      'that', 'these', 'those', 'i', 'you', 'he', 'she', 'it',
      'we', 'they', 'what', 'which', 'who', 'when', 'where', 'how',
      'to', 'from', 'in', 'on', 'at', 'by', 'for', 'with', 'about',
      'into', 'through', 'during', 'before', 'after', 'above', 'below',
      'and', 'or', 'but', 'if', 'then', 'else', 'so', 'because',
      'as', 'until', 'while', 'of', 'not', 'no', 'just', 'only',
    ]);

    const keywords = words
      .filter((w) => w.length > 3 && !stopWords.has(w))
      .slice(0, 5);

    return [...new Set(keywords)];
  }

  /**
   * Deduplicate trigger conditions
   */
  private deduplicateTriggers(triggers: TriggerCondition[]): TriggerCondition[] {
    const seen = new Set<string>();
    return triggers.filter((t) => {
      const key = `${t.type}:${t.value}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * Build an example from the trajectory
   */
  private buildExampleFromTurns(turns: Trajectory['turns']): SkillExample | null {
    const firstUserTurn = turns.find((t) => t.role === 'user');
    const lastAssistantTurn = [...turns].reverse().find((t) => t.role === 'assistant');

    if (!firstUserTurn || !lastAssistantTurn) return null;

    return {
      scenario: 'Original extraction context',
      before: this.truncate(firstUserTurn.content || '', 500),
      after: this.truncate(lastAssistantTurn.content || '', 500),
    };
  }

  /**
   * Infer skill name from problem and solution
   */
  private inferSkillName(problem: string, solution: string): string {
    // Try to extract a meaningful name from the content
    const combined = `${problem} ${solution}`.toLowerCase();

    // Look for common patterns
    const patterns = [
      /fix(?:ing|ed)?\s+(\w+(?:\s+\w+)?)/i,
      /solv(?:e|ing|ed)\s+(\w+(?:\s+\w+)?)/i,
      /handl(?:e|ing|ed)\s+(\w+(?:\s+\w+)?)/i,
      /(\w+)\s+error/i,
      /(\w+)\s+issue/i,
      /(\w+)\s+problem/i,
    ];

    for (const pattern of patterns) {
      const match = combined.match(pattern);
      if (match && match[1]) {
        return `${match[1].trim()}-fix`;
      }
    }

    // Fallback to first few words
    const words = problem.split(/\s+/).slice(0, 4).join('-');
    return words.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'extracted-skill';
  }

  /**
   * Generate a description optimized for semantic matching
   */
  private generateDescription(problem: string, triggers: TriggerCondition[]): string {
    // Start with the problem summary
    let desc = this.truncate(problem, 150);

    // Add trigger hints
    const errorTriggers = triggers.filter((t) => t.type === 'error');
    if (errorTriggers.length > 0) {
      desc += ` Triggered by: ${errorTriggers[0].value}`;
    }

    return desc;
  }

  /**
   * Infer verification steps
   */
  private inferVerification(trajectory: Trajectory): string {
    if (trajectory.outcome?.success) {
      return 'Verified: Session completed successfully.';
    }
    return 'Verify by checking that the original error no longer occurs.';
  }

  /**
   * Extract notes from turns (warnings, caveats, etc.)
   */
  private extractNotes(turns: Trajectory['turns']): string | undefined {
    const notes: string[] = [];

    for (const turn of turns) {
      const content = turn.content || '';

      // Look for warning/caveat patterns
      if (
        content.toLowerCase().includes('note:') ||
        content.toLowerCase().includes('warning:') ||
        content.toLowerCase().includes('caveat:') ||
        content.toLowerCase().includes('important:')
      ) {
        const match = content.match(/(note|warning|caveat|important):\s*([^\n]+)/i);
        if (match) {
          notes.push(match[0]);
        }
      }
    }

    return notes.length > 0 ? notes.join('\n') : undefined;
  }

  /**
   * Infer tags from content
   */
  private inferTags(problem: string, solution: string): string[] {
    const tags: string[] = [];
    const content = `${problem} ${solution}`.toLowerCase();

    // Technology tags
    const techPatterns: [RegExp, string][] = [
      [/typescript|\.ts\b/i, 'typescript'],
      [/javascript|\.js\b/i, 'javascript'],
      [/python|\.py\b/i, 'python'],
      [/react/i, 'react'],
      [/node\.?js/i, 'nodejs'],
      [/docker/i, 'docker'],
      [/git\b/i, 'git'],
      [/npm|yarn|pnpm/i, 'package-manager'],
      [/test|jest|vitest|mocha/i, 'testing'],
      [/database|sql|postgres|mysql|mongo/i, 'database'],
      [/api|rest|graphql/i, 'api'],
    ];

    for (const [pattern, tag] of techPatterns) {
      if (pattern.test(content)) {
        tags.push(tag);
      }
    }

    // Problem type tags
    if (content.includes('error') || content.includes('fix')) {
      tags.push('debugging');
    }
    if (content.includes('performance') || content.includes('slow')) {
      tags.push('performance');
    }
    if (content.includes('security') || content.includes('auth')) {
      tags.push('security');
    }

    return [...new Set(tags)].slice(0, 5);
  }

  /**
   * Calculate confidence from gate results
   */
  private calculateConfidence(
    gateResults: ExtractionResult['gateResults']
  ): number {
    if (gateResults.length === 0) return 0.5;
    const avgScore =
      gateResults.reduce((sum, r) => sum + r.score, 0) / gateResults.length;
    return Math.round(avgScore * 100) / 100;
  }

  /**
   * Truncate text to max length
   */
  private truncate(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength - 3) + '...';
  }
}
