/**
 * Base storage adapter interface and utilities
 */

import type {
  StorageAdapter,
  Skill,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  SkillFork,
  SkillScope,
  SkillVisibility,
  LearningCandidateRecord,
  CandidateFilter,
  AntiPatternRecord,
} from '../types.js';

/**
 * Abstract base class for storage adapters
 */
export abstract class BaseStorageAdapter implements StorageAdapter {
  protected initialized = false;

  abstract initialize(): Promise<void>;
  abstract saveSkill(skill: Skill): Promise<void>;
  abstract getSkill(id: string, version?: string): Promise<Skill | null>;
  abstract listSkills(filter?: SkillFilter): Promise<Skill[]>;
  abstract deleteSkill(id: string, version?: string): Promise<boolean>;
  abstract getVersionHistory(skillId: string): Promise<SkillVersion[]>;
  abstract getLineage(skillId: string): Promise<SkillLineage | null>;
  abstract searchSkills(query: string): Promise<Skill[]>;

  /**
   * Ensure storage is initialized before operations
   */
  protected ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('Storage not initialized. Call initialize() first.');
    }
  }

  /**
   * Apply filters to a list of skills
   */
  protected applyFilter(skills: Skill[], filter?: SkillFilter): Skill[] {
    if (!filter) return skills;

    return skills.filter((skill) => {
      // Status filter
      if (filter.status && filter.status.length > 0) {
        if (!filter.status.includes(skill.status)) return false;
      }

      // Tags filter (any match)
      if (filter.tags && filter.tags.length > 0) {
        const hasTag = filter.tags.some((tag) => skill.tags.includes(tag));
        if (!hasTag) return false;
      }

      // Author filter
      if (filter.author && skill.author !== filter.author) {
        return false;
      }

      // Success rate filter
      if (
        filter.minSuccessRate !== undefined &&
        skill.metrics.successRate < filter.minSuccessRate
      ) {
        return false;
      }

      // Date filters
      if (filter.createdAfter && skill.createdAt < filter.createdAfter) {
        return false;
      }
      if (filter.createdBefore && skill.createdAt > filter.createdBefore) {
        return false;
      }

      // Namespace filters (for multi-tier skill trees)
      if (!this.applyNamespaceFilter(skill, filter)) {
        return false;
      }

      return true;
    });
  }

  /**
   * Apply namespace-related filters to a skill
   */
  protected applyNamespaceFilter(skill: Skill, filter: SkillFilter): boolean {
    const namespace = skill.namespace;

    // Scope filter
    if (filter.scope) {
      const scopes = Array.isArray(filter.scope) ? filter.scope : [filter.scope];
      const skillScope = namespace?.scope || 'personal';
      if (!scopes.includes(skillScope)) return false;
    }

    // Owner filter
    if (filter.owner) {
      const skillOwner = namespace?.owner;
      if (skillOwner !== filter.owner) return false;
    }

    // Team filter
    if (filter.team) {
      const skillTeam = namespace?.team;
      if (skillTeam !== filter.team) return false;
    }

    // Visibility filter
    if (filter.visibility) {
      const visibilities = Array.isArray(filter.visibility)
        ? filter.visibility
        : [filter.visibility];
      const skillVisibility = namespace?.visibility || 'private';
      if (!visibilities.includes(skillVisibility)) return false;
    }

    // Accessibility filter (can this agent access this skill?)
    if (filter.accessibleBy) {
      if (!this.canAgentAccessSkill(skill, filter.accessibleBy, filter.accessibleByTeam)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Check if an agent can access a skill based on namespace rules
   */
  protected canAgentAccessSkill(
    skill: Skill,
    agentId: string,
    agentTeam?: string
  ): boolean {
    const namespace = skill.namespace;

    // No namespace = accessible to all (backward compatibility)
    if (!namespace) return true;

    // Owner always has access
    if (namespace.owner === agentId) return true;

    // Check visibility
    switch (namespace.visibility) {
      case 'public':
        return true;

      case 'team-only':
        // Agent must be in the same team
        return agentTeam !== undefined && agentTeam === namespace.team;

      case 'private':
        // Only owner has access
        return namespace.owner === agentId;

      default:
        return false;
    }
  }

  /**
   * Simple text search across skill fields
   */
  protected textSearch(skills: Skill[], query: string): Skill[] {
    const lowerQuery = query.toLowerCase();
    const terms = lowerQuery.split(/\s+/).filter((t) => t.length > 0);

    return skills.filter((skill) => {
      const searchText = [
        skill.name,
        skill.description,
        skill.problem,
        skill.solution,
        ...skill.tags,
        skill.triggerConditions.map((t) => t.value).join(' '),
      ]
        .join(' ')
        .toLowerCase();

      // All terms must match
      return terms.every((term) => searchText.includes(term));
    });
  }
}

/**
 * In-memory storage adapter (useful for testing)
 */
export class MemoryStorageAdapter extends BaseStorageAdapter {
  private skills = new Map<string, Map<string, Skill>>(); // skillId -> version -> skill
  private lineages = new Map<string, SkillLineage>();
  private candidates = new Map<string, LearningCandidateRecord>();
  private antiPatterns = new Map<string, AntiPatternRecord[]>(); // skillId -> patterns

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    // Get or create version map for this skill
    if (!this.skills.has(skill.id)) {
      this.skills.set(skill.id, new Map());
    }

    const versionMap = this.skills.get(skill.id)!;
    versionMap.set(skill.version, { ...skill });

    // Update lineage
    this.updateLineage(skill);
  }

  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();

    const versionMap = this.skills.get(id);
    if (!versionMap) return null;

    if (version) {
      return versionMap.get(version) || null;
    }

    // Return latest version
    const versions = Array.from(versionMap.keys()).sort(this.compareVersions);
    const latestVersion = versions[versions.length - 1];
    return latestVersion ? versionMap.get(latestVersion) || null : null;
  }

  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    // Get latest version of each skill
    const skills: Skill[] = [];
    for (const versionMap of this.skills.values()) {
      const versions = Array.from(versionMap.keys()).sort(this.compareVersions);
      const latestVersion = versions[versions.length - 1];
      if (latestVersion) {
        const skill = versionMap.get(latestVersion);
        if (skill) skills.push(skill);
      }
    }

    return this.applyFilter(skills, filter);
  }

  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    if (version) {
      const versionMap = this.skills.get(id);
      if (!versionMap) return false;
      return versionMap.delete(version);
    }

    // Delete all versions
    const existed = this.skills.has(id);
    this.skills.delete(id);
    this.lineages.delete(id);
    return existed;
  }

  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();

    const versionMap = this.skills.get(skillId);
    if (!versionMap) return [];

    const versions: SkillVersion[] = [];
    for (const [version, skill] of versionMap) {
      versions.push({
        skillId,
        version,
        skill,
        changelog: '', // Not tracked in memory
        createdAt: skill.createdAt,
        contentHash: this.hashSkill(skill),
      });
    }

    return versions.sort((a, b) => this.compareVersions(a.version, b.version));
  }

  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();
    return this.lineages.get(skillId) || null;
  }

  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    const allSkills = await this.listSkills();
    return this.textSearch(allSkills, query);
  }

  private updateLineage(skill: Skill): void {
    if (!this.lineages.has(skill.id)) {
      this.lineages.set(skill.id, {
        rootId: skill.id,
        versions: [],
        forks: [],
      });
    }

    const lineage = this.lineages.get(skill.id)!;
    const existingIndex = lineage.versions.findIndex((v) => v.version === skill.version);

    const versionEntry: SkillVersion = {
      skillId: skill.id,
      version: skill.version,
      skill,
      changelog: '',
      createdAt: skill.createdAt,
      contentHash: this.hashSkill(skill),
    };

    if (existingIndex >= 0) {
      lineage.versions[existingIndex] = versionEntry;
    } else {
      lineage.versions.push(versionEntry);
      lineage.versions.sort((a, b) => this.compareVersions(a.version, b.version));
    }
  }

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

  private hashSkill(skill: Skill): string {
    // Simple hash for content integrity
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

  /**
   * Clear all stored skills (for testing)
   */
  clear(): void {
    this.skills.clear();
    this.lineages.clear();
    this.candidates.clear();
    this.antiPatterns.clear();
  }

  // ==========================================================================
  // Learning Candidate Operations
  // ==========================================================================

  async saveCandidate(candidate: LearningCandidateRecord): Promise<void> {
    this.ensureInitialized();
    this.candidates.set(candidate.id, { ...candidate });
  }

  async getCandidate(id: string): Promise<LearningCandidateRecord | null> {
    this.ensureInitialized();
    return this.candidates.get(id) || null;
  }

  async listCandidates(filter?: CandidateFilter): Promise<LearningCandidateRecord[]> {
    this.ensureInitialized();
    let results = Array.from(this.candidates.values());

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
  }

  async updateCandidateStatus(
    id: string,
    status: 'pending' | 'promoted' | 'rejected',
    details?: { promotedToSkillId?: string; rejectionReason?: string }
  ): Promise<boolean> {
    this.ensureInitialized();
    const candidate = this.candidates.get(id);
    if (!candidate) return false;

    candidate.status = status;
    candidate.updatedAt = new Date();
    if (details?.promotedToSkillId) {
      candidate.promotedToSkillId = details.promotedToSkillId;
    }
    if (details?.rejectionReason) {
      candidate.rejectionReason = details.rejectionReason;
    }

    return true;
  }

  async deleteCandidate(id: string): Promise<boolean> {
    this.ensureInitialized();
    return this.candidates.delete(id);
  }

  // ==========================================================================
  // Anti-Pattern Operations
  // ==========================================================================

  async saveAntiPatterns(skillId: string, patterns: AntiPatternRecord[]): Promise<void> {
    this.ensureInitialized();
    this.antiPatterns.set(skillId, [...patterns]);
  }

  async getAntiPatterns(skillId: string): Promise<AntiPatternRecord[]> {
    this.ensureInitialized();
    return this.antiPatterns.get(skillId) || [];
  }

  async listAntiPatterns(): Promise<Array<{ skillId: string; patterns: AntiPatternRecord[] }>> {
    this.ensureInitialized();
    const results: Array<{ skillId: string; patterns: AntiPatternRecord[] }> = [];
    for (const [skillId, patterns] of this.antiPatterns) {
      results.push({ skillId, patterns });
    }
    return results;
  }

  // ==========================================================================
  // Fork Tracking
  // ==========================================================================

  async recordFork(sourceSkillId: string, fork: SkillFork): Promise<void> {
    this.ensureInitialized();
    const lineage = this.lineages.get(sourceSkillId);
    if (lineage) {
      // Avoid duplicates
      const exists = lineage.forks.some(
        (f) => f.forkedSkillId === fork.forkedSkillId
      );
      if (!exists) {
        lineage.forks.push(fork);
      }
    }
  }
}
