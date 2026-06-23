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
    const queryTerms = this.tokenize(query);
    if (queryTerms.length === 0) return [];

    const N = skills.length;
    const k1 = 1.5;
    const b = 0.75;

    const docs = skills.map(skill => ({
      skill,
      terms: this.tokenize(
        [skill.name, skill.description, ...skill.tags].join(' ')
      ),
    }));

    const avgDl = docs.reduce((sum, d) => sum + d.terms.length, 0) / (N || 1);

    const df = new Map<string, number>();
    for (const doc of docs) {
      const unique = new Set(doc.terms);
      for (const t of unique) {
        df.set(t, (df.get(t) ?? 0) + 1);
      }
    }

    // Only the distinct query terms that actually occur in the corpus are
    // required; a term absent from every document would otherwise make every
    // doc fail the AND check and return zero results.
    const requiredTerms = [...new Set(queryTerms)].filter(qt => (df.get(qt) ?? 0) > 0);

    const scored = docs.map(doc => {
      let score = 0;
      const tf = new Map<string, number>();
      for (const t of doc.terms) {
        tf.set(t, (tf.get(t) ?? 0) + 1);
      }

      // AND semantics: a document must contain every required query term.
      // BM25 alone scores docs that match only a subset, which would surface
      // partial matches; gate on full coverage before scoring.
      const matchesAll = requiredTerms.every(qt => (tf.get(qt) ?? 0) > 0);
      if (!matchesAll) {
        return { skill: doc.skill, score: 0 };
      }

      for (const qt of queryTerms) {
        const termDf = df.get(qt) ?? 0;
        if (termDf === 0) continue;
        const idf = Math.log((N - termDf + 0.5) / (termDf + 0.5) + 1);
        const termTf = tf.get(qt) ?? 0;
        const tfNorm = (termTf * (k1 + 1)) / (termTf + k1 * (1 - b + b * doc.terms.length / avgDl));
        score += idf * tfNorm;
      }

      return { skill: doc.skill, score };
    });

    return scored
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(s => s.skill);
  }

  private static readonly STOP_WORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
    'should', 'may', 'might', 'shall', 'can', 'to', 'of', 'in', 'for',
    'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'and',
    'but', 'or', 'not', 'so', 'yet', 'if', 'when', 'that', 'this', 'it',
    'its', 'also', 'which', 'what', 'how', 'why', 'where',
  ]);

  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .split(/\W+/)
      .filter(t => t.length > 1 && !BaseStorageAdapter.STOP_WORDS.has(t))
      .map(t => BaseStorageAdapter.stem(t));
  }

  private static stem(word: string): string {
    if (word.length <= 3) return word;
    let w = word;
    w = w.replace(/ies$/, 'y');
    w = w.replace(/(ation|tion)$/, 't');
    w = w.replace(/sion$/, 's');
    w = w.replace(/(ing|ment|ness|able|ible|ous|ive|ful|less|ize|ise|ance|ence)$/, '');
    w = w.replace(/([^aeiou])ed$/, '$1');
    w = w.replace(/es$/, '');
    w = w.replace(/([^s])s$/, '$1');
    // Deduplicate trailing consonant (e.g. debugg -> debug)
    w = w.replace(/(.)\1$/, '$1');
    if (w.length <= 1) return word;
    return w;
  }
}

/**
 * In-memory storage adapter (useful for testing)
 */
export class MemoryStorageAdapter extends BaseStorageAdapter {
  private skills = new Map<string, Map<string, Skill>>(); // skillId -> version -> skill
  private lineages = new Map<string, SkillLineage>();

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
      instructions: skill.instructions,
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
