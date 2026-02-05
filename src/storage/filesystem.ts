/**
 * Filesystem storage adapter
 * Compatible with OpenSkills SKILL.md format (YAML frontmatter + Markdown)
 *
 * Directory structure:
 *   basePath/
 *     .skilltree/
 *       config.json           <- optional configuration
 *       skills/               <- default skills location
 *         skill-id/
 *           SKILL.md
 *           .skilltree.json   <- metadata
 *       .versions/            <- version history
 */

import * as fs from 'fs/promises';
import * as fss from 'fs';
import * as path from 'path';
import type {
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  SkillFork,
  LearningCandidateRecord,
  CandidateFilter,
  AntiPatternRecord,
} from '../types.js';
import { BaseStorageAdapter } from './base.js';
import {
  getSkilltreeDir,
  getSkillsDir,
  initSkilltreeDir,
  discoverSkills,
  type DiscoveredSkill,
} from '../federation/skilltree-config.js';

/**
 * Configuration for filesystem storage
 */
export interface FilesystemStorageConfig {
  /** Base directory for skill storage */
  basePath: string;
  /** Use OpenSkills-compatible format (SKILL.md) */
  openSkillsCompatible?: boolean;
  /** Store version history */
  trackVersions?: boolean;
}

/**
 * Metadata stored alongside skills
 */
interface SkillTreeMetadata {
  /** Source information */
  source?: Skill['source'];
  /** Installation/creation info */
  installedAt: string;
  /** Version history references */
  versions?: string[];
  /** Lineage information */
  lineage?: {
    rootId: string;
    parentVersion?: string;
    derivedFrom?: string[];
    forks?: SkillFork[];
  };
  /** Upstream tracking for linked skills from federation */
  upstream?: Skill['upstream'];
  /** Namespace information */
  namespace?: Skill['namespace'];
}

/**
 * Filesystem storage adapter with OpenSkills compatibility
 *
 * Uses .skilltree/ directory structure:
 *   basePath/.skilltree/skills/  <- skills stored here
 *   basePath/.skilltree/.versions/  <- version history
 */
export class FilesystemStorageAdapter extends BaseStorageAdapter {
  private config: Required<FilesystemStorageConfig>;
  private skilltreeDir: string;
  private skillsDir: string;
  private versionsDir: string;

  constructor(config: FilesystemStorageConfig) {
    super();
    this.config = {
      basePath: config.basePath,
      openSkillsCompatible: config.openSkillsCompatible ?? true,
      trackVersions: config.trackVersions ?? true,
    };
    this.skilltreeDir = getSkilltreeDir(this.config.basePath);
    this.skillsDir = getSkillsDir(this.config.basePath);
    this.versionsDir = path.join(this.skilltreeDir, '.versions');
  }

  async initialize(): Promise<void> {
    // Initialize .skilltree directory structure
    await initSkilltreeDir(this.config.basePath);

    // Create versions directory if tracking
    if (this.config.trackVersions) {
      await fs.mkdir(this.versionsDir, { recursive: true });
    }

    this.initialized = true;
  }

  /**
   * Get the base path for this storage
   */
  getBasePath(): string {
    return this.config.basePath;
  }

  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    const skillDir = path.join(this.skillsDir, skill.id);
    await fs.mkdir(skillDir, { recursive: true });

    // Save main skill file
    const skillContent = this.serializeSkill(skill);
    const skillFileName = this.config.openSkillsCompatible ? 'SKILL.md' : 'skill.md';
    await fs.writeFile(path.join(skillDir, skillFileName), skillContent, 'utf-8');

    // Save metadata
    const metadata = this.createMetadata(skill);
    await fs.writeFile(
      path.join(skillDir, '.skilltree.json'),
      JSON.stringify(metadata, null, 2),
      'utf-8'
    );

