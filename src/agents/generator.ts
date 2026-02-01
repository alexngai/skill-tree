/**
 * AGENTS.md Generator
 *
 * Generates AGENTS.md content from skill bank for Claude Code integration.
 */

import type { Skill, StorageAdapter } from '../types.js';
import type { AgentsGeneratorConfig, SkillSelector, SkillFormat } from './types.js';
import { DEFAULT_AGENTS_CONFIG } from './types.js';

/**
 * Generate AGENTS.md content from skills
 */
export class AgentsGenerator {
  private config: Required<Omit<AgentsGeneratorConfig, 'header' | 'footer' | 'filter'>> & AgentsGeneratorConfig;

  constructor(config?: AgentsGeneratorConfig) {
    this.config = { ...DEFAULT_AGENTS_CONFIG, ...config };
  }

  /**
   * Generate AGENTS.md content from a skill bank
   */
  async generate(storage: StorageAdapter): Promise<string> {
    // Get all skills
    let skills = await storage.listSkills({
      status: this.config.filter?.status || ['active'],
    });

    // Apply filters
    skills = this.filterSkills(skills, this.config.filter);

    // Sort skills
    skills.sort((a, b) => a.name.localeCompare(b.name));

    // Generate content
    const sections: string[] = [];

    // Header
    if (this.config.header) {
      sections.push(this.config.header);
    } else {
      sections.push(this.generateDefaultHeader());
    }

    // Skills
    if (this.config.groupByTags) {
      sections.push(this.generateGroupedSkills(skills));
    } else {
      sections.push(this.generateSkillsList(skills));
    }

    // Footer
    if (this.config.footer) {
      sections.push(this.config.footer);
    }

    return sections.join('\n\n');
  }

  /**
   * Generate content for a single skill
   */
  generateSkill(skill: Skill): string {
    switch (this.config.format) {
      case 'xml':
        return this.generateXmlSkill(skill);
      case 'markdown':
        return this.generateMarkdownSkill(skill);
      case 'json':
        return this.generateJsonSkill(skill);
      default:
        return this.generateXmlSkill(skill);
    }
  }

  /**
   * Generate skills list
   */
  private generateSkillsList(skills: Skill[]): string {
    return skills.map((skill) => this.generateSkill(skill)).join('\n\n');
  }

  /**
   * Generate skills grouped by tags
   */
  private generateGroupedSkills(skills: Skill[]): string {
    // Collect all tags
    const tagGroups = new Map<string, Skill[]>();
    const untagged: Skill[] = [];

    for (const skill of skills) {
      if (skill.tags.length === 0) {
        untagged.push(skill);
      } else {
        // Add skill to first tag group (primary tag)
        const primaryTag = skill.tags[0];
        if (!tagGroups.has(primaryTag)) {
          tagGroups.set(primaryTag, []);
        }
        tagGroups.get(primaryTag)!.push(skill);
      }
    }

    const sections: string[] = [];

    // Generate sections for each tag
    const sortedTags = Array.from(tagGroups.keys()).sort();
    for (const tag of sortedTags) {
      const tagSkills = tagGroups.get(tag)!;
      sections.push(`## ${this.formatTagName(tag)}\n\n${this.generateSkillsList(tagSkills)}`);
    }

    // Add untagged skills
    if (untagged.length > 0) {
      sections.push(`## Other\n\n${this.generateSkillsList(untagged)}`);
    }

    return sections.join('\n\n');
  }

  /**
   * Generate XML format skill (Claude Code native format)
   */
  private generateXmlSkill(skill: Skill): string {
    const lines: string[] = [];

    // Opening tag with attributes
    const attrs: string[] = [];
    if (this.config.includeIds) {
      attrs.push(`id="${this.escapeXml(skill.id)}"`);
    }
    if (this.config.includeVersions) {
      attrs.push(`version="${this.escapeXml(skill.version)}"`);
    }

    const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
    lines.push(`<skill${attrStr}>`);

    // Name
    lines.push(`  <name>${this.escapeXml(skill.name)}</name>`);

    // Description
    if (skill.description) {
      lines.push(`  <description>${this.escapeXml(skill.description)}</description>`);
    }

    // Problem
    if (skill.problem) {
      lines.push(`  <problem>${this.escapeXml(skill.problem)}</problem>`);
    }

    // Triggers
    if (this.config.includeTriggers && skill.triggerConditions.length > 0) {
      lines.push('  <triggers>');
      for (const trigger of skill.triggerConditions) {
        const desc = trigger.description ? ` description="${this.escapeXml(trigger.description)}"` : '';
        lines.push(`    <trigger type="${trigger.type}"${desc}>${this.escapeXml(trigger.value)}</trigger>`);
      }
      lines.push('  </triggers>');
    }

    // Solution
    if (skill.solution) {
      lines.push(`  <solution>\n${this.indentContent(skill.solution, 4)}\n  </solution>`);
    }

    // Verification
    if (skill.verification) {
      lines.push(`  <verification>${this.escapeXml(skill.verification)}</verification>`);
    }

    // Examples
    if (this.config.includeExamples && skill.examples.length > 0) {
      const examples = skill.examples.slice(0, this.config.maxExamples);
      lines.push('  <examples>');
      for (const example of examples) {
        lines.push('    <example>');
        lines.push(`      <scenario>${this.escapeXml(example.scenario)}</scenario>`);
        if (example.before) {
          lines.push(`      <before><![CDATA[${example.before}]]></before>`);
        }
        if (example.after) {
          lines.push(`      <after><![CDATA[${example.after}]]></after>`);
        }
        lines.push('    </example>');
      }
      lines.push('  </examples>');
    }

    // Notes
    if (skill.notes) {
      lines.push(`  <notes>${this.escapeXml(skill.notes)}</notes>`);
    }

    // Tags (as metadata)
    if (skill.tags.length > 0) {
      lines.push(`  <tags>${skill.tags.map((t) => this.escapeXml(t)).join(', ')}</tags>`);
    }

    lines.push('</skill>');

    return lines.join('\n');
  }

