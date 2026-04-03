/**
 * AGENTS.md Parser
 *
 * Parses AGENTS.md files to import skills into skill bank.
 */

import type { Skill } from '../types.js';
import type { ParsedAgentSkill, ParsedAgentsFile } from './types.js';

/**
 * Parse AGENTS.md content
 */
export class AgentsParser {
  /**
   * Parse AGENTS.md content
   */
  parse(content: string): ParsedAgentsFile {
    const warnings: string[] = [];
    const skills: ParsedAgentSkill[] = [];

    // Try to parse as XML format first
    const xmlSkills = this.parseXmlSkills(content);
    if (xmlSkills.length > 0) {
      skills.push(...xmlSkills);
    }

    // Also try to parse markdown format
    const mdSkills = this.parseMarkdownSkills(content, xmlSkills);
    if (mdSkills.length > 0) {
      // Only add markdown skills that weren't already found as XML
      const existingNames = new Set(skills.map((s) => s.name.toLowerCase()));
      for (const skill of mdSkills) {
        if (!existingNames.has(skill.name.toLowerCase())) {
          skills.push(skill);
        }
      }
    }

    // Extract header (content before first skill)
    const header = this.extractHeader(content, skills);

    // Extract footer (content after last skill)
    const footer = this.extractFooter(content, skills);

    if (skills.length === 0) {
      warnings.push('No skills found in AGENTS.md');
    }

    return { header, skills, footer, warnings };
  }