    // Save version snapshot if tracking
    if (this.config.trackVersions) {
      await this.saveVersionSnapshot(skill);
    }
  }

  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();

    if (version && this.config.trackVersions) {
      return this.getVersionedSkill(id, version);
    }

    // Use discovery to find the skill (supports flexible locations)
    const discovered = await discoverSkills(this.config.basePath);
    const location = discovered.find(d => d.id === id);

    if (!location) {
      return null;
    }

    try {
      const content = await fs.readFile(location.filePath, 'utf-8');
      const metadata = await this.loadMetadata(location.directory);
      return this.parseSkill(id, content, metadata);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    const skills: Skill[] = [];

    // Use discovery to find all skills
    const discovered = await discoverSkills(this.config.basePath);

    for (const location of discovered) {
      try {
        const content = await fs.readFile(location.filePath, 'utf-8');
        const metadata = await this.loadMetadata(location.directory);
        const skill = this.parseSkill(location.id, content, metadata);
        skills.push(skill);
      } catch (error) {
        // Skip unreadable skills
        console.warn(`Failed to read skill at ${location.filePath}:`, error);
      }
    }

    return this.applyFilter(skills, filter);
  }

  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    if (version && this.config.trackVersions) {
      return this.deleteVersion(id, version);
    }

    // Find the skill location
    const discovered = await discoverSkills(this.config.basePath);
    const location = discovered.find(d => d.id === id);

    if (!location) {
      return false;
    }

    try {
      await fs.rm(location.directory, { recursive: true });

      // Also remove version history
      if (this.config.trackVersions) {
        const versionDir = path.join(this.versionsDir, id);
        await fs.rm(versionDir, { recursive: true }).catch(() => {});
      }

      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();

    if (!this.config.trackVersions) {
      // Return just current version
      const skill = await this.getSkill(skillId);
      if (!skill) return [];
      return [
        {
          skillId,
          version: skill.version,
          skill,
          changelog: '',
          createdAt: skill.createdAt,
          contentHash: this.hashContent(skill),
        },
      ];
    }

    const versionDir = path.join(this.versionsDir, skillId);
    const versions: SkillVersion[] = [];

    try {
      const entries = await fs.readdir(versionDir);

      for (const entry of entries) {
        if (!entry.endsWith('.json')) continue;

        const versionPath = path.join(versionDir, entry);
        const content = await fs.readFile(versionPath, 'utf-8');
        const versionData = JSON.parse(content) as SkillVersion & { skill: unknown };

        // Reconstruct dates
        versionData.createdAt = new Date(versionData.createdAt);
        if (versionData.skill) {
          const skill = versionData.skill as Skill;
          skill.createdAt = new Date(skill.createdAt);
          skill.updatedAt = new Date(skill.updatedAt);
        }

        versions.push(versionData);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    return versions.sort((a, b) => this.compareVersions(a.version, b.version));
  }

  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();

    const versions = await this.getVersionHistory(skillId);
    if (versions.length === 0) return null;

    // Find the skill location and load metadata
    const discovered = await discoverSkills(this.config.basePath);
    const location = discovered.find(d => d.id === skillId);
    const metadata = location ? await this.loadMetadata(location.directory) : null;

    return {
      rootId: metadata?.lineage?.rootId || skillId,
      versions,
      forks: metadata?.lineage?.forks || [],
    };
  }

  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    const allSkills = await this.listSkills();
    return this.textSearch(allSkills, query);
  }

  // ==========================================================================
  // Serialization
  // ==========================================================================

  /**
   * Serialize skill to YAML frontmatter + Markdown format
   */
  private serializeSkill(skill: Skill): string {
    const frontmatter = this.buildFrontmatter(skill);
    const body = this.buildBody(skill);
    return `---\n${frontmatter}---\n\n${body}`;
  }

  /**
   * Build YAML frontmatter
   */
  private buildFrontmatter(skill: Skill): string {
    const lines: string[] = [];

    lines.push(`name: ${skill.name}`);
    lines.push(`description: |`);
    lines.push(`  ${skill.description}`);
    lines.push(`version: ${skill.version}`);
    lines.push(`author: ${skill.author}`);
    lines.push(`status: ${skill.status}`);
    lines.push(`date: ${skill.updatedAt.toISOString().split('T')[0]}`);

    if (skill.tags.length > 0) {
      lines.push(`tags:`);
      for (const tag of skill.tags) {
        lines.push(`  - ${tag}`);
      }
    }

    if (skill.parentVersion) {
      lines.push(`parentVersion: ${skill.parentVersion}`);
    }

    if (skill.derivedFrom && skill.derivedFrom.length > 0) {
      lines.push(`derivedFrom:`);
      for (const id of skill.derivedFrom) {
        lines.push(`  - ${id}`);
      }
    }

    return lines.join('\n') + '\n';
  }

  /**
   * Build Markdown body (Claudeception-inspired structure)
   */
  private buildBody(skill: Skill): string {
    const sections: string[] = [];

    // Problem section
    sections.push('## Problem\n');
    sections.push(skill.problem);
    sections.push('');

    // Trigger Conditions section
    if (skill.triggerConditions.length > 0) {
      sections.push('## Trigger Conditions\n');
      for (const trigger of skill.triggerConditions) {
        const desc = trigger.description ? ` - ${trigger.description}` : '';
        sections.push(`- **${trigger.type}**: \`${trigger.value}\`${desc}`);
      }
      sections.push('');
    }

    // Solution section
    sections.push('## Solution\n');
    sections.push(skill.solution);
    sections.push('');

    // Verification section
    sections.push('## Verification\n');
    sections.push(skill.verification);
    sections.push('');

    // Examples section
    if (skill.examples.length > 0) {
      sections.push('## Examples\n');
      for (const example of skill.examples) {
        sections.push(`### ${example.scenario}\n`);
        sections.push('**Before:**');
        sections.push('```');
        sections.push(example.before);
        sections.push('```\n');
        sections.push('**After:**');
        sections.push('```');
        sections.push(example.after);
        sections.push('```');
        sections.push('');
      }
    }

    // Notes section
    if (skill.notes) {
      sections.push('## Notes\n');
      sections.push(skill.notes);
      sections.push('');
    }

    return sections.join('\n');
  }

  /**
   * Parse skill from YAML frontmatter + Markdown content
   */
  private parseSkill(
    id: string,
    content: string,
    metadata?: SkillTreeMetadata | null
  ): Skill {
    const { frontmatter, body } = this.parseFrontmatterAndBody(content);
    const sections = this.parseBodySections(body);

    // Parse frontmatter fields
    const name = this.extractYamlField(frontmatter, 'name') || id;
    const description = this.extractYamlMultiline(frontmatter, 'description') || '';
    const version = this.extractYamlField(frontmatter, 'version') || '1.0.0';
    const author = this.extractYamlField(frontmatter, 'author') || 'unknown';
    const status = (this.extractYamlField(frontmatter, 'status') || 'active') as Skill['status'];
    const dateStr = this.extractYamlField(frontmatter, 'date');
    const tags = this.extractYamlList(frontmatter, 'tags');
    const parentVersion = this.extractYamlField(frontmatter, 'parentVersion');
    const derivedFrom = this.extractYamlList(frontmatter, 'derivedFrom');

    // Parse body sections
    const problem = sections['problem'] || '';
    const solution = sections['solution'] || '';
    const verification = sections['verification'] || '';
    const notes = sections['notes'];
    const triggerConditions = this.parseTriggerConditions(sections['trigger conditions'] || '');
    const examples = this.parseExamples(sections['examples'] || '');

    const date = dateStr ? new Date(dateStr) : new Date();

    // Reconstruct upstream dates if present
    let upstream = metadata?.upstream;
    if (upstream?.syncedAt) {
      upstream = {
        ...upstream,
        syncedAt: new Date(upstream.syncedAt),
      };
    }

    return {
      id,
      name,
      version,
      description,
      problem,
      triggerConditions,
      solution,
      verification,
      examples,
      notes,
      author,
      tags,
      createdAt: date,
      updatedAt: date,
      status,
      parentVersion: parentVersion || undefined,
      derivedFrom: derivedFrom.length > 0 ? derivedFrom : undefined,
      metrics: {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
      source: metadata?.source,
      upstream,
      namespace: metadata?.namespace,
    };
  }

  /**
   * Split content into frontmatter and body
   */
  private parseFrontmatterAndBody(content: string): { frontmatter: string; body: string } {
    const match = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (match) {
      return { frontmatter: match[1], body: match[2] };
    }
    return { frontmatter: '', body: content };
  }

  /**
   * Parse body into sections by ## headers
   */
  private parseBodySections(body: string): Record<string, string> {
    const sections: Record<string, string> = {};
    const parts = body.split(/^## /m);

    for (const part of parts) {
      if (!part.trim()) continue;

      const lines = part.split('\n');
      const header = lines[0]?.trim().toLowerCase();
      const content = lines.slice(1).join('\n').trim();

      if (header) {
        sections[header] = content;
      }
    }

    return sections;
  }

  /**
   * Extract a single-line YAML field
   */
  private extractYamlField(yaml: string, field: string): string | null {
    const match = yaml.match(new RegExp(`^${field}:\\s*(.+)$`, 'm'));
    return match ? match[1].trim() : null;
  }

  /**
   * Extract a multiline YAML field (using |)
   */
  private extractYamlMultiline(yaml: string, field: string): string | null {
    const match = yaml.match(new RegExp(`^${field}:\\s*\\|\\n((?:\\s{2}.+\\n?)+)`, 'm'));
    if (match) {
      return match[1]
        .split('\n')
        .map((line) => line.replace(/^\s{2}/, ''))
        .join('\n')
        .trim();
    }
    // Fallback to single line
    return this.extractYamlField(yaml, field);
  }

  /**
   * Extract a YAML list
   */
  private extractYamlList(yaml: string, field: string): string[] {
    const match = yaml.match(new RegExp(`^${field}:\\n((?:\\s+-\\s+.+\\n?)+)`, 'm'));
    if (match) {
      return match[1]
        .split('\n')
        .map((line) => line.replace(/^\s+-\s+/, '').trim())
        .filter((line) => line.length > 0);
    }
    return [];
  }

  /**
   * Parse trigger conditions from markdown
   */
  private parseTriggerConditions(content: string): Skill['triggerConditions'] {
    const conditions: Skill['triggerConditions'] = [];
    const lines = content.split('\n');

    for (const line of lines) {
      // Match: - **type**: `value` - description
      const match = line.match(/^-\s+\*\*(\w+)\*\*:\s*`([^`]+)`(?:\s*-\s*(.+))?/);
      if (match) {
        conditions.push({
          type: match[1] as Skill['triggerConditions'][0]['type'],
          value: match[2],
          description: match[3]?.trim(),
        });
      }
    }

    return conditions;
  }

  /**
   * Parse examples from markdown
   */
  private parseExamples(content: string): Skill['examples'] {
    const examples: Skill['examples'] = [];
    const parts = content.split(/^### /m);

    for (const part of parts) {
      if (!part.trim()) continue;

      const lines = part.split('\n');
      const scenario = lines[0]?.trim() || 'Example';
      const rest = lines.slice(1).join('\n');

      const beforeMatch = rest.match(/\*\*Before:\*\*\n```\n?([\s\S]*?)```/);
      const afterMatch = rest.match(/\*\*After:\*\*\n```\n?([\s\S]*?)```/);

      if (beforeMatch || afterMatch) {
        examples.push({
          scenario,
          before: beforeMatch?.[1]?.trim() || '',
          after: afterMatch?.[1]?.trim() || '',
        });
      }
    }

    return examples;
  }

  // ==========================================================================
  // Version Management
  // ==========================================================================

  /**
   * Save a version snapshot
   */
  private async saveVersionSnapshot(skill: Skill): Promise<void> {
    const versionDir = path.join(this.versionsDir, skill.id);
    await fs.mkdir(versionDir, { recursive: true });

    const versionFile = path.join(versionDir, `${skill.version}.json`);
    const versionData: SkillVersion = {
      skillId: skill.id,
      version: skill.version,
      skill,
      changelog: '', // Could be enhanced to track changes
      createdAt: new Date(),
      contentHash: this.hashContent(skill),
    };

    await fs.writeFile(versionFile, JSON.stringify(versionData, null, 2), 'utf-8');
  }

  /**
   * Get a specific version of a skill
   */
  private async getVersionedSkill(id: string, version: string): Promise<Skill | null> {
    const versionFile = path.join(this.versionsDir, id, `${version}.json`);

    try {
      const content = await fs.readFile(versionFile, 'utf-8');
      const versionData = JSON.parse(content) as SkillVersion;

      // Reconstruct dates
      const skill = versionData.skill;
      skill.createdAt = new Date(skill.createdAt);
      skill.updatedAt = new Date(skill.updatedAt);

      return skill;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  /**
   * Delete a specific version
   */
  private async deleteVersion(id: string, version: string): Promise<boolean> {
    const versionFile = path.join(this.versionsDir, id, `${version}.json`);

    try {
      await fs.unlink(versionFile);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  // ==========================================================================
  // Metadata
  // ==========================================================================

  /**
   * Create metadata for a skill
   */
  private createMetadata(skill: Skill): SkillTreeMetadata {
    return {
      source: skill.source,
      installedAt: new Date().toISOString(),
      lineage: {
        rootId: skill.id,
        parentVersion: skill.parentVersion,
        derivedFrom: skill.derivedFrom,
      },
      upstream: skill.upstream,
      namespace: skill.namespace,
    };
  }

  /**
   * Load metadata for a skill directory
   */
  private async loadMetadata(skillDir: string): Promise<SkillTreeMetadata | null> {
    const metadataPath = path.join(skillDir, '.skilltree.json');

    try {
      const content = await fs.readFile(metadataPath, 'utf-8');
      return JSON.parse(content) as SkillTreeMetadata;
    } catch {
      return null;
    }
  }

  /**
   * Save metadata for a skill directory
   */
  private async saveMetadata(skillDir: string, metadata: SkillTreeMetadata): Promise<void> {
    const metadataPath = path.join(skillDir, '.skilltree.json');
    await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), 'utf-8');
  }

  // ==========================================================================
  // Utilities
  // ==========================================================================

  /**
   * Compare semantic versions
   */
  private compareVersions(a: string, b: string): number {
    const partsA = a.split('.').map(Number);
    const partsB = b.split('.').map(Number);

    for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
      const numA = partsA[i] || 0;
      const numB = partsB[i] || 0;
      if (numA !== numB) return numA - numB;
    }
    return 0;
  }

  /**
   * Generate content hash
   */
  private hashContent(skill: Skill): string {
    const content = JSON.stringify({
      problem: skill.problem,
      solution: skill.solution,
      triggerConditions: skill.triggerConditions,
    });
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(16);
  }

  // ==========================================================================
  // Learning Candidate Operations
  // ==========================================================================

  private get candidatesDir(): string {
    return path.join(this.skilltreeDir, 'candidates');
  }

  private get antiPatternsDir(): string {
    return path.join(this.skilltreeDir, 'anti-patterns');
  }

  async saveCandidate(candidate: LearningCandidateRecord): Promise<void> {
    this.ensureInitialized();

    await fs.mkdir(this.candidatesDir, { recursive: true });
    const candidatePath = path.join(this.candidatesDir, `${candidate.id}.json`);
    await fs.writeFile(candidatePath, JSON.stringify(candidate, null, 2), 'utf-8');
  }

  async getCandidate(id: string): Promise<LearningCandidateRecord | null> {
    this.ensureInitialized();

    const candidatePath = path.join(this.candidatesDir, `${id}.json`);
    try {
      const content = await fs.readFile(candidatePath, 'utf-8');
      const candidate = JSON.parse(content) as LearningCandidateRecord;
      // Restore Date objects
      candidate.createdAt = new Date(candidate.createdAt);
      candidate.updatedAt = new Date(candidate.updatedAt);
      candidate.source.extractedAt = new Date(candidate.source.extractedAt);
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async listCandidates(filter?: CandidateFilter): Promise<LearningCandidateRecord[]> {
    this.ensureInitialized();

    try {
      const files = await fs.readdir(this.candidatesDir);
      const candidates: LearningCandidateRecord[] = [];

      for (const file of files) {
        if (!file.endsWith('.json')) continue;

        const id = file.replace('.json', '');
        const candidate = await this.getCandidate(id);
        if (candidate) {
          candidates.push(candidate);
        }
      }

      // Apply filters
      let results = candidates;
      if (filter) {
        if (filter.kind && filter.kind.length > 0) {
          results = results.filter((c) => filter.kind!.includes(c.kind));
        }
        if (filter.status && filter.status.length > 0) {
          results = results.filter((c) => filter.status!.includes(c.status));
        }
        if (filter.minConfidence !== undefined) {
          results = results.filter((c) => c.confidence >= filter.minConfidence!);
        }
        if (filter.createdAfter) {
          results = results.filter((c) => c.createdAt >= filter.createdAfter!);
        }
        if (filter.createdBefore) {
          results = results.filter((c) => c.createdAt <= filter.createdBefore!);
        }
      }

      return results;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  async updateCandidateStatus(
    id: string,
    status: 'pending' | 'promoted' | 'rejected',
    details?: { promotedToSkillId?: string; rejectionReason?: string }
  ): Promise<boolean> {
    this.ensureInitialized();

    const candidate = await this.getCandidate(id);
    if (!candidate) return false;

    candidate.status = status;
    candidate.updatedAt = new Date();
    if (details?.promotedToSkillId) {
      candidate.promotedToSkillId = details.promotedToSkillId;
    }
    if (details?.rejectionReason) {
      candidate.rejectionReason = details.rejectionReason;
    }

    await this.saveCandidate(candidate);
    return true;
  }

  async deleteCandidate(id: string): Promise<boolean> {
    this.ensureInitialized();

    const candidatePath = path.join(this.candidatesDir, `${id}.json`);
    try {
      await fs.unlink(candidatePath);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  }

  // ==========================================================================
  // Anti-Pattern Operations
  // ==========================================================================

  async saveAntiPatterns(skillId: string, patterns: AntiPatternRecord[]): Promise<void> {
    this.ensureInitialized();

    await fs.mkdir(this.antiPatternsDir, { recursive: true });
    const patternPath = path.join(this.antiPatternsDir, `${skillId}.json`);
    await fs.writeFile(patternPath, JSON.stringify(patterns, null, 2), 'utf-8');
  }

  async getAntiPatterns(skillId: string): Promise<AntiPatternRecord[]> {
    this.ensureInitialized();

    const patternPath = path.join(this.antiPatternsDir, `${skillId}.json`);
    try {
      const content = await fs.readFile(patternPath, 'utf-8');
      const patterns = JSON.parse(content) as AntiPatternRecord[];
      // Restore Date objects
      for (const pattern of patterns) {
        pattern.learnedAt = new Date(pattern.learnedAt);
      }
      return patterns;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  async listAntiPatterns(): Promise<Array<{ skillId: string; patterns: AntiPatternRecord[] }>> {
    this.ensureInitialized();

    try {
      const files = await fs.readdir(this.antiPatternsDir);
      const results: Array<{ skillId: string; patterns: AntiPatternRecord[] }> = [];

      for (const file of files) {
        if (!file.endsWith('.json')) continue;

        const skillId = file.replace('.json', '');
        const patterns = await this.getAntiPatterns(skillId);
        if (patterns.length > 0) {
          results.push({ skillId, patterns });
        }
      }

      return results;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  // ==========================================================================
  // Fork Tracking
  // ==========================================================================

  async recordFork(sourceSkillId: string, fork: SkillFork): Promise<void> {
    this.ensureInitialized();

    const discovered = await discoverSkills(this.config.basePath);
    const location = discovered.find(d => d.id === sourceSkillId);
    if (!location) return;

    const metadata = await this.loadMetadata(location.directory);
    if (!metadata) return;

    if (!metadata.lineage) {
      metadata.lineage = { rootId: sourceSkillId };
    }
    if (!metadata.lineage.forks) {
      metadata.lineage.forks = [];
    }

    // Avoid duplicates
    const exists = metadata.lineage.forks.some(
      (f) => f.forkedSkillId === fork.forkedSkillId
    );
    if (!exists) {
      metadata.lineage.forks.push(fork);
      await this.saveMetadata(location.directory, metadata);
    }
  }
}