  /**
   * Generate Markdown format skill
   */
  private generateMarkdownSkill(skill: Skill): string {
    const lines: string[] = [];

    // Heading with ID
    const idSuffix = this.config.includeIds ? ` {#${skill.id}}` : '';
    const versionSuffix = this.config.includeVersions ? ` (v${skill.version})` : '';
    lines.push(`### ${skill.name}${versionSuffix}${idSuffix}`);
    lines.push('');

    // Description
    if (skill.description) {
      lines.push(`*${skill.description}*`);
      lines.push('');
    }

    // Problem
    if (skill.problem) {
      lines.push('**Problem:**');
      lines.push(skill.problem);
      lines.push('');
    }

    // Triggers
    if (this.config.includeTriggers && skill.triggerConditions.length > 0) {
      lines.push('**Triggers:**');
      for (const trigger of skill.triggerConditions) {
        const desc = trigger.description ? ` - ${trigger.description}` : '';
        lines.push(`- \`${trigger.value}\` (${trigger.type})${desc}`);
      }
      lines.push('');
    }

    // Solution
    if (skill.solution) {
      lines.push('**Solution:**');
      lines.push(skill.solution);
      lines.push('');
    }

    // Verification
    if (skill.verification) {
      lines.push('**Verification:**');
      lines.push(skill.verification);
      lines.push('');
    }

    // Examples
    if (this.config.includeExamples && skill.examples.length > 0) {
      const examples = skill.examples.slice(0, this.config.maxExamples);
      lines.push('**Examples:**');
      for (const example of examples) {
        lines.push(`- *${example.scenario}*`);
        if (example.before) {
          lines.push('  Before:');
          lines.push('  ```');
          lines.push(`  ${example.before}`);
          lines.push('  ```');
        }
        if (example.after) {
          lines.push('  After:');
          lines.push('  ```');
          lines.push(`  ${example.after}`);
          lines.push('  ```');
        }
      }
      lines.push('');
    }

    // Notes
    if (skill.notes) {
      lines.push('**Notes:**');
      lines.push(skill.notes);
      lines.push('');
    }

    // Tags
    if (skill.tags.length > 0) {
      lines.push(`Tags: ${skill.tags.map((t) => `\`${t}\``).join(', ')}`);
    }

    return lines.join('\n');
  }

  /**
   * Generate JSON format skill
   */
  private generateJsonSkill(skill: Skill): string {
    const obj: Record<string, unknown> = {
      name: skill.name,
      description: skill.description,
    };

    if (this.config.includeIds) {
      obj.id = skill.id;
    }

    if (this.config.includeVersions) {
      obj.version = skill.version;
    }

    if (skill.problem) {
      obj.problem = skill.problem;
    }

    if (this.config.includeTriggers && skill.triggerConditions.length > 0) {
      obj.triggers = skill.triggerConditions;
    }

    if (skill.solution) {
      obj.solution = skill.solution;
    }

    if (skill.verification) {
      obj.verification = skill.verification;
    }

    if (this.config.includeExamples && skill.examples.length > 0) {
      obj.examples = skill.examples.slice(0, this.config.maxExamples);
    }

    if (skill.notes) {
      obj.notes = skill.notes;
    }

    if (skill.tags.length > 0) {
      obj.tags = skill.tags;
    }

    return '```json\n' + JSON.stringify(obj, null, 2) + '\n```';
  }

  /**
   * Filter skills based on selector
   */
  private filterSkills(skills: Skill[], filter?: SkillSelector): Skill[] {
    if (!filter) return skills;

    let result = skills;

    if (filter.ids && filter.ids.length > 0) {
      result = result.filter((s) => filter.ids!.includes(s.id));
    }

    if (filter.tags && filter.tags.length > 0) {
      result = result.filter((s) => s.tags.some((t) => filter.tags!.includes(t)));
    }

    if (filter.minSuccessRate !== undefined) {
      result = result.filter((s) => s.metrics.successRate >= filter.minSuccessRate!);
    }

    if (filter.limit) {
      result = result.slice(0, filter.limit);
    }

    return result;
  }

  /**
   * Generate default header
   */
  private generateDefaultHeader(): string {
    return `# Agent Skills

This file contains skills for the AI agent. Each skill describes a pattern for solving a specific type of problem.

---`;
  }

  /**
   * Format tag name for section header
   */
  private formatTagName(tag: string): string {
    return tag
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }

  /**
   * Escape XML special characters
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
   * Indent content
   */
  private indentContent(content: string, spaces: number): string {
    const indent = ' '.repeat(spaces);
    return content
      .split('\n')
      .map((line) => indent + line)
      .join('\n');
  }
}

/**
 * Create an AGENTS.md generator
 */
export function createAgentsGenerator(config?: AgentsGeneratorConfig): AgentsGenerator {
  return new AgentsGenerator(config);
}