  /**
   * Convert parsed skill to Skill type
   */
  toSkill(parsed: ParsedAgentSkill, defaults?: Partial<Skill>): Skill {
    const now = new Date();
    const id = parsed.id || this.generateId(parsed.name);

    // Use instructions directly if available, otherwise build from legacy fields
    let instructions = parsed.instructions || '';
    if (!instructions) {
      const instructionParts: string[] = [];
      if (parsed.problem) instructionParts.push(parsed.problem);
      if (parsed.solution) instructionParts.push(parsed.solution);
      if (parsed.verification) instructionParts.push(parsed.verification);
      if (parsed.notes) instructionParts.push(parsed.notes);
      instructions = instructionParts.length > 0
        ? instructionParts.join('\n\n')
        : '';
    }

    return {
      id,
      name: parsed.name,
      version: parsed.version || '1.0.0',
      description: parsed.description || '',
      instructions,
      author: defaults?.author || 'imported',
      tags: parsed.tags || [],
      createdAt: defaults?.createdAt || now,
      updatedAt: now,
      status: 'active',
      metrics: defaults?.metrics || {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
      source: {
        type: 'imported',
        location: 'AGENTS.md',
        importedAt: now,
      },
      ...defaults,
    };
  }

  /**
   * Parse XML format skills
   */
  private parseXmlSkills(content: string): ParsedAgentSkill[] {
    const skills: ParsedAgentSkill[] = [];

    // Match <skill> tags
    const skillRegex = /<skill([^>]*)>([\s\S]*?)<\/skill>/gi;
    let match;

    while ((match = skillRegex.exec(content)) !== null) {
      const attrs = match[1];
      const body = match[2];

      const skill: ParsedAgentSkill = {
        rawContent: match[0],
        name: this.extractXmlTag(body, 'name') || 'Unnamed Skill',
        description: this.extractXmlTag(body, 'description') || '',
      };

      // Extract ID from attributes
      const idMatch = /id="([^"]+)"/.exec(attrs);
      if (idMatch) {
        skill.id = idMatch[1];
      }

      // Extract version from attributes
      const versionMatch = /version="([^"]+)"/.exec(attrs);
      if (versionMatch) {
        skill.version = versionMatch[1];
      }

      // Extract instructions from <content> tag (new format) or legacy fields
      const contentTag = this.extractXmlTag(body, 'content');
      if (contentTag) {
        skill.instructions = contentTag;
      } else {
        // Legacy format: extract structured fields and combine
        skill.problem = this.extractXmlTag(body, 'problem');
        skill.solution = this.extractXmlTag(body, 'solution');
        skill.verification = this.extractXmlTag(body, 'verification');
        skill.notes = this.extractXmlTag(body, 'notes');
      }

      // Extract tags
      const tagsStr = this.extractXmlTag(body, 'tags');
      if (tagsStr) {
        skill.tags = tagsStr.split(',').map((t) => t.trim()).filter((t) => t);
      }

      skills.push(skill);
    }

    return skills;
  }

  /**
   * Parse Markdown format skills
   */
  private parseMarkdownSkills(content: string, existingSkills: ParsedAgentSkill[]): ParsedAgentSkill[] {
    const skills: ParsedAgentSkill[] = [];

    // Match ### headers as skill names
    const sections = content.split(/(?=^###\s)/m);

    for (const section of sections) {
      const headerMatch = /^###\s+(.+?)(?:\s+\(v([\d.]+)\))?(?:\s+\{#([^}]+)\})?\s*$/m.exec(section);
      if (!headerMatch) continue;

      const name = headerMatch[1].trim();
      const version = headerMatch[2];
      const id = headerMatch[3];

      // Skip if already found in XML
      if (existingSkills.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
        continue;
      }

      const skill: ParsedAgentSkill = {
        rawContent: section,
        name,
        description: '',
      };

      if (version) skill.version = version;
      if (id) skill.id = id;

      // Extract description (first italic line)
      const descMatch = /^\*([^*]+)\*$/m.exec(section);
      if (descMatch) {
        skill.description = descMatch[1];
      }

      // Extract content as instructions (everything after description and before Tags)
      const bodyStart = section.indexOf('\n', section.indexOf(headerMatch[0]) + headerMatch[0].length);
      if (bodyStart >= 0) {
        let bodyContent = section.slice(bodyStart).trim();
        // Remove leading description italic
        bodyContent = bodyContent.replace(/^\*[^*]+\*\s*\n?/, '').trim();
        // Remove trailing Tags line
        bodyContent = bodyContent.replace(/\nTags:\s*.+$/m, '').trim();
        if (bodyContent) {
          skill.instructions = bodyContent;
        }
      }

      // Also try legacy format extraction for backwards compat
      if (!skill.instructions) {
        skill.problem = this.extractMarkdownSection(section, 'Problem');
        skill.solution = this.extractMarkdownSection(section, 'Solution');
        skill.verification = this.extractMarkdownSection(section, 'Verification');
        skill.notes = this.extractMarkdownSection(section, 'Notes');
      }

      // Extract tags
      const tagsMatch = /Tags:\s*(.+)$/m.exec(section);
      if (tagsMatch) {
        skill.tags = tagsMatch[1]
          .split(',')
          .map((t) => t.replace(/`/g, '').trim())
          .filter((t) => t);
      }

      skills.push(skill);
    }

    return skills;
  }

  /**
   * Extract content from XML tag
   */
  private extractXmlTag(body: string, tagName: string): string | undefined {
    const regex = new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, 'i');
    const match = regex.exec(body);
    if (match) {
      return this.unescapeXml(match[1].trim());
    }
    return undefined;
  }

  /**
   * Extract CDATA content
   */
  private extractCData(body: string, tagName: string): string | undefined {
    const regex = new RegExp(`<${tagName}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tagName}>`, 'i');
    const match = regex.exec(body);
    if (match) {
      return match[1];
    }
    return undefined;
  }

  /**
   * Unescape XML entities
   */
  private unescapeXml(str: string): string {
    return str
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  /**
   * Extract a markdown section by header
   */
  private extractMarkdownSection(content: string, header: string): string | undefined {
    const regex = new RegExp(`\\*\\*${header}:\\*\\*\\s*([\\s\\S]*?)(?=\\*\\*|Tags:|$)`, 'i');
    const match = regex.exec(content);
    if (match) {
      return match[1].trim();
    }
    return undefined;
  }

  /**
   * Generate ID from skill name
   */
  private generateId(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  /**
   * Extract header content
   */
  private extractHeader(content: string, skills: ParsedAgentSkill[]): string | undefined {
    if (skills.length === 0) return content.trim() || undefined;

    const firstSkill = skills[0];
    const idx = content.indexOf(firstSkill.rawContent);
    if (idx > 0) {
      return content.slice(0, idx).trim() || undefined;
    }
    return undefined;
  }

  /**
   * Extract footer content
   */
  private extractFooter(content: string, skills: ParsedAgentSkill[]): string | undefined {
    if (skills.length === 0) return undefined;

    const lastSkill = skills[skills.length - 1];
    const idx = content.indexOf(lastSkill.rawContent);
    if (idx >= 0) {
      const afterIdx = idx + lastSkill.rawContent.length;
      const footer = content.slice(afterIdx).trim();
      return footer || undefined;
    }
    return undefined;
  }
}

/**
 * Create an AGENTS.md parser
 */
export function createAgentsParser(): AgentsParser {
  return new AgentsParser();
}
