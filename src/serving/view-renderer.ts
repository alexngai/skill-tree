/**
 * ViewRenderer - Renders loadout state for agent consumption
 *
 * Supports multiple output formats:
 * - XML (OpenSkills-compatible)
 * - Markdown (debugging/display)
 * - SKILL.md format
 *
 * @packageDocumentation
 */

import type { Skill } from '../types.js';
import type { LoadoutState, SkillSummary } from './types.js';

/**
 * Configuration for ViewRenderer
 */
export interface ViewRendererConfig {
  /** Include token estimates in output */
  includeTokenEstimates?: boolean;
  /** Maximum summary length (characters) */
  maxSummaryLength?: number;
  /** Include examples in expanded content */
  includeExamples?: boolean;
}

/**
 * Default configuration
 */
const DEFAULT_CONFIG: Required<ViewRendererConfig> = {
  includeTokenEstimates: false,
  maxSummaryLength: 150,
  includeExamples: true,
};

/**
 * Renders loadout state for agent consumption
 */
export class ViewRenderer {
  private config: Required<ViewRendererConfig>;

  constructor(config?: ViewRendererConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Render loadout state as OpenSkills-compatible XML
   */
  renderXml(state: LoadoutState): string {
    const lines: string[] = [];

    lines.push('<skills_system>');
    lines.push('<usage>');
    lines.push('Skills in your current loadout. Use skill_expand to see full content.');
    lines.push('Use loadout_search to find additional skills. Use loadout_add to request them.');
    lines.push('</usage>');
    lines.push('');
    lines.push('<available_skills>');

    // Render each skill
    for (const [id, skill] of state.available) {
      const isExpanded = state.expanded.has(id);

      if (isExpanded) {
        lines.push(`<skill id="${this.escapeXml(id)}" state="expanded">`);
        lines.push(`  <name>${this.escapeXml(skill.name)}</name>`);
        lines.push(`  <description>${this.escapeXml(skill.description)}</description>`);
        if (this.config.includeTokenEstimates) {
          const tokens = this.estimateSkillTokens(skill);
          lines.push(`  <tokens>${tokens}</tokens>`);
        }
        lines.push('  <content>');
        lines.push(this.renderSkillContent(skill));
        lines.push('  </content>');
        lines.push('</skill>');
      } else {
        const summary = this.getSummary(skill);
        lines.push(`<skill id="${this.escapeXml(id)}" state="available">`);
        lines.push(`  <name>${this.escapeXml(skill.name)}</name>`);
        lines.push(`  <description>${this.escapeXml(summary)}</description>`);
        if (skill.tags.length > 0) {
          lines.push(`  <tags>${skill.tags.map(t => this.escapeXml(t)).join(', ')}</tags>`);
        }
        lines.push('</skill>');
      }
      lines.push('');
    }

    lines.push('</available_skills>');

    // Render pending requests if any
    if (state.pending.size > 0) {
      lines.push('');
      lines.push('<pending_requests>');
      for (const skillId of state.pending) {
        lines.push(`  <skill id="${this.escapeXml(skillId)}">Awaiting approval</skill>`);
      }
      lines.push('</pending_requests>');
    }

    lines.push('</skills_system>');

    return lines.join('\n');
  }

  /**
   * Render loadout state as Markdown (for debugging)
   */
  renderMarkdown(state: LoadoutState): string {
    const lines: string[] = [];

    lines.push('# Current Skill Loadout');
    lines.push('');

    // Summary table
    lines.push('| Skill | Status | Tags |');
    lines.push('|-------|--------|------|');

    for (const [id, skill] of state.available) {
      const status = state.expanded.has(id) ? '🔓 Expanded' : '📦 Available';
      const tags = skill.tags.slice(0, 3).join(', ');
      lines.push(`| ${skill.name} | ${status} | ${tags} |`);
    }

    if (state.pending.size > 0) {
      for (const skillId of state.pending) {
        lines.push(`| ${skillId} | ⏳ Pending | - |`);
      }
    }

    lines.push('');

    // Expanded skill details
    const expandedSkills = Array.from(state.available.entries())
      .filter(([id]) => state.expanded.has(id));

    if (expandedSkills.length > 0) {
      lines.push('## Expanded Skills');
      lines.push('');

      for (const [, skill] of expandedSkills) {
        lines.push(`### ${skill.name}`);
        lines.push('');
        lines.push(`**Problem:** ${skill.problem}`);
        lines.push('');
        lines.push(`**Solution:**`);
        lines.push(skill.solution);
        lines.push('');
        lines.push(`**Verification:** ${skill.verification}`);
        lines.push('');
        lines.push('---');
        lines.push('');
      }
    }

    return lines.join('\n');
  }

  /**
   * Render a skill in SKILL.md format
   */
  renderSkillMd(skill: Skill): string {
    const lines: string[] = [];

    // YAML frontmatter
    lines.push('---');
    lines.push(`name: ${skill.id}`);
    lines.push(`description: ${this.getSummary(skill)}`);
    if (skill.tags.length > 0) {
      lines.push(`tags: [${skill.tags.join(', ')}]`);
    }
    lines.push('---');
    lines.push('');

    // Content
    lines.push(`# ${skill.name}`);
    lines.push('');
    lines.push('## Problem');
    lines.push('');
    lines.push(skill.problem);
    lines.push('');
    lines.push('## Solution');
    lines.push('');
    lines.push(skill.solution);
    lines.push('');
    lines.push('## Verification');
    lines.push('');
    lines.push(skill.verification);
    lines.push('');

    // Examples
    if (this.config.includeExamples && skill.examples.length > 0) {
      lines.push('## Examples');
      lines.push('');

      for (const example of skill.examples) {
        lines.push(`### ${example.scenario}`);
        lines.push('');
        lines.push('**Before:**');
        lines.push('```');
        lines.push(example.before);
        lines.push('```');
        lines.push('');
        lines.push('**After:**');
        lines.push('```');
        lines.push(example.after);
        lines.push('```');
        lines.push('');
      }
    }

    // Notes
    if (skill.notes) {
      lines.push('## Notes');
      lines.push('');
      lines.push(skill.notes);
      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Estimate total tokens for a loadout state
   */
  estimateTokens(state: LoadoutState): number {
    let total = 0;

    // Base overhead for XML structure
    total += 200;

    for (const [id, skill] of state.available) {
      if (state.expanded.has(id)) {
        // Full content
        total += this.estimateSkillTokens(skill);
      } else {
        // Just summary
        total += this.estimateSummaryTokens(skill);
      }
    }

    return total;
  }

  /**
   * Convert loadout state to array of skill summaries
   */
  toSummaries(state: LoadoutState): SkillSummary[] {
    const summaries: SkillSummary[] = [];

    for (const [id, skill] of state.available) {
      summaries.push({
        id,
        name: skill.name,
        description: this.getSummary(skill),
        expanded: state.expanded.has(id),
        tags: skill.tags,
      });
    }

    return summaries;
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  /**
   * Get summary for a skill (short description)
   */
  private getSummary(skill: Skill): string {
    // Use explicit summary if available
    if (skill.serving?.summary) {
      return skill.serving.summary;
    }

    // Fall back to first sentence of description
    const firstSentence = skill.description.split(/[.!?]/)[0];
    if (firstSentence.length <= this.config.maxSummaryLength) {
      return firstSentence;
    }

    // Truncate if still too long
    return skill.description.substring(0, this.config.maxSummaryLength - 3) + '...';
  }

  /**
   * Render skill content for expanded view
   */
  private renderSkillContent(skill: Skill): string {
    const lines: string[] = [];

    lines.push('## Problem');
    lines.push(skill.problem);
    lines.push('');
    lines.push('## Solution');
    lines.push(skill.solution);
    lines.push('');
    lines.push('## Verification');
    lines.push(skill.verification);

    if (skill.notes) {
      lines.push('');
      lines.push('## Notes');
      lines.push(skill.notes);
    }

    if (this.config.includeExamples && skill.examples.length > 0) {
      lines.push('');
      lines.push('## Examples');
      for (const ex of skill.examples) {
        lines.push(`### ${ex.scenario}`);
        lines.push(`Before: ${ex.before}`);
        lines.push(`After: ${ex.after}`);
      }
    }

    // Indent all content
    return lines.map(line => '    ' + line).join('\n');
  }

  /**
   * Escape special XML characters
   */
  private escapeXml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  /**
   * Estimate tokens for a full skill
   */
  private estimateSkillTokens(skill: Skill): number {
    // Use explicit estimate if available
    if (skill.serving?.tokenEstimate) {
      return skill.serving.tokenEstimate;
    }

    // Estimate based on content length
    const content = [
      skill.name,
      skill.description,
      skill.problem,
      skill.solution,
      skill.verification,
      skill.notes ?? '',
      ...skill.examples.map(e => `${e.scenario} ${e.before} ${e.after}`),
    ].join(' ');

    // Rough estimate: 1 token ≈ 4 characters
    return Math.ceil(content.length / 4);
  }

  /**
   * Estimate tokens for a skill summary
   */
  private estimateSummaryTokens(skill: Skill): number {
    const summary = this.getSummary(skill);
    const content = [skill.name, summary, skill.tags.join(' ')].join(' ');
    return Math.ceil(content.length / 4);
  }
}
