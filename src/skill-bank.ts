/**
 * SkillBank - Main orchestrator for skill-tree library
 *
 * Provides a unified interface for:
 * - Loading and parsing agent sessions
 * - Extracting skills (manual or automatic)
 * - Storing and retrieving skills
 * - Version management and lineage tracking
 */

import type {
  Skill,
  Trajectory,
  ExtractionResult,
  SkillFilter,
  SkillVersion,
  SkillLineage,
  StorageAdapter,
  SessionAdapter,
  LLMProvider,
  SkillTreeEvent,
  SkillTreeEventHandler,
  ManualExtractionRequest,
} from './types.js';
import { AdapterRegistry, adapterRegistry, claudeCodeAdapter } from './adapters/index.js';
import { ManualExtractor, AutomaticExtractor, type ExtractOptions } from './extraction/index.js';
import { MemoryStorageAdapter, FilesystemStorageAdapter } from './storage/index.js';
import { LineageTracker, type NewVersionOptions, type ForkOptions } from './versioning/index.js';
import {
  SemanticMatcher,
  type MatcherConfig,
  type MatchResult,
  type MatchContext,
  type EmbeddingProvider,
} from './matching/index.js';

/**
 * Configuration for SkillBank
 */
export interface SkillBankConfig {
  /** Storage configuration */
  storage?:
    | { type: 'memory' }
    | { type: 'filesystem'; basePath: string; openSkillsCompatible?: boolean };
  /** LLM provider for automatic extraction */
  llmProvider?: LLMProvider;
  /** Custom session adapters to register */
  adapters?: SessionAdapter[];
  /** Minimum confidence for automatic extraction */
  minExtractionConfidence?: number;
  /** Semantic matching configuration */
  matching?: {
    /** Embedding provider for semantic search */
    embeddingProvider?: EmbeddingProvider;
    /** Minimum similarity threshold (0-1) */
    similarityThreshold?: number;
    /** Auto-index skills on initialize */
    autoIndex?: boolean;
  };
}

/**
 * Main SkillBank class
 */
export class SkillBank {
  private storage: StorageAdapter;
  private adapterRegistry: AdapterRegistry;
  private manualExtractor: ManualExtractor;
  private automaticExtractor: AutomaticExtractor;
  private lineageTracker: LineageTracker;
  private semanticMatcher: SemanticMatcher;
  private eventHandlers: SkillTreeEventHandler[] = [];
  private initialized = false;
  private autoIndexOnInit = false;

  constructor(config: SkillBankConfig = {}) {
    // Initialize storage
    if (config.storage?.type === 'filesystem') {
      this.storage = new FilesystemStorageAdapter({
        basePath: config.storage.basePath,
        openSkillsCompatible: config.storage.openSkillsCompatible ?? true,
      });
    } else {
      this.storage = new MemoryStorageAdapter();
    }

    // Initialize adapter registry with default adapters
    this.adapterRegistry = new AdapterRegistry();
    this.adapterRegistry.register(claudeCodeAdapter);

    // Register custom adapters
    if (config.adapters) {
      for (const adapter of config.adapters) {
        this.adapterRegistry.register(adapter);
      }
    }

    // Initialize extractors
    this.manualExtractor = new ManualExtractor();
    this.automaticExtractor = new AutomaticExtractor({
      llmProvider: config.llmProvider,
      minConfidence: config.minExtractionConfidence,
    });

    // Initialize lineage tracker
    this.lineageTracker = new LineageTracker(this.storage);

    // Initialize semantic matcher
    this.semanticMatcher = new SemanticMatcher({
      embeddingProvider: config.matching?.embeddingProvider,
      similarityThreshold: config.matching?.similarityThreshold,
    });
    this.autoIndexOnInit = config.matching?.autoIndex ?? false;
  }

  /**
   * Initialize the skill bank (required before use)
   */
  async initialize(): Promise<void> {
    await this.storage.initialize();
    this.initialized = true;

    // Auto-index skills for semantic matching if configured
    if (this.autoIndexOnInit) {
      await this.indexSkills();
    }
  }

