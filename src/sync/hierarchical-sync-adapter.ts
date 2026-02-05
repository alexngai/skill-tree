/**
 * Hierarchical Sync Adapter
 *
 * Orchestrates synchronization across multiple skill tree tiers (personal, team, global).
 * Enables users to maintain specialized personal skill trees while syncing with larger
 * team or organizational repositories.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Skill, SkillScope, SkillNamespace, SkillVisibility, SkillStatus } from '../types.js';
import { GitSyncAdapter, GitSyncAdapterOptions } from './git-sync-adapter.js';
import { ConflictStore } from './conflict-store.js';
import type {
  SyncConfig,
  SyncResult,
  SyncStatus,
  PullOptions,
  PushOptions,
  HierarchicalSyncConfig,
  HierarchicalSyncResult,
  SyncTierConfig,
  HierarchicalAgentConfig,
  CrossTierConflict,
  SkillPromotion,
  PromoteOptions,
  DemoteOptions,
  HierarchicalSyncFilter,
  ScopeConflictStrategy,
  SkillConflict,
} from './types.js';

/**
 * Options for creating a HierarchicalSyncAdapter
 */
export interface HierarchicalSyncAdapterOptions {
  /** Base path for local skill storage */
  basePath: string;

  /** Hierarchical sync configuration */
  config: HierarchicalSyncConfig;
}

/**
 * State tracked per tier
 */
interface TierState {
  name: string;
  scope: SkillScope;
  adapter: GitSyncAdapter | null;
  localPath: string;
  enabled: boolean;
  readOnly: boolean;
}

/**
 * Hierarchical sync adapter for multi-tier skill synchronization
 *
 * Supports three tiers:
 * - Personal: Private skills for individual agents
 * - Team: Skills shared within a team/organization
 * - Global: Public skills shared across all teams
 *
 * Each tier can have its own git repository or local storage.
 */
const VALID_STATUSES: Set<string> = new Set(['draft', 'active', 'deprecated', 'experimental']);
function isValidStatus(value: unknown): value is SkillStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value);
}

export class HierarchicalSyncAdapter {
  private basePath: string;
  private config: HierarchicalSyncConfig;
  private tiers: Map<string, TierState> = new Map();
  private conflictStore: ConflictStore;
  private initialized = false;

  constructor(options: HierarchicalSyncAdapterOptions) {
    this.basePath = options.basePath;
    this.config = options.config;
    this.conflictStore = new ConflictStore(options.basePath);
  }

  /**
   * Initialize the adapter and all tier adapters
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Ensure base directory exists
    await fs.promises.mkdir(this.basePath, { recursive: true });

    // Initialize conflict store
    await this.conflictStore.initialize();

    // Initialize each tier
    for (const tierConfig of this.config.tiers) {
      await this.initializeTier(tierConfig);
    }

    this.initialized = true;
  }

  /**
   * Initialize a single tier
   */
  private async initializeTier(tierConfig: SyncTierConfig): Promise<void> {
    const localPath = tierConfig.localPath ||
      path.join(this.basePath, tierConfig.scope);

    // Ensure tier directory exists
    await fs.promises.mkdir(localPath, { recursive: true });

    let adapter: GitSyncAdapter | null = null;

    // Create GitSyncAdapter if remote is configured
    if (tierConfig.remote && tierConfig.enabled) {
      const syncConfig: SyncConfig = {
        remote: {
          ...tierConfig.remote,
          skillsPath: tierConfig.skillsPath || `skills/${tierConfig.scope}/`,
        },
        agent: this.config.agent,
        sync: {
          ...this.config.sync,
          pullStrategy: tierConfig.pullStrategy || this.config.sync.pullStrategy,
          pushStrategy: tierConfig.pushStrategy === 'disabled'
            ? 'manual'
            : tierConfig.pushStrategy || this.config.sync.pushStrategy,
        },
        conflicts: this.config.conflicts,
      };

      const adapterOptions: GitSyncAdapterOptions = {
        repoPath: localPath,
        config: syncConfig,
      };

      adapter = new GitSyncAdapter(adapterOptions);

      // Try to initialize, but don't fail if it's not a git repo yet
      try {
        await adapter.initialize();
      } catch (err) {
        // If not a git repo, we'll work in local-only mode
        adapter = null;
      }
    }

    this.tiers.set(tierConfig.name, {
      name: tierConfig.name,
      scope: tierConfig.scope,
      adapter,
      localPath,
      enabled: tierConfig.enabled,
      readOnly: tierConfig.readOnly || false,
    });
  }