  /**
   * Ensure initialized before operations
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('SkillBank not initialized. Call initialize() first.');
    }
  }

  // ==========================================================================
  // Session Parsing
  // ==========================================================================

  /**
   * Parse a session from raw content
   */
  async parseSession(content: string | Buffer, adapterName?: string): Promise<Trajectory> {
    let adapter: SessionAdapter | undefined;

    if (adapterName) {
      adapter = this.adapterRegistry.get(adapterName);
      if (!adapter) {
        throw new Error(`Adapter not found: ${adapterName}`);
      }
    } else {
      adapter = this.adapterRegistry.findAdapter(content);
      if (!adapter) {
        throw new Error('No suitable adapter found for this content');
      }
    }

    return adapter.parse(content);
  }

  /**
   * Parse multiple sessions
   */
  async parseSessions(
    input: string,
    adapterName?: string
  ): Promise<Trajectory[]> {
    let adapter: SessionAdapter | undefined;

    if (adapterName) {
      adapter = this.adapterRegistry.get(adapterName);
    } else {
      adapter = this.adapterRegistry.findAdapter(input);
    }

    if (!adapter) {
      throw new Error('No suitable adapter found');
    }

    return adapter.parseMany(input);
  }

  /**
   * Register a custom session adapter
   */
  registerAdapter(adapter: SessionAdapter): void {
    this.adapterRegistry.register(adapter);
  }

  // ==========================================================================
  // Skill Extraction
  // ==========================================================================

  /**
   * Extract a skill manually from a trajectory
   */
  async extractManual(
    trajectory: Trajectory,
    request?: ManualExtractionRequest & ExtractOptions
  ): Promise<ExtractionResult> {
    this.ensureInitialized();

    this.emit({ type: 'extraction:started', sessionId: trajectory.sessionId });

    const results = await this.manualExtractor.extract(trajectory, {
      turnRange: request?.turnRange,
      suggestedName: request?.suggestedName,
      skipValidation: request?.skipValidation,
    });

    const result = results[0];
    if (!result) {
      const failedResult: ExtractionResult = {
        success: false,
        confidence: 0,
        gateResults: [],
        failureReason: 'No extraction result',
        sourceTrajectory: {
          sessionId: trajectory.sessionId,
          turnRange: request?.turnRange || [0, trajectory.turns.length - 1],
        },
      };
      this.emit({ type: 'extraction:failed', error: 'No extraction result' });
      return failedResult;
    }

    if (result.success && result.skill) {
      // Save the extracted skill
      await this.storage.saveSkill(result.skill);
      this.emit({ type: 'skill:created', skill: result.skill });
    }

    this.emit({ type: 'extraction:completed', result });
    return result;
  }

  /**
   * Extract skills automatically from a trajectory
   */
  async extractAutomatic(
    trajectory: Trajectory,
    options?: ExtractOptions
  ): Promise<ExtractionResult[]> {
    this.ensureInitialized();

    this.emit({ type: 'extraction:started', sessionId: trajectory.sessionId });

    const results = await this.automaticExtractor.extract(trajectory, options);

    for (const result of results) {
      if (result.success && result.skill) {
        await this.storage.saveSkill(result.skill);
        this.emit({ type: 'skill:created', skill: result.skill });
      }
      this.emit({ type: 'extraction:completed', result });
    }

    return results;
  }

  /**
   * Extract from raw session content (convenience method)
   */
  async extractFromSession(
    content: string | Buffer,
    options?: {
      mode?: 'manual' | 'automatic';
      adapterName?: string;
    } & ExtractOptions & ManualExtractionRequest
  ): Promise<ExtractionResult[]> {
    const trajectory = await this.parseSession(content, options?.adapterName);

    if (options?.mode === 'automatic') {
      return this.extractAutomatic(trajectory, options);
    } else {
      const result = await this.extractManual(trajectory, options);
      return [result];
    }
  }