  /**
   * Ensure adapter is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('HierarchicalSyncAdapter not initialized. Call initialize() first.');
    }
  }

  // ===========================================================================
  // Core Sync Operations
  // ===========================================================================

  /**
   * Sync all enabled tiers
   */
  async syncAll(options?: {
    filter?: HierarchicalSyncFilter;
    dryRun?: boolean;
  }): Promise<HierarchicalSyncResult> {
    this.ensureInitialized();

    const result: HierarchicalSyncResult = {
      tierResults: new Map(),
      success: true,
      promoted: [],
      crossTierConflicts: [],
      summary: {
        totalPulled: 0,
        totalPushed: 0,
        totalConflicts: 0,
        totalAutoMerged: 0,
      },
    };

    // Sync each tier in order: global -> team -> personal (pull)
    // This ensures higher-tier changes are available before lower-tier sync
    const tiersInPullOrder = this.getTiersInOrder('pull');

    for (const tierState of tiersInPullOrder) {
      if (!tierState.enabled || !tierState.adapter) continue;

      try {
        const pullResult = await tierState.adapter.pull({
          dryRun: options?.dryRun,
        });

        result.tierResults.set(tierState.name, pullResult);
        result.summary.totalPulled += pullResult.pulled.length;
        result.summary.totalConflicts += pullResult.conflicts.length;
        result.summary.totalAutoMerged += pullResult.autoMerged.length;

        if (pullResult.errors.length > 0) {
          result.success = false;
        }
      } catch (err) {
        result.success = false;
      }
    }

    // Check for cross-tier conflicts
    result.crossTierConflicts = await this.detectCrossTierConflicts();

    // Push changes in reverse order: personal -> team -> global
    const tiersInPushOrder = this.getTiersInOrder('push');

    for (const tierState of tiersInPushOrder) {
      if (!tierState.enabled || !tierState.adapter || tierState.readOnly) continue;

      try {
        const pushResult = await tierState.adapter.push({});

        // Merge push results into tier results
        const existingResult = result.tierResults.get(tierState.name);
        if (existingResult) {
          existingResult.pushed.push(...pushResult.pushed);
          existingResult.errors.push(...pushResult.errors);
        } else {
          result.tierResults.set(tierState.name, pushResult);
        }

        result.summary.totalPushed += pushResult.pushed.length;

        if (pushResult.errors.length > 0) {
          result.success = false;
        }
      } catch (err) {
        result.success = false;
      }
    }

    return result;
  }

  /**
   * Pull from a specific tier
   */
  async pullTier(tierName: string, options?: PullOptions): Promise<SyncResult> {
    this.ensureInitialized();

    const tier = this.tiers.get(tierName);
    if (!tier) {
      throw new Error(`Unknown tier: ${tierName}`);
    }

    if (!tier.adapter) {
      throw new Error(`Tier ${tierName} has no remote configured`);
    }

    return tier.adapter.pull(options);
  }

  /**
   * Push to a specific tier
   */
  async pushTier(tierName: string, options?: PushOptions): Promise<SyncResult> {
    this.ensureInitialized();

    const tier = this.tiers.get(tierName);
    if (!tier) {
      throw new Error(`Unknown tier: ${tierName}`);
    }

    if (!tier.adapter) {
      throw new Error(`Tier ${tierName} has no remote configured`);
    }

    if (tier.readOnly) {
      throw new Error(`Tier ${tierName} is read-only`);
    }

    return tier.adapter.push(options);
  }