  /**
   * Set LLM provider for automatic extraction
   */
  setLLMProvider(provider: LLMProvider): void {
    this.automaticExtractor.setLLMProvider(provider);
  }

  // ==========================================================================
  // Semantic Matching
  // ==========================================================================

  /**
   * Find skills matching a query using semantic similarity
   */
  async findMatchingSkills(
    query: string,
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    this.ensureInitialized();
    const skills = await this.storage.listSkills({ status: ['active'] });
    return this.semanticMatcher.findMatches(query, skills, options);
  }

  /**
   * Find skills matching a context (problem, error, keywords)
   */
  async findSkillsByContext(
    context: MatchContext,
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    this.ensureInitialized();
    const skills = await this.storage.listSkills({ status: ['active'] });
    return this.semanticMatcher.findByContext(context, skills, options);
  }

  /**
   * Find skills similar to a given skill
   */
  async findSimilarSkills(
    skillId: string,
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    this.ensureInitialized();
    const skill = await this.storage.getSkill(skillId);
    if (!skill) {
      throw new Error(`Skill not found: ${skillId}`);
    }
    const allSkills = await this.storage.listSkills({ status: ['active'] });
    return this.semanticMatcher.findSimilar(skill, allSkills, {
      ...options,
      excludeSelf: true,
    });
  }

  /**
   * Find skills that might apply to a trajectory
   */
  async findSkillsForTrajectory(
    trajectory: Trajectory,
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    this.ensureInitialized();
    const skills = await this.storage.listSkills({ status: ['active'] });
    return this.semanticMatcher.findForTrajectory(trajectory, skills, options);
  }

  /**
   * Index all skills for faster semantic matching
   */
  async indexSkills(): Promise<number> {
    this.ensureInitialized();
    return this.semanticMatcher.indexFromStorage(this.storage);
  }

  /**
   * Set embedding provider for semantic matching
   */
  setEmbeddingProvider(provider: EmbeddingProvider): void {
    this.semanticMatcher.setConfig({ embeddingProvider: provider });
  }

  // ==========================================================================
  // Skill CRUD Operations
  // ==========================================================================

  /**
   * Get a skill by ID
   */
  async getSkill(id: string, version?: string): Promise<Skill | null> {
    this.ensureInitialized();
    return this.storage.getSkill(id, version);
  }