  /**
   * Get status for all tiers
   */
  async status(): Promise<Map<string, SyncStatus>> {
    this.ensureInitialized();

    const statuses = new Map<string, SyncStatus>();

    for (const [name, tier] of this.tiers) {
      if (tier.adapter) {
        const status = await tier.adapter.status();
        statuses.set(name, status);
      } else {
        // Local-only tier
        statuses.set(name, {
          configured: true,
          connected: false,
          localAhead: 0,
          remoteBehind: 0,
          pendingConflicts: 0,
          modifiedSkills: [],
          stagedSkills: [],
          branch: 'local',
          remoteUrl: 'local',
        });
      }
    }

    return statuses;
  }

  // ===========================================================================
  // Skill Operations with Scoping
  // ===========================================================================

  /**
   * Save a skill to the appropriate tier based on its namespace
   */
  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    const scope = skill.namespace?.scope || this.config.defaultScope;
    const tier = this.getTierByScope(scope);

    if (!tier) {
      throw new Error(`No tier configured for scope: ${scope}`);
    }

    // Ensure skill has proper namespace
    const namespacedSkill = this.ensureNamespace(skill);

    // Write skill to tier's local storage
    await this.writeSkillToTier(namespacedSkill, tier);
  }

  /**
   * Get a skill by ID, searching across tiers
   */
  async getSkill(
    skillId: string,
    options?: { preferTier?: string; scope?: SkillScope }
  ): Promise<Skill | null> {
    this.ensureInitialized();

    // If scope specified, search only that tier
    if (options?.scope) {
      const tier = this.getTierByScope(options.scope);
      if (tier) {
        return this.readSkillFromTier(skillId, tier);
      }
      return null;
    }

    // If preferred tier specified, try it first
    if (options?.preferTier) {
      const tier = this.tiers.get(options.preferTier);
      if (tier) {
        const skill = await this.readSkillFromTier(skillId, tier);
        if (skill) return skill;
      }
    }

    // Search tiers in priority order: personal -> team -> global
    for (const tier of this.getTiersInOrder('search')) {
      const skill = await this.readSkillFromTier(skillId, tier);
      if (skill) return skill;
    }

    return null;
  }

  /**
   * List skills across all accessible tiers
   */
  async listSkills(options?: {
    scopes?: SkillScope[];
    visibleTo?: string;
  }): Promise<Skill[]> {
    this.ensureInitialized();

    const skills: Skill[] = [];
    const agentId = this.config.agent.id;
    const agentTeam = this.config.agent.team;

    for (const tier of this.tiers.values()) {
      if (!tier.enabled) continue;

      // Check if we should include this tier based on scope filter
      if (options?.scopes && !options.scopes.includes(tier.scope)) {
        continue;
      }

      const tierSkills = await this.listSkillsInTier(tier);

      // Filter by visibility
      for (const skill of tierSkills) {
        if (this.canAccessSkill(skill, agentId, agentTeam)) {
          skills.push(skill);
        }
      }
    }

    return skills;
  }

  // ===========================================================================
  // Skill Promotion/Demotion
  // ===========================================================================

  /**
   * Promote a skill from a lower tier to a higher tier
   */
  async promoteSkill(
    skillId: string,
    options: PromoteOptions
  ): Promise<SkillPromotion> {
    this.ensureInitialized();

    // Find the skill in lower tiers
    const sourceTier = await this.findSkillTier(skillId);
    if (!sourceTier) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    const targetTier = this.tiers.get(options.targetTier);
    if (!targetTier) {
      throw new Error(`Unknown target tier: ${options.targetTier}`);
    }

    // Verify promotion direction (lower -> higher scope)
    if (!this.isHigherScope(targetTier.scope, sourceTier.scope)) {
      throw new Error(
        `Cannot promote from ${sourceTier.scope} to ${targetTier.scope}`
      );
    }

    // Read the source skill
    const skill = await this.readSkillFromTier(skillId, sourceTier);
    if (!skill) {
      throw new Error(`Could not read skill: ${skillId}`);
    }

    // Check for ID collision in target tier
    const newSkillId = options.newSkillId || skillId;
    const existingInTarget = await this.readSkillFromTier(newSkillId, targetTier);

    if (existingInTarget && !options.newSkillId) {
      // Need to namespace the skill
      const namespacedId = `${this.config.agent.id}-${skillId}`;
      return this.promoteSkill(skillId, {
        ...options,
        newSkillId: namespacedId,
      });
    }

    // Create promoted skill
    const promotedSkill: Skill = {
      ...skill,
      id: newSkillId,
      namespace: {
        scope: targetTier.scope,
        owner: targetTier.scope === 'team'
          ? this.config.agent.team || this.config.agent.id
          : 'global',
        team: this.config.agent.team,
        visibility: options.newVisibility ||
          (targetTier.scope === 'global' ? 'public' : 'team-only'),
        promotedFrom: {
          originalId: skillId,
          originalOwner: this.config.agent.id,
          promotedAt: new Date(),
        },
      },
      updatedAt: new Date(),
    };

    // Write to target tier
    await this.writeSkillToTier(promotedSkill, targetTier);

    // Optionally remove from source tier
    if (!options.keepOriginal) {
      await this.deleteSkillFromTier(skillId, sourceTier);
    }

    const promotion: SkillPromotion = {
      skillId,
      fromTier: sourceTier.name,
      toTier: targetTier.name,
      newSkillId: newSkillId !== skillId ? newSkillId : undefined,
      promotedAt: new Date(),
      promotedBy: this.config.agent.id,
    };

    return promotion;
  }

  /**
   * Create a personal copy of a team/global skill
   */
  async demoteSkill(
    skillId: string,
    options: DemoteOptions
  ): Promise<Skill> {
    this.ensureInitialized();

    const sourceTier = await this.findSkillTier(skillId);
    if (!sourceTier) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    const targetTier = this.tiers.get(options.targetTier);
    if (!targetTier) {
      throw new Error(`Unknown target tier: ${options.targetTier}`);
    }

    const skill = await this.readSkillFromTier(skillId, sourceTier);
    if (!skill) {
      throw new Error(`Could not read skill: ${skillId}`);
    }

    const newSkillId = options.newSkillId || `${skillId}-personal`;

    const demotedSkill: Skill = {
      ...skill,
      id: newSkillId,
      namespace: {
        scope: targetTier.scope,
        owner: this.config.agent.id,
        visibility: 'private',
      },
      derivedFrom: options.markAsFork
        ? [...(skill.derivedFrom || []), skillId]
        : skill.derivedFrom,
      updatedAt: new Date(),
    };

    await this.writeSkillToTier(demotedSkill, targetTier);

    return demotedSkill;
  }

  // ===========================================================================
  // Cross-Tier Conflict Detection
  // ===========================================================================

  /**
   * Detect conflicts between skills in different tiers
   */
  async detectCrossTierConflicts(): Promise<CrossTierConflict[]> {
    this.ensureInitialized();

    const conflicts: CrossTierConflict[] = [];
    const tiersArray = Array.from(this.tiers.values()).filter(t => t.enabled);

    // Compare each pair of tiers
    for (let i = 0; i < tiersArray.length; i++) {
      for (let j = i + 1; j < tiersArray.length; j++) {
        const lowerTier = this.isHigherScope(tiersArray[j].scope, tiersArray[i].scope)
          ? tiersArray[i]
          : tiersArray[j];
        const higherTier = lowerTier === tiersArray[i]
          ? tiersArray[j]
          : tiersArray[i];

        const tierConflicts = await this.detectConflictsBetweenTiers(
          lowerTier,
          higherTier
        );
        conflicts.push(...tierConflicts);
      }
    }

    return conflicts;
  }

  /**
   * Resolve a cross-tier conflict
   */
  async resolveCrossTierConflict(
    conflict: CrossTierConflict,
    resolution: 'promote' | 'keep-separate' | 'merge' | 'delete-lower'
  ): Promise<void> {
    this.ensureInitialized();

    switch (resolution) {
      case 'promote':
        // Promote lower tier skill to higher tier
        const lowerTier = this.getTierByName(conflict.lowerTier);
        if (!lowerTier) break;

        await this.promoteSkill(conflict.lowerTierSkillId, {
          targetTier: conflict.higherTier,
          newSkillId: conflict.higherTierSkillId,
          keepOriginal: false,
        });
        break;

      case 'keep-separate':
        // Rename lower tier skill to avoid collision
        const skill = await this.getSkill(conflict.lowerTierSkillId, {
          scope: this.getScopeForTier(conflict.lowerTier),
        });
        if (skill) {
          const newId = `${this.config.agent.id}-${skill.id}`;
          skill.id = newId;
          await this.saveSkill(skill);
          // Delete old skill
          const tier = this.getTierByName(conflict.lowerTier);
          if (tier) {
            await this.deleteSkillFromTier(conflict.lowerTierSkillId, tier);
          }
        }
        break;

      case 'merge':
        // Merge skills and save to higher tier
        // TODO: Implement skill merging
        break;

      case 'delete-lower':
        // Simply delete the lower tier skill
        const deleteTier = this.getTierByName(conflict.lowerTier);
        if (deleteTier) {
          await this.deleteSkillFromTier(conflict.lowerTierSkillId, deleteTier);
        }
        break;
    }
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  private getTiersInOrder(
    operation: 'pull' | 'push' | 'search'
  ): TierState[] {
    const tiers = Array.from(this.tiers.values());

    const scopeOrder: Record<SkillScope, number> = {
      global: 0,
      team: 1,
      personal: 2,
    };

    // For pull: global -> team -> personal (higher scopes first)
    // For push/search: personal -> team -> global (lower scopes first)
    return tiers.sort((a, b) => {
      const orderA = scopeOrder[a.scope];
      const orderB = scopeOrder[b.scope];
      return operation === 'pull' ? orderA - orderB : orderB - orderA;
    });
  }

  private getTierByScope(scope: SkillScope): TierState | undefined {
    for (const tier of this.tiers.values()) {
      if (tier.scope === scope) return tier;
    }
    return undefined;
  }

  private getTierByName(name: string): TierState | undefined {
    return this.tiers.get(name);
  }

  private getScopeForTier(tierName: string): SkillScope | undefined {
    const tier = this.tiers.get(tierName);
    return tier?.scope;
  }

  private isHigherScope(scope1: SkillScope, scope2: SkillScope): boolean {
    const order: Record<SkillScope, number> = {
      personal: 0,
      team: 1,
      global: 2,
    };
    return order[scope1] > order[scope2];
  }

  private ensureNamespace(skill: Skill): Skill {
    if (skill.namespace) return skill;

    return {
      ...skill,
      namespace: {
        scope: this.config.defaultScope,
        owner: this.config.agent.id,
        team: this.config.agent.team,
        visibility: this.config.defaultVisibility,
      },
    };
  }

  private canAccessSkill(
    skill: Skill,
    agentId: string,
    agentTeam?: string
  ): boolean {
    const namespace = skill.namespace;

    // No namespace = accessible to all
    if (!namespace) return true;

    // Owner always has access
    if (namespace.owner === agentId) return true;

    // Check visibility
    switch (namespace.visibility) {
      case 'public':
        return true;

      case 'team-only':
        return agentTeam === namespace.team;

      case 'private':
        return namespace.owner === agentId;

      default:
        return false;
    }
  }

  private async findSkillTier(skillId: string): Promise<TierState | null> {
    for (const tier of this.getTiersInOrder('search')) {
      const skill = await this.readSkillFromTier(skillId, tier);
      if (skill) return tier;
    }
    return null;
  }

  private async readSkillFromTier(
    skillId: string,
    tier: TierState
  ): Promise<Skill | null> {
    const skillPath = path.join(tier.localPath, 'skills', skillId, 'SKILL.md');

    if (!fs.existsSync(skillPath)) {
      return null;
    }

    try {
      const content = await fs.promises.readFile(skillPath, 'utf-8');
      return this.parseSkillContent(content, skillId, tier.scope);
    } catch {
      return null;
    }
  }

  private async writeSkillToTier(skill: Skill, tier: TierState): Promise<void> {
    const skillDir = path.join(tier.localPath, 'skills', skill.id);
    const skillPath = path.join(skillDir, 'SKILL.md');

    await fs.promises.mkdir(skillDir, { recursive: true });

    const content = this.buildSkillContent(skill);
    await fs.promises.writeFile(skillPath, content, 'utf-8');
  }

  private async deleteSkillFromTier(
    skillId: string,
    tier: TierState
  ): Promise<boolean> {
    const skillDir = path.join(tier.localPath, 'skills', skillId);

    if (!fs.existsSync(skillDir)) {
      return false;
    }

    await fs.promises.rm(skillDir, { recursive: true });
    return true;
  }

  private async listSkillsInTier(tier: TierState): Promise<Skill[]> {
    const skillsDir = path.join(tier.localPath, 'skills');

    if (!fs.existsSync(skillsDir)) {
      return [];
    }

    const skills: Skill[] = [];
    const dirs = await fs.promises.readdir(skillsDir);

    for (const dir of dirs) {
      const skill = await this.readSkillFromTier(dir, tier);
      if (skill) {
        skills.push(skill);
      }
    }

    return skills;
  }

  private async detectConflictsBetweenTiers(
    lowerTier: TierState,
    higherTier: TierState
  ): Promise<CrossTierConflict[]> {
    const conflicts: CrossTierConflict[] = [];

    const lowerSkills = await this.listSkillsInTier(lowerTier);
    const higherSkills = await this.listSkillsInTier(higherTier);

    const higherSkillMap = new Map(higherSkills.map(s => [s.id, s]));

    for (const lowerSkill of lowerSkills) {
      // Check for exact ID match
      const higherSkill = higherSkillMap.get(lowerSkill.id);

      if (higherSkill) {
        // Calculate similarity
        const similarity = this.calculateSkillSimilarity(lowerSkill, higherSkill);

        conflicts.push({
          lowerTierSkillId: lowerSkill.id,
          higherTierSkillId: higherSkill.id,
          lowerTier: lowerTier.name,
          higherTier: higherTier.name,
          lowerTierSkill: lowerSkill,
          higherTierSkill: higherSkill,
          similarity,
          suggestion: this.suggestConflictResolution(similarity),
          detectedAt: new Date(),
        });
      }
    }

    return conflicts;
  }

  private calculateSkillSimilarity(skill1: Skill, skill2: Skill): number {
    // Simple similarity based on field comparison
    let matches = 0;
    let total = 0;

    const compareFields: (keyof Skill)[] = [
      'problem',
      'solution',
      'verification',
      'description',
    ];

    for (const field of compareFields) {
      total++;
      if (skill1[field] === skill2[field]) {
        matches++;
      }
    }

    return total > 0 ? matches / total : 0;
  }

  private suggestConflictResolution(
    similarity: number
  ): 'promote' | 'keep-separate' | 'merge' | 'delete-lower' {
    if (similarity >= 0.9) {
      return 'delete-lower'; // Essentially the same skill
    } else if (similarity >= 0.7) {
      return 'merge'; // Similar enough to merge
    } else if (similarity >= 0.5) {
      return 'promote'; // Consider promoting with changes
    }
    return 'keep-separate'; // Different skills
  }

  private parseSkillContent(
    content: string,
    skillId: string,
    scope: SkillScope
  ): Skill {
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

    if (!frontmatterMatch) {
      throw new Error(`Invalid skill file format for ${skillId}`);
    }

    const [, frontmatter, body] = frontmatterMatch;

    // Simple YAML parsing
    const metadata: Record<string, any> = {};
    for (const line of frontmatter.split('\n')) {
      const match = line.match(/^(\w+):\s*(.+)$/);
      if (match) {
        const [, key, value] = match;
        if (value.startsWith('"') && value.endsWith('"')) {
          metadata[key] = value.slice(1, -1);
        } else if (value.startsWith("'") && value.endsWith("'")) {
          metadata[key] = value.slice(1, -1);
        } else {
          metadata[key] = value;
        }
      }
    }

    return {
      id: skillId,
      name: metadata.name || skillId,
      version: metadata.version || '1.0.0',
      description: metadata.description || '',
      problem: this.extractSection(body, 'Problem') || '',
      solution: this.extractSection(body, 'Solution') || '',
      verification: this.extractSection(body, 'Verification') || '',
      triggerConditions: [],
      examples: [],
      notes: this.extractSection(body, 'Notes'),
      author: metadata.author || 'unknown',
      tags: metadata.tags ? metadata.tags.split(',').map((t: string) => t.trim()) : [],
      createdAt: metadata.created ? new Date(metadata.created) : new Date(),
      updatedAt: metadata.updated ? new Date(metadata.updated) : new Date(),
      status: isValidStatus(metadata.status) ? metadata.status : 'active',
      metrics: {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
      namespace: {
        scope,
        owner: metadata.owner || 'unknown',
        team: metadata.team,
        visibility: (metadata.visibility as SkillVisibility) || 'private',
      },
    };
  }

  private extractSection(content: string, heading: string): string | undefined {
    const regex = new RegExp(
      `## ${heading}\\n([\\s\\S]*?)(?=\\n## |$)`,
      'i'
    );
    const match = content.match(regex);
    return match ? match[1].trim() : undefined;
  }

  private buildSkillContent(skill: Skill): string {
    const namespace = skill.namespace || {
      scope: 'personal',
      owner: this.config.agent.id,
      visibility: 'private',
    };

    const frontmatter = [
      '---',
      `name: "${skill.name}"`,
      `version: "${skill.version}"`,
      `status: ${skill.status}`,
      `author: "${skill.author}"`,
      `tags: ${skill.tags.join(', ')}`,
      `created: ${skill.createdAt.toISOString()}`,
      `updated: ${skill.updatedAt.toISOString()}`,
      `scope: ${namespace.scope}`,
      `owner: "${namespace.owner}"`,
      `visibility: ${namespace.visibility}`,
      namespace.team ? `team: "${namespace.team}"` : null,
      '---',
    ].filter(Boolean).join('\n');

    const body = [
      `# ${skill.name}`,
      '',
      skill.description,
      '',
      '## Problem',
      '',
      skill.problem,
      '',
      '## Solution',
      '',
      skill.solution,
      '',
      '## Verification',
      '',
      skill.verification,
    ];

    if (skill.notes) {
      body.push('', '## Notes', '', skill.notes);
    }

    return `${frontmatter}\n\n${body.join('\n')}\n`;
  }
}

/**
 * Create a HierarchicalSyncAdapter instance
 */
export function createHierarchicalSyncAdapter(
  options: HierarchicalSyncAdapterOptions
): HierarchicalSyncAdapter {
  return new HierarchicalSyncAdapter(options);
}

/**
 * Create a default hierarchical config for an agent
 */
export function createDefaultHierarchicalConfig(
  agentId: string,
  options?: {
    teamRepoUrl?: string;
    globalRepoUrl?: string;
    team?: string;
  }
): HierarchicalSyncConfig {
  const tiers: SyncTierConfig[] = [
    {
      name: 'personal',
      scope: 'personal',
      enabled: true,
      localPath: undefined, // Will use default
      skillsPath: 'skills/',
      readOnly: false,
    },
  ];

  if (options?.teamRepoUrl) {
    tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      remote: {
        type: 'git',
        url: options.teamRepoUrl,
        branch: 'main',
        skillsPath: 'skills/',
      },
      readOnly: false,
    });
  }

  if (options?.globalRepoUrl) {
    tiers.push({
      name: 'global',
      scope: 'global',
      enabled: true,
      remote: {
        type: 'git',
        url: options.globalRepoUrl,
        branch: 'main',
        skillsPath: 'skills/',
      },
      readOnly: true, // Global is typically read-only for individual agents
    });
  }

  return {
    agent: {
      id: agentId,
      team: options?.team,
    },
    tiers,
    sync: {
      mode: 'manual',
      pushStrategy: 'immediate',
      pullStrategy: 'auto-merge',
    },
    conflicts: {
      defaultStrategy: 'prefer-newer',
      scopeStrategies: {
        'personal-vs-team': 'higher-scope-wins',
        'personal-vs-global': 'higher-scope-wins',
        'team-vs-global': 'higher-scope-wins',
      },
    },
    defaultScope: 'personal',
    defaultVisibility: 'private',
  };
}