  /**
   * List all skills with optional filtering
   */
  async listSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.listSkills(filter);
  }

  /**
   * Search skills by query
   */
  async searchSkills(query: string): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.searchSkills(query);
  }

  /**
   * Save or update a skill
   */
  async saveSkill(skill: Skill): Promise<void> {
    this.ensureInitialized();

    const existing = await this.storage.getSkill(skill.id);
    await this.storage.saveSkill(skill);

    if (existing) {
      this.emit({ type: 'skill:updated', skill, previousVersion: existing.version });
    } else {
      this.emit({ type: 'skill:created', skill });
    }
  }

  /**
   * Delete a skill
   */
  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await this.storage.deleteSkill(id, version);
    if (deleted) {
      this.emit({ type: 'skill:deleted', skillId: id });
    }
    return deleted;
  }

  /**
   * Deprecate a skill
   */
  async deprecateSkill(id: string): Promise<Skill> {
    this.ensureInitialized();

    const skill = await this.storage.getSkill(id);
    if (!skill) {
      throw new Error(`Skill not found: ${id}`);
    }

    const deprecated: Skill = {
      ...skill,
      status: 'deprecated',
      updatedAt: new Date(),
    };

    await this.storage.saveSkill(deprecated);
    this.emit({ type: 'skill:deprecated', skillId: id });

    return deprecated;
  }

  // ==========================================================================
  // Version Management
  // ==========================================================================

  /**
   * Create a new version of a skill
   */
  async createVersion(
    skillId: string,
    updates: Partial<Skill>,
    options?: NewVersionOptions
  ): Promise<Skill> {
    this.ensureInitialized();

    const newSkill = await this.lineageTracker.createVersion(skillId, updates, options);
    this.emit({ type: 'skill:updated', skill: newSkill, previousVersion: newSkill.parentVersion || '' });

    return newSkill;
  }

  /**
   * Fork a skill to create a new variant
   */
  async forkSkill(skillId: string, options: ForkOptions): Promise<Skill> {
    this.ensureInitialized();

    const forked = await this.lineageTracker.forkSkill(skillId, options);
    this.emit({ type: 'skill:created', skill: forked });

    return forked;
  }

  /**
   * Get version history for a skill
   */
  async getVersionHistory(skillId: string): Promise<SkillVersion[]> {
    this.ensureInitialized();
    return this.storage.getVersionHistory(skillId);
  }

  /**
   * Get full lineage for a skill
   */
  async getLineage(skillId: string): Promise<SkillLineage | null> {
    this.ensureInitialized();
    return this.storage.getLineage(skillId);
  }

  /**
   * Rollback a skill to a previous version
   */
  async rollbackSkill(skillId: string, toVersion: string): Promise<Skill> {
    this.ensureInitialized();
    return this.lineageTracker.rollback(skillId, toVersion);
  }

  /**
   * Compare two versions of a skill
   */
  async compareVersions(skillId: string, versionA: string, versionB: string) {
    this.ensureInitialized();
    return this.lineageTracker.compareVersions(skillId, versionA, versionB);
  }

  // ==========================================================================
  // Events
  // ==========================================================================

  /**
   * Subscribe to skill bank events
   */
  on(handler: SkillTreeEventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => {
      const index = this.eventHandlers.indexOf(handler);
      if (index >= 0) {
        this.eventHandlers.splice(index, 1);
      }
    };
  }

  /**
   * Emit an event to all handlers
   */
  private emit(event: SkillTreeEvent): void {
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch (error) {
        console.error('Event handler error:', error);
      }
    }
  }

  // ==========================================================================
  // Utilities
  // ==========================================================================

  /**
   * Get statistics about the skill bank
   */
  async getStats(): Promise<SkillBankStats> {
    this.ensureInitialized();

    const skills = await this.storage.listSkills();

    const stats: SkillBankStats = {
      totalSkills: skills.length,
      byStatus: {
        draft: 0,
        active: 0,
        deprecated: 0,
        experimental: 0,
      },
      byTag: {},
      avgSuccessRate: 0,
      totalUsage: 0,
    };

    let successRateSum = 0;
    let successRateCount = 0;

    for (const skill of skills) {
      // Status counts
      stats.byStatus[skill.status]++;

      // Tag counts
      for (const tag of skill.tags) {
        stats.byTag[tag] = (stats.byTag[tag] || 0) + 1;
      }

      // Metrics
      stats.totalUsage += skill.metrics.usageCount;
      if (skill.metrics.successRate > 0) {
        successRateSum += skill.metrics.successRate;
        successRateCount++;
      }
    }

    stats.avgSuccessRate = successRateCount > 0 ? successRateSum / successRateCount : 0;

    return stats;
  }

  /**
   * Export all skills (for backup or migration)
   */
  async exportAll(): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.listSkills();
  }

  /**
   * Import skills (for restore or migration)
   */
  async importSkills(skills: Skill[]): Promise<{ imported: number; failed: number }> {
    this.ensureInitialized();

    let imported = 0;
    let failed = 0;

    for (const skill of skills) {
      try {
        await this.storage.saveSkill(skill);
        this.emit({ type: 'skill:created', skill });
        imported++;
      } catch {
        failed++;
      }
    }

    return { imported, failed };
  }
}

/**
 * Statistics about the skill bank
 */
export interface SkillBankStats {
  totalSkills: number;
  byStatus: Record<Skill['status'], number>;
  byTag: Record<string, number>;
  avgSuccessRate: number;
  totalUsage: number;
}

/**
 * Create a SkillBank with common defaults
 */
export function createSkillBank(config?: SkillBankConfig): SkillBank {
  return new SkillBank(config);
}
