/**
 * SkillBank - Main orchestrator for skill-tree library
 *
 * Provides a unified interface for:
 * - Loading and parsing agent sessions
 * - Extracting skills (manual or automatic)
 * - Storing and retrieving skills
 * - Version management and lineage tracking
 * - Learning provider integration
 * - Anti-pattern management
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
  SkillScope,
  SkillVisibility,
  SkillNamespace,
  LearningCandidateRecord,
  CandidateFilter,
  AntiPatternRecord,
  SkillValidationSummary,
} from './types.js';
import { hasTaxonomySupport, hasSyncSupport } from './types.js';
import { SkillValidator } from './validation/validator.js';
import type { ValidatorConfig, SkillValidationResult } from './validation/types.js';
import { SkillGraphServer } from './serving/graph-server.js';
import type { GraphServerConfig } from './serving/types.js';
import {
  createStorageView,
  createServingEventBridge,
  type SkillStorageView,
  type ServingEventBridge,
  type SkillBankToServingEvent,
  type ServingToSkillBankEvent,
} from './serving/interfaces.js';
import { SkillComposer, type ComposerConfig, type CompositionSuggestion } from './composer/index.js';
import type { CompositionHookContext } from './hooks/types.js';
import {
  FederationManager,
  type FederatedRemoteConfig,
  type RemoteState,
  type ImportOptions,
  type ImportResult,
  type ShareOptions,
  type ShareResult,
  type UpstreamUpdate,
  type PullUpstreamOptions,
  type PullUpstreamResult,
} from './federation/index.js';
import { AdapterRegistry, adapterRegistry, claudeCodeAdapter } from './adapters/index.js';
import { ManualExtractor, AutomaticExtractor, type ExtractOptions, computeServingMetadata } from './extraction/index.js';
import { MemoryStorageAdapter, FilesystemStorageAdapter } from './storage/index.js';
import { LineageTracker, type NewVersionOptions, type ForkOptions, type RollbackOptions } from './versioning/index.js';
import {
  SemanticMatcher,
  type MatcherConfig,
  type MatchResult,
  type MatchContext,
  type EmbeddingProvider,
} from './matching/index.js';
import type {
  LearningProvider,
  LearningCandidate,
  LearningContent,
  AnalyzeOptions,
  AnalyzeResult,
  OutcomeFeedback,
  CandidateUpdate,
  CandidateDemotion,
  AntiPattern,
} from './learning/types.js';
import { NaiveLearningProvider } from './learning/providers/naive.js';
import { HookRegistry } from './hooks/registry.js';
import { ActivationManager } from './hooks/activation.js';
import type {
  HookEvent,
  HookContext,
  SkillCrudHookContext,
  ExtractionHookContext,
  SessionConfig,
  ActivationConfig,
} from './hooks/types.js';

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
  /** Namespace configuration for multi-tier skill trees */
  namespace?: {
    /** Current agent ID (used as owner for personal skills) */
    agentId: string;
    /** Team the agent belongs to */
    team?: string;
    /** Default scope for new skills */
    defaultScope?: SkillScope;
    /** Default visibility for new skills */
    defaultVisibility?: SkillVisibility;
  };
  /** Hook registry for event-driven extensibility */
  hookRegistry?: HookRegistry;
  /** Activation configuration for auto-extraction triggers */
  activation?: Partial<ActivationConfig>;
  /** Validation configuration */
  validation?: {
    /** Enable validation on skill creation */
    enabled?: boolean;
    /** Validation mode: advisory (default, non-blocking) or blocking (fails extraction if validation fails) */
    mode?: 'advisory' | 'blocking';
    /** Validator configuration */
    config?: ValidatorConfig;
  };
  /** Composition configuration */
  composition?: {
    /** Enable composition suggestions on skill creation */
    enabled?: boolean;
    /** Composer configuration */
    config?: ComposerConfig;
  };
}

/**
 * Result of learning from trajectories
 */
export interface LearnResult {
  /** Number of skills created */
  skillsCreated: number;
  /** Number of skills updated */
  skillsUpdated: number;
  /** Number of skills demoted */
  skillsDemoted: number;
  /** Number of anti-patterns added */
  antiPatternsAdded: number;
  /** Provider state (if accumulating) */
  providerState?: {
    pendingCount: number;
    readyForFlush: boolean;
  };
  /** IDs of created skills */
  createdSkillIds: string[];
  /** IDs of updated skills */
  updatedSkillIds: string[];
}

/**
 * Options for finding skills
 */
export interface FindSkillsOptions {
  /** Current context to check against anti-patterns */
  context?: string;
  /** Exclude skills with matching anti-patterns */
  excludeAntiPatternMatches?: boolean;
  /** Maximum results */
  maxResults?: number;
  /** Minimum similarity threshold */
  minSimilarity?: number;
}

/**
 * Unified query input for findSkills().
 * Accepts either a plain string or a structured MatchContext.
 */
export type SkillQuery = string | MatchContext;

/**
 * Skill match with anti-pattern awareness
 */
export interface SkillMatchWithAntiPatterns extends MatchResult {
  /** Anti-patterns that apply in current context */
  relevantAntiPatterns?: AntiPattern[];
  /** Warnings based on anti-patterns or low confidence */
  warnings?: string[];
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

  /** Learning providers for meta-learning integration */
  private learningProviders: Map<string, LearningProvider> = new Map();

  /** Anti-patterns stored separately as metadata */
  private antiPatterns: Map<string, AntiPattern[]> = new Map();

  /** Namespace configuration for multi-tier skill trees */
  private namespaceConfig?: {
    agentId: string;
    team?: string;
    defaultScope: SkillScope;
    defaultVisibility: SkillVisibility;
  };

  /** Federation manager for remote repository connections */
  private federationManager?: FederationManager;

  /** Base path for filesystem storage (needed for federation) */
  private basePath?: string;

  /** Hook registry for event-driven extensibility */
  private hookRegistry: HookRegistry;

  /** Activation manager for session tracking and auto-extraction */
  private activationManager: ActivationManager;

  /** Skill validator for validation integration */
  private validator?: SkillValidator;

  /** Validation mode: advisory (non-blocking) or blocking */
  private validationMode: 'advisory' | 'blocking' = 'advisory';

  /** Whether validation is enabled */
  private validationEnabled = false;

  /** Skill composer for composition suggestions */
  private composer?: SkillComposer;

  /** Whether composition suggestions are enabled */
  private compositionEnabled = false;

  /** Pending composition suggestions */
  private compositionSuggestions = new Map<string, CompositionSuggestion[]>();

  constructor(config: SkillBankConfig = {}) {
    // Initialize hook registry (use provided or create new)
    this.hookRegistry = config.hookRegistry ?? new HookRegistry();

    // Initialize activation manager with shared hook registry
    this.activationManager = new ActivationManager(config.activation, this.hookRegistry);
    // Initialize storage
    if (config.storage?.type === 'filesystem') {
      this.basePath = config.storage.basePath;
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

    // Initialize default learning provider
    const naiveProvider = new NaiveLearningProvider({
      llmProvider: config.llmProvider,
      minConfidence: config.minExtractionConfidence,
    });
    this.learningProviders.set(naiveProvider.name, naiveProvider);

    // Initialize namespace configuration
    if (config.namespace) {
      this.namespaceConfig = {
        agentId: config.namespace.agentId,
        team: config.namespace.team,
        defaultScope: config.namespace.defaultScope || 'personal',
        defaultVisibility: config.namespace.defaultVisibility || 'private',
      };
    }

    // Initialize validation if enabled
    if (config.validation?.enabled) {
      this.validationEnabled = true;
      this.validationMode = config.validation.mode ?? 'advisory';
      this.validator = new SkillValidator(config.validation.config);
    }

    // Initialize composition if enabled
    if (config.composition?.enabled) {
      this.compositionEnabled = true;
      this.composer = new SkillComposer({
        ...config.composition.config,
        storage: undefined, // Will be set after storage is initialized
      });
    }
  }

  /**
   * Initialize the skill bank (required before use)
   */
  async initialize(): Promise<void> {
    await this.storage.initialize();

    // Initialize all learning providers
    for (const provider of this.learningProviders.values()) {
      if (provider.initialize) {
        await provider.initialize();
      }
    }

    // Set storage on validator if enabled
    if (this.validator) {
      this.validator.setStorage(this.storage);
    }

    this.initialized = true;

    // Auto-index skills for semantic matching if configured
    if (this.autoIndexOnInit) {
      await this.indexSkills();
    }
  }

  /**
   * Shutdown the skill bank cleanly
   */
  async shutdown(): Promise<void> {
    // Shutdown all learning providers
    for (const provider of this.learningProviders.values()) {
      if (provider.shutdown) {
        await provider.shutdown();
      }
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
      // Check for semantic duplicates before saving
      const duplicate = await this.findSemanticDuplicate(result.skill);
      if (duplicate) {
        result.success = false;
        result.failureReason = `Duplicate of existing skill: ${duplicate.skill.id} (similarity: ${duplicate.similarity.toFixed(2)})`;
      } else {
        // Save the extracted skill
        await this.storage.saveSkill(result.skill);
        this.emit({ type: 'skill:created', skill: result.skill });
      }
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
        // Check for semantic duplicates before saving
        const duplicate = await this.findSemanticDuplicate(result.skill);
        if (duplicate) {
          result.success = false;
          result.failureReason = `Duplicate of existing skill: ${duplicate.skill.id} (similarity: ${duplicate.similarity.toFixed(2)})`;
        } else {
          await this.storage.saveSkill(result.skill);
          this.emit({ type: 'skill:created', skill: result.skill });
        }
      }
      this.emit({ type: 'extraction:completed', result });
    }

    return results;
  }

  /**
   * Unified extraction entry point.
   *
   * Supports both manual (targeted) and automatic (LLM-driven) extraction
   * from a Trajectory. Use this instead of calling extractManual/extractAutomatic
   * directly.
   *
   * @example
   * ```typescript
   * // Manual extraction with defaults
   * const results = await bank.extract(trajectory);
   *
   * // Automatic extraction
   * const results = await bank.extract(trajectory, { mode: 'automatic' });
   *
   * // Manual with specific turn range
   * const results = await bank.extract(trajectory, {
   *   mode: 'manual',
   *   turnRange: [0, 5],
   *   suggestedName: 'fix-auth-error',
   * });
   * ```
   */
  async extract(
    trajectory: Trajectory,
    options?: {
      mode?: 'manual' | 'automatic';
    } & ExtractOptions & ManualExtractionRequest
  ): Promise<ExtractionResult[]> {
    if (options?.mode === 'automatic') {
      return this.extractAutomatic(trajectory, options);
    }
    const result = await this.extractManual(trajectory, options);
    return [result];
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
    return this.extract(trajectory, options);
  }

  /**
   * Set LLM provider for automatic extraction
   */
  setLLMProvider(provider: LLMProvider): void {
    this.automaticExtractor.setLLMProvider(provider);
    // Also update the naive learning provider
    const naiveProvider = this.learningProviders.get('naive');
    if (naiveProvider && 'setLLMProvider' in naiveProvider) {
      (naiveProvider as NaiveLearningProvider).setLLMProvider(provider);
    }
  }

  // ==========================================================================
  // Learning Providers (Meta-learning Integration)
  // ==========================================================================

  /**
   * Register a learning provider.
   * Learning providers analyze trajectories and produce learning candidates.
   * Use this to integrate external learning engines like cognitive-core.
   */
  async registerLearningProvider(provider: LearningProvider): Promise<void> {
    if (provider.initialize) {
      await provider.initialize();
    }
    this.learningProviders.set(provider.name, provider);
  }

  /**
   * Get a registered learning provider by name
   */
  getLearningProvider(name: string): LearningProvider | undefined {
    return this.learningProviders.get(name);
  }

  /**
   * List all registered learning providers
   */
  listLearningProviders(): LearningProvider[] {
    return Array.from(this.learningProviders.values());
  }

  /**
   * Learn from a trajectory using a learning provider.
   * This is the primary integration point for meta-learning engines.
   *
   * For accumulating providers, this may not return immediate results.
   * Use flushProviders() to force extraction from accumulated trajectories.
   */
  async learnFrom(
    trajectory: Trajectory,
    options?: AnalyzeOptions & { provider?: string }
  ): Promise<LearnResult> {
    this.ensureInitialized();

    const providerName = options?.provider ?? 'naive';
    const provider = this.learningProviders.get(providerName);

    if (!provider) {
      throw new Error(
        `Learning provider not found: ${providerName}. Available: ${Array.from(this.learningProviders.keys()).join(', ')}`
      );
    }

    const result = await provider.analyze(trajectory, options);
    return this.processAnalyzeResult(result);
  }

  /**
   * Learn from multiple trajectories.
   * Providers that support batch analysis can find cross-trajectory patterns.
   */
  async learnFromBatch(
    trajectories: Trajectory[],
    options?: AnalyzeOptions & { provider?: string }
  ): Promise<LearnResult> {
    this.ensureInitialized();

    const providerName = options?.provider ?? 'naive';
    const provider = this.learningProviders.get(providerName);

    if (!provider) {
      throw new Error(`Learning provider not found: ${providerName}`);
    }

    let result: AnalyzeResult;

    if (provider.analyzeBatch) {
      result = await provider.analyzeBatch(trajectories, options);
    } else {
      // Fallback: analyze each trajectory individually and merge results
      const candidates: LearningCandidate[] = [];
      const updates: CandidateUpdate[] = [];
      const demotions: CandidateDemotion[] = [];
      const antiPatterns: AntiPattern[] = [];
      let totalDuration = 0;

      for (const trajectory of trajectories) {
        const r = await provider.analyze(trajectory, options);
        candidates.push(...r.candidates);
        if (r.updates) updates.push(...r.updates);
        if (r.demotions) demotions.push(...r.demotions);
        if (r.antiPatterns) antiPatterns.push(...r.antiPatterns);
        totalDuration += r.metadata.durationMs;
      }

      result = {
        candidates,
        updates: updates.length > 0 ? updates : undefined,
        demotions: demotions.length > 0 ? demotions : undefined,
        antiPatterns: antiPatterns.length > 0 ? antiPatterns : undefined,
        metadata: {
          trajectoriesAnalyzed: trajectories.length,
          durationMs: totalDuration,
        },
      };
    }

    return this.processAnalyzeResult(result);
  }

  /**
   * Force extraction from all accumulating providers.
   */
  async flushProviders(): Promise<LearnResult> {
    this.ensureInitialized();

    const mergedResult: LearnResult = {
      skillsCreated: 0,
      skillsUpdated: 0,
      skillsDemoted: 0,
      antiPatternsAdded: 0,
      createdSkillIds: [],
      updatedSkillIds: [],
    };

    for (const provider of this.learningProviders.values()) {
      if (provider.capabilities.accumulating && provider.flush) {
        const result = await provider.flush();
        const processed = await this.processAnalyzeResult(result);

        mergedResult.skillsCreated += processed.skillsCreated;
        mergedResult.skillsUpdated += processed.skillsUpdated;
        mergedResult.skillsDemoted += processed.skillsDemoted;
        mergedResult.antiPatternsAdded += processed.antiPatternsAdded;
        mergedResult.createdSkillIds.push(...processed.createdSkillIds);
        mergedResult.updatedSkillIds.push(...processed.updatedSkillIds);
      }
    }

    return mergedResult;
  }

  /**
   * Record outcome when a skill is applied.
   * Provider updates internal state and returns updates for SkillBank.
   */
  async recordOutcome(
    feedback: OutcomeFeedback,
    providerName?: string
  ): Promise<void> {
    this.ensureInitialized();

    // Update local skill metrics
    const skill = await this.storage.getSkill(feedback.candidateId);
    if (skill) {
      skill.metrics.usageCount++;
      if (feedback.success) {
        // Adjust success rate
        const totalUses = skill.metrics.usageCount;
        const currentSuccesses = skill.metrics.successRate * (totalUses - 1);
        skill.metrics.successRate = (currentSuccesses + 1) / totalUses;
      } else {
        const totalUses = skill.metrics.usageCount;
        const currentSuccesses = skill.metrics.successRate * (totalUses - 1);
        skill.metrics.successRate = currentSuccesses / totalUses;
      }
      skill.metrics.lastUsed = new Date();
      await this.storage.saveSkill(skill);
    }

    // Broadcast to all feedback-enabled providers (or just the specified one)
    const providersToNotify = providerName
      ? [this.learningProviders.get(providerName)].filter(Boolean) as LearningProvider[]
      : Array.from(this.learningProviders.values());

    for (const provider of providersToNotify) {
      if (provider.capabilities.feedbackEnabled && provider.recordOutcome) {
        const result = await provider.recordOutcome(feedback);

        // Apply updates from provider
        if (result.updates) {
          for (const update of result.updates) {
            await this.applyUpdate(update);
          }
        }

        // Store new anti-patterns
        if (result.antiPatterns) {
          for (const ap of result.antiPatterns) {
            await this.addAntiPattern(ap);
          }
        }
      }
    }
  }

  /**
   * Process an AnalyzeResult: store candidates, apply updates, etc.
   */
  private async processAnalyzeResult(result: AnalyzeResult): Promise<LearnResult> {
    const learnResult: LearnResult = {
      skillsCreated: 0,
      skillsUpdated: 0,
      skillsDemoted: 0,
      antiPatternsAdded: 0,
      providerState: result.providerState,
      createdSkillIds: [],
      updatedSkillIds: [],
    };

    // Process all candidates
    for (const candidate of result.candidates) {
      if (candidate.content.kind === 'skill') {
        // Skills are promoted immediately
        const skill = await this.promoteToSkill(candidate);
        learnResult.skillsCreated++;
        learnResult.createdSkillIds.push(skill.id);
      } else {
        // Other kinds (strategy, pattern, error-fix) are stored as candidates
        await this.storeCandidateForReview(candidate);
      }
    }

    // Apply updates
    if (result.updates) {
      for (const update of result.updates) {
        const updated = await this.applyUpdate(update);
        if (updated) {
          learnResult.skillsUpdated++;
          learnResult.updatedSkillIds.push(update.candidateId);
        }
      }
    }

    // Apply demotions
    if (result.demotions) {
      for (const demotion of result.demotions) {
        await this.applyDemotion(demotion);
        learnResult.skillsDemoted++;
      }
    }

    // Store anti-patterns (now with persistence)
    if (result.antiPatterns) {
      for (const ap of result.antiPatterns) {
        await this.addAntiPattern(ap);
        learnResult.antiPatternsAdded++;
      }
    }

    return learnResult;
  }

  /**
   * Store a non-skill candidate for later review
   */
  private async storeCandidateForReview(candidate: LearningCandidate): Promise<void> {
    if (!this.storage.saveCandidate) {
      // Storage doesn't support candidates, store in memory
      return;
    }

    const record: LearningCandidateRecord = {
      id: candidate.id,
      kind: candidate.kind,
      name: candidate.name,
      content: candidate.content,
      confidence: candidate.confidence,
      source: {
        trajectoryId: candidate.source.trajectoryId,
        provider: candidate.source.provider,
        extractedAt: candidate.source.extractedAt,
        turnRange: candidate.source.turnRange,
      },
      tags: candidate.tags,
      reasoning: candidate.reasoning,
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'pending',
    };

    await this.storage.saveCandidate(record);
  }

  /**
   * Apply an update to an existing skill
   */
  private async applyUpdate(update: CandidateUpdate): Promise<boolean> {
    const skill = await this.storage.getSkill(update.candidateId);
    if (!skill) return false;

    let modified = false;

    // Add new trigger
    if (update.addTrigger) {
      const exists = skill.triggerConditions.some(
        (t) => t.type === update.addTrigger!.type && t.value === update.addTrigger!.value
      );
      if (!exists) {
        skill.triggerConditions.push({
          type: update.addTrigger.type,
          value: update.addTrigger.value,
          description: update.addTrigger.description,
        });
        modified = true;
      }
    }

    // Add refinement to notes
    if (update.refinement) {
      const refinementNote = `[${update.refinement.source}] ${update.refinement.context}: ${update.refinement.addition}`;
      skill.notes = skill.notes ? `${skill.notes}\n${refinementNote}` : refinementNote;
      modified = true;
    }

    // Adjust confidence via success rate
    if (update.confidenceAdjustment) {
      skill.metrics.successRate = Math.max(
        0,
        Math.min(1, skill.metrics.successRate + update.confidenceAdjustment)
      );
      modified = true;
    }

    // Increment counters
    if (update.incrementSuccess || update.incrementFailure) {
      skill.metrics.usageCount++;
      if (update.incrementSuccess) {
        const total = skill.metrics.usageCount;
        const currentSuccesses = skill.metrics.successRate * (total - 1);
        skill.metrics.successRate = (currentSuccesses + 1) / total;
      }
      modified = true;
    }

    if (modified) {
      skill.updatedAt = new Date();
      await this.storage.saveSkill(skill);
      this.emit({ type: 'skill:updated', skill, previousVersion: skill.version });
    }

    return modified;
  }

  /**
   * Apply a demotion to an existing skill
   */
  private async applyDemotion(demotion: CandidateDemotion): Promise<void> {
    const skill = await this.storage.getSkill(demotion.candidateId);
    if (!skill) return;

    skill.metrics.successRate = demotion.newConfidence;

    if (demotion.deprecate) {
      skill.status = 'deprecated';
      this.emit({ type: 'skill:deprecated', skillId: skill.id });
    }

    skill.notes = skill.notes
      ? `${skill.notes}\n[demotion] ${demotion.reason}`
      : `[demotion] ${demotion.reason}`;

    skill.updatedAt = new Date();
    await this.storage.saveSkill(skill);
  }

  // ==========================================================================
  // Anti-Pattern Management
  // ==========================================================================

  /**
   * Get anti-patterns for a skill
   */
  async getAntiPatterns(skillId: string): Promise<AntiPattern[]> {
    return this.antiPatterns.get(skillId) ?? [];
  }

  /**
   * Add an anti-pattern
   */
  async addAntiPattern(antiPattern: AntiPattern): Promise<void> {
    const existing = this.antiPatterns.get(antiPattern.candidateId) ?? [];
    existing.push(antiPattern);
    this.antiPatterns.set(antiPattern.candidateId, existing);

    // Persist to storage if supported
    if (this.storage.saveAntiPatterns) {
      const records: AntiPatternRecord[] = existing.map((ap) => ({
        id: ap.id,
        pattern: ap.pattern,
        description: ap.reason,
        context: ap.discoveredFrom,
        severity: 'warning' as const,
        learnedAt: ap.createdAt,
        occurrences: 1,
      }));
      await this.storage.saveAntiPatterns(antiPattern.candidateId, records);
    }
  }

  /**
   * Remove an anti-pattern by ID
   */
  async removeAntiPattern(antiPatternId: string): Promise<boolean> {
    for (const [skillId, patterns] of this.antiPatterns.entries()) {
      const index = patterns.findIndex((p) => p.id === antiPatternId);
      if (index >= 0) {
        patterns.splice(index, 1);
        if (patterns.length === 0) {
          this.antiPatterns.delete(skillId);
        }
        return true;
      }
    }
    return false;
  }

  // ==========================================================================
  // Candidate Lifecycle Management
  // ==========================================================================

  /**
   * List pending learning candidates for review
   */
  async listCandidates(filter?: CandidateFilter): Promise<LearningCandidateRecord[]> {
    this.ensureInitialized();

    if (!this.storage.listCandidates) {
      return [];
    }

    return this.storage.listCandidates(filter);
  }

  /**
   * Get a specific candidate by ID
   */
  async getCandidate(id: string): Promise<LearningCandidateRecord | null> {
    this.ensureInitialized();

    if (!this.storage.getCandidate) {
      return null;
    }

    return this.storage.getCandidate(id);
  }

  /**
   * Promote a candidate to a skill
   * Works for strategy, pattern, and error-fix candidates that were stored for review
   */
  async promoteCandidate(candidateId: string): Promise<Skill | null> {
    this.ensureInitialized();

    if (!this.storage.getCandidate || !this.storage.updateCandidateStatus) {
      throw new Error('Storage does not support candidate operations');
    }

    const record = await this.storage.getCandidate(candidateId);
    if (!record) return null;

    if (record.status !== 'pending') {
      throw new Error(`Cannot promote candidate with status: ${record.status}`);
    }

    // Convert to LearningCandidate format for promoteToSkill
    const candidate: LearningCandidate = {
      id: record.id,
      kind: record.kind,
      name: record.name,
      content: record.content as LearningContent,
      confidence: record.confidence,
      source: {
        provider: record.source.provider,
        trajectoryId: record.source.trajectoryId,
        extractedAt: record.source.extractedAt,
        turnRange: record.source.turnRange ?? [0, 0],
      },
      tags: record.tags,
      reasoning: record.reasoning,
    };

    // Promote to skill
    const skill = await this.promoteToSkill(candidate);

    // Update candidate status
    await this.storage.updateCandidateStatus(candidateId, 'promoted', {
      promotedToSkillId: skill.id,
    });

    return skill;
  }

  /**
   * Reject a candidate with a reason
   */
  async rejectCandidate(candidateId: string, reason: string): Promise<boolean> {
    this.ensureInitialized();

    if (!this.storage.updateCandidateStatus) {
      throw new Error('Storage does not support candidate operations');
    }

    return this.storage.updateCandidateStatus(candidateId, 'rejected', {
      rejectionReason: reason,
    });
  }

  /**
   * Delete a candidate
   */
  async deleteCandidate(candidateId: string): Promise<boolean> {
    this.ensureInitialized();

    if (!this.storage.deleteCandidate) {
      return false;
    }

    return this.storage.deleteCandidate(candidateId);
  }

  /**
   * Find skills with anti-pattern awareness
   */
  async findSkillsWithAntiPatterns(
    query: string,
    options?: FindSkillsOptions
  ): Promise<SkillMatchWithAntiPatterns[]> {
    this.ensureInitialized();

    const skills = await this.storage.listSkills({ status: ['active'] });
    const matches = await this.semanticMatcher.findMatches(query, skills, {
      threshold: options?.minSimilarity,
      maxResults: options?.maxResults,
    });

    const results: SkillMatchWithAntiPatterns[] = [];

    for (const match of matches) {
      const skillAntiPatterns = await this.getAntiPatterns(match.skill.id);
      const warnings: string[] = [];

      // Check for relevant anti-patterns
      let relevantAntiPatterns: AntiPattern[] | undefined;
      if (options?.context && skillAntiPatterns.length > 0) {
        relevantAntiPatterns = skillAntiPatterns.filter((ap) =>
          options.context!.toLowerCase().includes(ap.pattern.toLowerCase())
        );

        if (relevantAntiPatterns.length > 0) {
          warnings.push(
            `This skill has failed in similar contexts: ${relevantAntiPatterns.map((ap) => ap.reason).join('; ')}`
          );
        }
      }

      // Skip if excluding anti-pattern matches
      if (
        options?.excludeAntiPatternMatches &&
        relevantAntiPatterns &&
        relevantAntiPatterns.length > 0
      ) {
        continue;
      }

      // Add low confidence warning
      if (match.skill.metrics.successRate < 0.5 && match.skill.metrics.usageCount > 2) {
        warnings.push(`Low success rate: ${Math.round(match.skill.metrics.successRate * 100)}%`);
      }

      results.push({
        ...match,
        relevantAntiPatterns:
          relevantAntiPatterns && relevantAntiPatterns.length > 0
            ? relevantAntiPatterns
            : undefined,
        warnings: warnings.length > 0 ? warnings : undefined,
      });
    }

    return results;
  }

  // ==========================================================================
  // Legacy Learning Methods (backwards compatibility)
  // ==========================================================================

  /**
   * Extract learning candidates from a trajectory using a learning provider.
   * @deprecated Use learnFrom() instead
   */
  async extractLearnings(
    trajectory: Trajectory,
    options?: AnalyzeOptions & { provider?: string }
  ): Promise<LearningCandidate[]> {
    this.ensureInitialized();

    const providerName = options?.provider ?? 'naive';
    const provider = this.learningProviders.get(providerName);

    if (!provider) {
      throw new Error(
        `Learning provider not found: ${providerName}. Available: ${Array.from(this.learningProviders.keys()).join(', ')}`
      );
    }

    const result = await provider.analyze(trajectory, options);
    return result.candidates;
  }

  /**
   * Extract learning candidates from multiple trajectories.
   * @deprecated Use learnFromBatch() instead
   */
  async extractLearningsBatch(
    trajectories: Trajectory[],
    options?: AnalyzeOptions & { provider?: string }
  ): Promise<LearningCandidate[]> {
    this.ensureInitialized();

    const providerName = options?.provider ?? 'naive';
    const provider = this.learningProviders.get(providerName);

    if (!provider) {
      throw new Error(`Learning provider not found: ${providerName}`);
    }

    if (provider.analyzeBatch) {
      const result = await provider.analyzeBatch(trajectories, options);
      return result.candidates;
    }

    // Fallback: analyze each trajectory individually
    const allCandidates: LearningCandidate[] = [];
    for (const trajectory of trajectories) {
      const result = await provider.analyze(trajectory, options);
      allCandidates.push(...result.candidates);
    }
    return allCandidates;
  }

  /**
   * Promote a learning candidate to a versioned skill.
   * This converts the raw learning into a curated, versioned skill.
   */
  async promoteToSkill(
    candidate: LearningCandidate,
    options?: {
      author?: string;
      tags?: string[];
      status?: Skill['status'];
    }
  ): Promise<Skill> {
    this.ensureInitialized();

    if (candidate.content.kind !== 'skill') {
      throw new Error(
        `Cannot promote ${candidate.content.kind} to skill directly. Only 'skill' kind is supported.`
      );
    }

    // Get agent context from activation manager (if available)
    const agentId = this.activationManager.getCurrentAgentId();
    const agentMetadata = this.activationManager.getAgentMetadata();
    const agentName = agentMetadata?.agentName as string | undefined;

    const content = candidate.content;
    const skill: Skill = {
      id: candidate.id,
      name: candidate.name,
      version: '1.0.0',
      description: content.problem.substring(0, 150),
      problem: content.problem,
      triggerConditions: (content.triggers ?? []).map((t) => ({
        type: t.type,
        value: t.value,
        description: t.description,
      })),
      solution: content.solution,
      verification: content.verification,
      examples: (content.examples ?? []).map((e) => ({
        scenario: e.scenario,
        before: e.before,
        after: e.after,
      })),
      author: options?.author ?? agentName ?? candidate.source.provider,
      tags: options?.tags ?? candidate.tags ?? [],
      createdAt: new Date(),
      updatedAt: new Date(),
      status: options?.status ?? 'draft',
      metrics: {
        usageCount: 0,
        successRate: candidate.confidence,
        feedbackScores: [],
      },
      source: {
        type: 'extracted',
        sessionId: candidate.source.trajectoryId,
        importedAt: candidate.source.extractedAt,
        agentId,
        agentName,
      },
    };

    // Populate serving metadata for context budgeting and auto-expansion
    skill.serving = computeServingMetadata(skill);

    await this.storage.saveSkill(skill);
    this.emit({ type: 'skill:created', skill });

    // Run validation if enabled (advisory mode - non-blocking)
    if (this.validationEnabled && this.validator) {
      this.runValidationAsync(skill).catch((err) => {
        console.error('Validation error:', err);
      });
    }

    // Run composition suggestions if enabled (non-blocking)
    if (this.compositionEnabled && this.composer) {
      this.runCompositionSuggestionsAsync(skill).catch((err) => {
        console.error('Composition suggestion error:', err);
      });
    }

    return skill;
  }

  /**
   * Validate a skill and store the result
   * Returns the validation result, or null if validation is not enabled
   */
  async validateSkill(skillId: string): Promise<SkillValidationResult | null> {
    if (!this.validator) {
      return null;
    }

    const skill = await this.storage.getSkill(skillId);
    if (!skill) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    const result = await this.validator.validateSkill(skill);

    // Store validation summary in skill
    await this.storeValidationResult(skill, result);

    // Emit validation event
    this.emitValidationEvent(skill, result);

    return result;
  }

  /**
   * Run validation asynchronously and store result
   * Used for advisory mode validation after skill creation
   */
  private async runValidationAsync(skill: Skill): Promise<void> {
    if (!this.validator) return;

    try {
      // Emit validation:before hook
      await this.hookRegistry.execute('validation:before', {
        event: 'validation:before',
        skill,
      } as Omit<HookContext, 'invocationId' | 'timestamp'>);

      const result = await this.validator.validateSkill(skill);

      // Store validation summary in skill
      await this.storeValidationResult(skill, result);

      // Emit appropriate validation event
      this.emitValidationEvent(skill, result);
    } catch (error) {
      console.error('Async validation error:', error);
    }
  }

  /**
   * Store validation result in skill metadata
   */
  private async storeValidationResult(skill: Skill, result: SkillValidationResult): Promise<void> {
    const summary: SkillValidationSummary = {
      status: result.status,
      passRate: result.passRate,
      passedCount: result.passedCount,
      failedCount: result.failedCount,
      validatedAt: result.validatedAt,
      recommendedAction: result.recommendation?.action,
    };

    skill.lastValidation = summary;
    skill.updatedAt = new Date();
    await this.storage.saveSkill(skill);
  }

  /**
   * Emit validation hook event
   */
  private emitValidationEvent(skill: Skill, result: SkillValidationResult): void {
    const event = result.status === 'failed' ? 'validation:failed' : 'validation:after';

    this.hookRegistry.execute(event, {
      event,
      skill,
      result: {
        passed: result.status === 'passed',
        testsPassed: result.passedCount,
        testsFailed: result.failedCount,
        errors: result.testResults.filter((t) => !t.passed).map((t) => t.error || 'Test failed'),
      },
    } as Omit<HookContext, 'invocationId' | 'timestamp'>).catch((err) => {
      console.error('Validation hook error:', err);
    });
  }

  /**
   * Get the validator instance (for advanced usage)
   */
  getValidator(): SkillValidator | undefined {
    return this.validator;
  }

  // ==========================================================================
  // Composition Integration
  // ==========================================================================

  /**
   * Get composition suggestions for a skill
   * Suggestions are generated when skills are created (if composition is enabled)
   */
  getCompositionSuggestions(skillId: string): CompositionSuggestion[] {
    return this.compositionSuggestions.get(skillId) || [];
  }

  /**
   * Get all pending composition suggestions
   */
  getAllCompositionSuggestions(): Map<string, CompositionSuggestion[]> {
    return new Map(this.compositionSuggestions);
  }

  /**
   * Clear composition suggestions for a skill
   */
  clearCompositionSuggestions(skillId: string): void {
    this.compositionSuggestions.delete(skillId);
  }

  /**
   * Approve a composition suggestion and create the compound skill
   */
  async approveComposition(
    suggestion: CompositionSuggestion,
    options: {
      name: string;
      description?: string;
    }
  ): Promise<Skill | null> {
    if (!this.composer) {
      throw new Error('Composition is not enabled. Set composition.enabled: true in config.');
    }

    // Compose the skills
    const result = await this.composer.compose(suggestion.skillIds, {
      name: options.name,
      description: options.description,
      mode: suggestion.mode,
    });

    if (!result.success || !result.skill) {
      console.error('Composition failed:', result.conflicts, result.warnings);
      return null;
    }

    // Save the compound skill
    await this.storage.saveSkill(result.skill);
    this.emit({ type: 'skill:created', skill: result.skill });

    // Emit composition:created event
    this.hookRegistry.execute('composition:created', {
      event: 'composition:created',
      compoundSkill: result.skill,
      approvedSuggestion: suggestion,
    } as Omit<CompositionHookContext, 'invocationId' | 'timestamp'>).catch((err) => {
      console.error('Composition hook error:', err);
    });

    return result.skill;
  }

  /**
   * Manually trigger composition suggestions for existing skills
   */
  async suggestCompositions(skillIds?: string[]): Promise<Map<string, CompositionSuggestion[]>> {
    if (!this.composer) {
      throw new Error('Composition is not enabled. Set composition.enabled: true in config.');
    }

    // Get skills
    let skills: Skill[];
    if (skillIds) {
      const skillPromises = skillIds.map((id) => this.storage.getSkill(id));
      const results = await Promise.all(skillPromises);
      skills = results.filter((s): s is Skill => s !== null);
    } else {
      skills = await this.storage.listSkills({ status: ['active'] });
    }

    if (skills.length < 2) {
      return new Map();
    }

    // Generate suggestions
    const suggestions = await this.composer.suggestCompositions(skills);

    // Group by first skill ID
    const grouped = new Map<string, CompositionSuggestion[]>();
    for (const suggestion of suggestions) {
      const key = suggestion.skillIds[0];
      const existing = grouped.get(key) || [];
      existing.push(suggestion);
      grouped.set(key, existing);
    }

    // Store and emit events
    for (const [skillId, skillSuggestions] of grouped) {
      this.compositionSuggestions.set(skillId, skillSuggestions);

      // Emit composition:suggested event
      const skill = skills.find((s) => s.id === skillId);
      if (skill && skillSuggestions.length > 0) {
        this.hookRegistry.execute('composition:suggested', {
          event: 'composition:suggested',
          triggerSkill: skill,
          suggestions: skillSuggestions.map((s) => ({
            skillIds: s.skillIds,
            mode: s.mode,
            reason: s.reason,
            confidence: s.confidence,
          })),
        } as Omit<CompositionHookContext, 'invocationId' | 'timestamp'>).catch((err) => {
          console.error('Composition hook error:', err);
        });
      }
    }

    return grouped;
  }

  /**
   * Get the composer instance (for advanced usage)
   */
  getComposer(): SkillComposer | undefined {
    return this.composer;
  }

  /**
   * Run composition suggestions asynchronously after skill creation
   */
  private async runCompositionSuggestionsAsync(skill: Skill): Promise<void> {
    if (!this.composer) return;

    try {
      // Get other active skills
      const allSkills = await this.storage.listSkills({ status: ['active'] });

      // Only suggest if we have multiple skills
      if (allSkills.length < 2) return;

      // Generate suggestions including the new skill
      const suggestions = await this.composer.suggestCompositions(allSkills, {
        maxSuggestions: 3,
        minConfidence: 0.6,
      });

      // Filter to suggestions involving the new skill
      const relevantSuggestions = suggestions.filter((s) =>
        s.skillIds.includes(skill.id)
      );

      if (relevantSuggestions.length > 0) {
        this.compositionSuggestions.set(skill.id, relevantSuggestions);

        // Emit composition:suggested event
        this.hookRegistry.execute('composition:suggested', {
          event: 'composition:suggested',
          triggerSkill: skill,
          suggestions: relevantSuggestions.map((s) => ({
            skillIds: s.skillIds,
            mode: s.mode,
            reason: s.reason,
            confidence: s.confidence,
          })),
        } as Omit<CompositionHookContext, 'invocationId' | 'timestamp'>).catch((err) => {
          console.error('Composition hook error:', err);
        });
      }
    } catch (error) {
      console.error('Async composition suggestion error:', error);
    }
  }

  // ==========================================================================
  // Semantic Matching
  // ==========================================================================

  /**
   * Unified skill search: accepts a plain string or a structured MatchContext.
   *
   * This is the recommended entry point for skill matching. It dispatches to
   * embedding-based search (SemanticMatcher) when available, falling back to
   * keyword search (StorageAdapter.searchSkills) when the query is a plain string.
   *
   * @example
   * ```typescript
   * // String query
   * const results = await bank.findSkills('fix typescript compilation error');
   *
   * // Structured context
   * const results = await bank.findSkills({
   *   errorMessage: 'TS2322: Type string is not assignable',
   *   technologies: ['typescript'],
   * });
   * ```
   */
  async findSkills(
    query: SkillQuery,
    options?: {
      threshold?: number;
      maxResults?: number;
    }
  ): Promise<MatchResult[]> {
    this.ensureInitialized();
    const skills = await this.storage.listSkills({ status: ['active'] });

    if (typeof query === 'string') {
      return this.semanticMatcher.findMatches(query, skills, options);
    }

    // Structured MatchContext
    return this.semanticMatcher.findByContext(query, skills, options);
  }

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
   * List skills accessible to the current agent
   * Only returns skills the agent can see based on namespace visibility rules
   */
  async listAccessibleSkills(filter?: Omit<SkillFilter, 'accessibleBy'>): Promise<Skill[]> {
    this.ensureInitialized();

    if (!this.namespaceConfig) {
      // No namespace config, return all skills
      return this.storage.listSkills(filter);
    }

    return this.storage.listSkills({
      ...filter,
      accessibleBy: this.namespaceConfig.agentId,
      accessibleByTeam: this.namespaceConfig.team,
    });
  }

  /**
   * List skills by scope
   */
  async listSkillsByScope(scope: SkillScope, filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();
    return this.storage.listSkills({
      ...filter,
      scope,
    });
  }

  /**
   * List personal skills for the current agent
   */
  async listPersonalSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    if (!this.namespaceConfig) {
      throw new Error('Namespace configuration required for personal skills');
    }

    return this.storage.listSkills({
      ...filter,
      scope: 'personal',
      owner: this.namespaceConfig.agentId,
    });
  }

  /**
   * List team skills for the current agent's team
   */
  async listTeamSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    if (!this.namespaceConfig?.team) {
      throw new Error('Team configuration required for team skills');
    }

    return this.storage.listSkills({
      ...filter,
      scope: 'team',
      team: this.namespaceConfig.team,
    });
  }

  /**
   * List global/public skills
   */
  async listGlobalSkills(filter?: SkillFilter): Promise<Skill[]> {
    this.ensureInitialized();

    return this.storage.listSkills({
      ...filter,
      scope: 'global',
      visibility: 'public',
    });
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

    // Apply namespace if configured and skill doesn't have one
    const namespacedSkill = this.ensureNamespace(skill);

    const existing = await this.storage.getSkill(namespacedSkill.id);
    await this.storage.saveSkill(namespacedSkill);

    if (existing) {
      this.emit({ type: 'skill:updated', skill: namespacedSkill, previousVersion: existing.version });
    } else {
      this.emit({ type: 'skill:created', skill: namespacedSkill });
    }
  }

  /**
   * Save a skill with explicit namespace
   */
  async saveSkillWithNamespace(
    skill: Skill,
    namespace: SkillNamespace
  ): Promise<void> {
    this.ensureInitialized();

    const namespacedSkill: Skill = {
      ...skill,
      namespace,
    };

    await this.saveSkill(namespacedSkill);
  }

  /**
   * Ensure a skill has namespace information
   */
  private ensureNamespace(skill: Skill): Skill {
    if (skill.namespace || !this.namespaceConfig) {
      return skill;
    }

    return {
      ...skill,
      namespace: {
        scope: this.namespaceConfig.defaultScope,
        owner: this.namespaceConfig.agentId,
        team: this.namespaceConfig.team,
        visibility: this.namespaceConfig.defaultVisibility,
      },
    };
  }

  /**
   * Add a new skill (alias for saveSkill with validation)
   * This is the primary method for adding imported skills
   */
  async addSkill(skill: Skill): Promise<Skill> {
    this.ensureInitialized();

    // Check if skill already exists
    const existing = await this.storage.getSkill(skill.id);
    if (existing) {
      // Update instead of failing
      skill.updatedAt = new Date();
      await this.storage.saveSkill(skill);
      this.emit({ type: 'skill:updated', skill, previousVersion: existing.version });
    } else {
      // Set created timestamp if not present
      if (!skill.createdAt) {
        skill.createdAt = new Date();
      }
      skill.updatedAt = new Date();
      await this.storage.saveSkill(skill);
      this.emit({ type: 'skill:created', skill });
    }

    // Place in taxonomy if available and storage supports it
    if (skill.taxonomy && hasTaxonomySupport(this.storage)) {
      try {
        await this.storage.placeInTaxonomy(skill.id, skill.taxonomy);
      } catch {
        // Taxonomy placement is optional
      }
    }

    return skill;
  }

  /**
   * Delete a skill
   */
  async deleteSkill(id: string, version?: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await this.storage.deleteSkill(id, version);
    if (deleted) {
      this.emit({ type: 'skill:deleted', skillId: id });
      // Also remove anti-patterns
      this.antiPatterns.delete(id);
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
    this.emit({
      type: 'skill:updated',
      skill: newSkill,
      previousVersion: newSkill.parentVersion || '',
    });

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
  async rollbackSkill(
    skillId: string,
    toVersion: string,
    options?: RollbackOptions
  ): Promise<Skill> {
    this.ensureInitialized();
    return this.lineageTracker.rollback(skillId, toVersion, options);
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
   * Subscribe to skill bank events (legacy API)
   * Returns an unsubscribe function
   *
   * Note: For more control (async, priority, filtering), use getHookRegistry().register()
   */
  on(handler: SkillTreeEventHandler): () => void {
    this.eventHandlers.push(handler);
    return () => {
      this.off(handler);
    };
  }

  /**
   * Subscribe to a specific event type (legacy API)
   * Type-safe subscription for a single event type
   */
  onEvent<T extends SkillTreeEvent['type']>(
    eventType: T,
    handler: (event: Extract<SkillTreeEvent, { type: T }>) => void
  ): () => void {
    const wrappedHandler: SkillTreeEventHandler = (event) => {
      if (event.type === eventType) {
        handler(event as Extract<SkillTreeEvent, { type: T }>);
      }
    };

    this.eventHandlers.push(wrappedHandler);
    return () => {
      this.off(wrappedHandler);
    };
  }

  /**
   * Subscribe to events via hooks (recommended for async/advanced usage)
   * Provides hook features (async, priority, filtering)
   *
   * @example
   * ```typescript
   * bank.onHook('skill:created', async (context) => {
   *   console.log('Created:', context.skill.name);
   *   return { continue: true };
   * });
   * ```
   */
  onHook(
    eventType: HookEvent,
    handler: (context: HookContext) => Promise<{ continue: boolean }> | { continue: boolean },
    options?: { priority?: 'high' | 'normal' | 'low'; name?: string }
  ): () => void {
    const hookId = this.hookRegistry.register({
      name: options?.name || `event-handler-${eventType}`,
      events: [eventType],
      priority: options?.priority || 'normal',
      handler: handler as (ctx: HookContext) => Promise<{ continue: boolean }>,
    });

    return () => {
      this.hookRegistry.unregister(hookId);
    };
  }

  /**
   * Subscribe to skill creation events via hooks
   */
  onSkillCreated(
    handler: (skill: Skill) => void | Promise<void>,
    options?: { priority?: 'high' | 'normal' | 'low' }
  ): () => void {
    return this.onHook(
      'skill:created',
      async (context) => {
        const ctx = context as SkillCrudHookContext;
        await handler(ctx.skill);
        return { continue: true };
      },
      { ...options, name: 'on-skill-created' }
    );
  }

  /**
   * Subscribe to skill update events via hooks
   */
  onSkillUpdated(
    handler: (skill: Skill, previousVersion: string) => void | Promise<void>,
    options?: { priority?: 'high' | 'normal' | 'low' }
  ): () => void {
    return this.onHook(
      'skill:updated',
      async (context) => {
        const ctx = context as SkillCrudHookContext;
        await handler(ctx.skill, ctx.previousVersion || '');
        return { continue: true };
      },
      { ...options, name: 'on-skill-updated' }
    );
  }

  /**
   * Subscribe to extraction completion events via hooks
   */
  onExtractionCompleted(
    handler: (result: ExtractionResult) => void | Promise<void>,
    options?: { priority?: 'high' | 'normal' | 'low' }
  ): () => void {
    return this.onHook(
      'extraction:after',
      async (context) => {
        const ctx = context as ExtractionHookContext;
        if (ctx.result) {
          await handler(ctx.result);
        }
        return { continue: true };
      },
      { ...options, name: 'on-extraction-completed' }
    );
  }

  /**
   * Unsubscribe a handler from events (legacy API)
   */
  off(handler: SkillTreeEventHandler): void {
    const index = this.eventHandlers.indexOf(handler);
    if (index >= 0) {
      this.eventHandlers.splice(index, 1);
    }
  }

  /**
   * Get current event handler count
   */
  getEventHandlerCount(): number {
    return this.eventHandlers.length;
  }

  /**
   * Emit an event to all handlers and execute corresponding hooks
   */
  private emit(event: SkillTreeEvent): void {
    // Execute legacy event handlers (synchronous)
    for (const handler of this.eventHandlers) {
      try {
        handler(event);
      } catch (error) {
        console.error('Event handler error:', error);
      }
    }

    // Execute hooks asynchronously (fire-and-forget for backward compatibility)
    // Map SkillTreeEvent types to HookEvent types
    const hookEvent = this.mapEventToHook(event);
    if (hookEvent) {
      const context = this.buildHookContext(event, hookEvent);
      // Execute async but don't block - errors logged by HookRegistry
      this.hookRegistry.execute(hookEvent, context).catch((err) => {
        console.error('Hook execution error:', err);
      });
    }
  }

  /**
   * Map SkillTreeEvent type to HookEvent type
   */
  private mapEventToHook(event: SkillTreeEvent): HookEvent | null {
    const mapping: Record<SkillTreeEvent['type'], HookEvent | null> = {
      'skill:created': 'skill:created',
      'skill:updated': 'skill:updated',
      'skill:deprecated': 'skill:deprecated',
      'skill:deleted': 'skill:deleted',
      'extraction:started': 'extraction:before',
      'extraction:completed': 'extraction:after',
      'extraction:failed': 'extraction:error',
    };
    return mapping[event.type] ?? null;
  }

  /**
   * Build hook context from SkillTreeEvent
   */
  private buildHookContext(
    event: SkillTreeEvent,
    hookEvent: HookEvent
  ): Omit<HookContext, 'invocationId' | 'timestamp'> {
    switch (event.type) {
      case 'skill:created':
        return {
          event: hookEvent as 'skill:created',
          skill: event.skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:updated':
        return {
          event: hookEvent as 'skill:updated',
          skill: event.skill,
          previousVersion: event.previousVersion,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:deprecated':
        // Need to fetch skill for context - use a placeholder
        return {
          event: hookEvent as 'skill:deprecated',
          skill: { id: event.skillId } as Skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'skill:deleted':
        return {
          event: hookEvent as 'skill:deleted',
          skill: { id: event.skillId } as Skill,
        } as Omit<SkillCrudHookContext, 'invocationId' | 'timestamp'>;

      case 'extraction:started':
        return {
          event: hookEvent as 'extraction:before',
          trajectory: {
            sessionId: event.sessionId,
            startedAt: new Date(),
            turns: [],
            metadata: { agentType: 'unknown' },
          },
        } as Omit<ExtractionHookContext, 'invocationId' | 'timestamp'>;

      case 'extraction:completed':
        return {
          event: hookEvent as 'extraction:after',
          trajectory: {
            sessionId: event.result.sourceTrajectory.sessionId,
            startedAt: new Date(),
            turns: [],
            metadata: { agentType: 'unknown' },
          },
          result: event.result,
        } as Omit<ExtractionHookContext, 'invocationId' | 'timestamp'>;

      case 'extraction:failed':
        return {
          event: hookEvent as 'extraction:error',
          trajectory: {
            sessionId: 'unknown',
            startedAt: new Date(),
            turns: [],
            metadata: { agentType: 'unknown' },
          },
          error: new Error(event.error),
        } as Omit<ExtractionHookContext, 'invocationId' | 'timestamp'>;

      default:
        return { event: hookEvent } as Omit<HookContext, 'invocationId' | 'timestamp'>;
    }
  }

  /**
   * Check if a skill is a semantic duplicate of an existing skill.
   * Returns the best match above 0.9 similarity, or null if no duplicate found.
   */
  private async findSemanticDuplicate(skill: Skill): Promise<MatchResult | null> {
    try {
      const existingSkills = await this.storage.listSkills({ status: ['active', 'draft'] });
      // Exclude the skill itself (in case it was already saved)
      const candidates = existingSkills.filter((s) => s.id !== skill.id);
      if (candidates.length === 0) return null;

      const matches = await this.semanticMatcher.findSimilar(skill, candidates, {
        threshold: 0.9,
        maxResults: 1,
      });

      return matches.length > 0 ? matches[0] : null;
    } catch {
      // Dedup is best-effort; don't block extraction on matcher failures
      return null;
    }
  }

  /**
   * Get the underlying storage adapter (for advanced use cases)
   * This is exposed for IndexerService integration
   */
  getStorage(): StorageAdapter {
    return this.storage;
  }

  /**
   * Get the hook registry for registering custom hooks
   * Use this to add hooks that respond to skill bank events
   */
  getHookRegistry(): HookRegistry {
    return this.hookRegistry;
  }

  /**
   * Get the activation manager for session and trigger management
   */
  getActivationManager(): ActivationManager {
    return this.activationManager;
  }

  // ==========================================================================
  // Session Management (for agent context tracking)
  // ==========================================================================

  /**
   * Start a session with agent context
   * Skills extracted during this session will be attributed to the agent
   *
   * @example
   * ```typescript
   * bank.startSession({
   *   agentId: 'my-agent-001',
   *   agentName: 'Code Assistant',
   *   agentMetadata: { version: '2.0' },
   * });
   * ```
   */
  startSession(config: SessionConfig): string {
    return this.activationManager.startSession(config);
  }

  /**
   * End the current session
   * May trigger auto-extraction if configured
   */
  async endSession(trajectory?: Trajectory): Promise<void> {
    await this.activationManager.endSession(trajectory);
  }

  /**
   * Get current agent ID (if session is active)
   */
  getCurrentAgentId(): string | undefined {
    return this.activationManager.getCurrentAgentId();
  }

  /**
   * Get current agent metadata (if session is active)
   */
  getCurrentAgentMetadata(): Record<string, unknown> | undefined {
    return this.activationManager.getAgentMetadata();
  }

  // ==========================================================================
  // Serving Layer Integration
  // ==========================================================================

  /**
   * Create a serving layer (SkillGraphServer) wired to this SkillBank
   *
   * The serving layer provides:
   * - Dynamic skill loadouts
   * - Skill expansion/collapse management
   * - Bidirectional event flow with SkillBank
   *
   * @example
   * ```typescript
   * const { server, eventBridge, storageView } = await bank.createServingLayer({
   *   initialLoadout: { tags: ['typescript'] },
   *   maxExpanded: 5,
   * });
   *
   * // Server is now ready to use
   * await server.setLoadoutForTask('Fix authentication bug');
   * ```
   */
  async createServingLayer(config?: GraphServerConfig): Promise<{
    server: SkillGraphServer;
    eventBridge: ServingEventBridge;
    storageView: SkillStorageView;
  }> {
    this.ensureInitialized();

    // Create read-only storage view
    const storageView = createStorageView(this.storage);

    // Create event bridge
    const { bridge, emitFromSkillBank, onServingEvent } = createServingEventBridge();

    // Subscribe to SkillBank events and forward to serving layer
    this.on((event) => {
      const servingEvent = this.mapToServingEvent(event);
      if (servingEvent) {
        emitFromSkillBank(servingEvent);
      }
    });

    // Subscribe to serving events and handle in SkillBank
    onServingEvent((event) => {
      this.handleServingEvent(event);
    });

    // Create server with the storage adapter
    const server = new SkillGraphServer(this.storage, config, this.semanticMatcher);
    await server.initialize();

    return { server, eventBridge: bridge, storageView };
  }

  /**
   * Map SkillBank events to serving layer events
   */
  private mapToServingEvent(event: SkillTreeEvent): SkillBankToServingEvent | null {
    switch (event.type) {
      case 'skill:created':
        return { type: 'skill:created', skill: event.skill };
      case 'skill:updated':
        return { type: 'skill:updated', skill: event.skill, previousVersion: event.previousVersion };
      case 'skill:deleted':
        return { type: 'skill:deleted', skillId: event.skillId };
      case 'skill:deprecated':
        return { type: 'skill:deprecated', skillId: event.skillId };
      default:
        return null;
    }
  }

  /**
   * Handle events from serving layer
   */
  private async handleServingEvent(event: ServingToSkillBankEvent): Promise<void> {
    switch (event.type) {
      case 'skill:used':
        // Update skill metrics
        const skill = await this.storage.getSkill(event.skillId);
        if (skill) {
          skill.metrics.usageCount++;
          skill.metrics.lastUsed = new Date();
          if (event.success) {
            const total = skill.metrics.usageCount;
            const currentSuccesses = skill.metrics.successRate * (total - 1);
            skill.metrics.successRate = (currentSuccesses + 1) / total;
          } else {
            const total = skill.metrics.usageCount;
            const currentSuccesses = skill.metrics.successRate * (total - 1);
            skill.metrics.successRate = currentSuccesses / total;
          }
          skill.updatedAt = new Date();
          await this.storage.saveSkill(skill);
        }
        break;

      case 'skill:feedback':
        // Record feedback in skill metrics
        const feedbackSkill = await this.storage.getSkill(event.skillId);
        if (feedbackSkill) {
          feedbackSkill.metrics.feedbackScores.push(event.score);
          // Keep only last 50 feedback scores
          if (feedbackSkill.metrics.feedbackScores.length > 50) {
            feedbackSkill.metrics.feedbackScores = feedbackSkill.metrics.feedbackScores.slice(-50);
          }
          feedbackSkill.updatedAt = new Date();
          await this.storage.saveSkill(feedbackSkill);
        }
        break;

      case 'skill:requested':
        // Log or track skill requests (could emit hook)
        break;

      case 'loadout:changed':
        // Could emit a hook or log loadout changes
        break;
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
      totalAntiPatterns: 0,
    };

    // Initialize namespace stats if config is present
    if (this.namespaceConfig) {
      stats.byScope = { personal: 0, team: 0, global: 0 };
      stats.byVisibility = { private: 0, 'team-only': 0, public: 0 };
    }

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

      // Anti-patterns
      const ap = this.antiPatterns.get(skill.id);
      if (ap) {
        stats.totalAntiPatterns += ap.length;
      }

      // Namespace stats
      if (stats.byScope && stats.byVisibility) {
        const scope = skill.namespace?.scope || 'personal';
        const visibility = skill.namespace?.visibility || 'private';
        stats.byScope[scope]++;
        stats.byVisibility[visibility]++;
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

  // ==========================================================================
  // Federation (Remote Repository Connections)
  // ==========================================================================

  /**
   * Ensure federation manager is available.
   * Lazily initializes federation on first use.
   */
  private async ensureFederation(): Promise<FederationManager> {
    this.ensureInitialized();

    if (!this.basePath) {
      throw new Error(
        'Federation requires filesystem storage. Configure storage: { type: "filesystem", basePath: "..." }'
      );
    }

    if (!this.federationManager) {
      this.federationManager = new FederationManager({
        basePath: this.basePath,
        storage: this.storage,
      });
      await this.federationManager.initialize();
    }

    return this.federationManager;
  }

  /**
   * Add a remote skill repository.
   *
   * Once added, you can browse and import skills from this remote.
   *
   * @example
   * ```typescript
   * bank.addRemote('team', {
   *   url: 'git@github.com:org/team-skills.git',
   *   access: 'read-write',
   * });
   * ```
   */
  async addRemote(name: string, config: FederatedRemoteConfig): Promise<void> {
    const federation = await this.ensureFederation();
    await federation.addRemote(name, config);
  }

  /**
   * Remove a remote skill repository.
   */
  async removeRemote(name: string): Promise<boolean> {
    const federation = await this.ensureFederation();
    return federation.removeRemote(name);
  }

  /**
   * List configured remotes.
   */
  async listRemotes(): Promise<string[]> {
    const federation = await this.ensureFederation();
    return federation.listRemotes();
  }

  /**
   * Check if a remote exists.
   */
  async hasRemote(name: string): Promise<boolean> {
    const federation = await this.ensureFederation();
    return federation.hasRemote(name);
  }

  /**
   * Get the status of a remote.
   */
  async getRemoteState(name: string): Promise<RemoteState> {
    const federation = await this.ensureFederation();
    return federation.getRemoteState(name);
  }

  /**
   * Refresh a remote (fetch latest from git).
   */
  async refreshRemote(name: string): Promise<RemoteState> {
    const federation = await this.ensureFederation();
    return federation.refreshRemote(name);
  }

  /**
   * Browse skills in a remote repository.
   *
   * This lists skills available in the remote without importing them.
   *
   * @example
   * ```typescript
   * const teamSkills = await bank.browse('team');
   * for (const skill of teamSkills) {
   *   console.log(`${skill.id}: ${skill.name}`);
   * }
   * ```
   */
  async browse(remote: string, filter?: SkillFilter): Promise<Skill[]> {
    const federation = await this.ensureFederation();
    return federation.browse(remote, filter);
  }

  /**
   * Get a specific skill from a remote.
   */
  async browseSkill(remote: string, skillId: string): Promise<Skill | null> {
    const federation = await this.ensureFederation();
    return federation.browseSkill(remote, skillId);
  }

  /**
   * Import a skill from a remote repository.
   *
   * Import modes:
   * - **link** (default): Track upstream for updates. ID becomes `@remote/skillId`.
   *   Use `checkUpstream()` and `pullUpstream()` to sync.
   * - **fork**: Independent copy with no upstream tracking.
   *   Origin recorded in `derivedFrom`.
   *
   * @example
   * ```typescript
   * // Import with link (track updates)
   * await bank.import('team', 'auth-pattern');
   * // Now available as '@team/auth-pattern'
   *
   * // Import as fork (independent copy)
   * await bank.import('team', 'rate-limiter', {
   *   mode: 'fork',
   *   as: 'my-rate-limiter',
   * });
   * ```
   */
  async import(
    remote: string,
    skillId: string,
    options?: ImportOptions
  ): Promise<ImportResult> {
    const federation = await this.ensureFederation();
    return federation.import(remote, skillId, options);
  }

  /**
   * Share a local skill to a remote repository.
   *
   * Requires a remote with 'read-write' access.
   *
   * @example
   * ```typescript
   * await bank.share('my-pattern', 'team', {
   *   message: 'Add useful pattern for error handling',
   * });
   * ```
   */
  async share(
    localId: string,
    remote: string,
    options?: ShareOptions
  ): Promise<ShareResult> {
    const federation = await this.ensureFederation();
    return federation.share(localId, remote, options);
  }

  /**
   * Check for upstream updates to linked skills.
   *
   * Returns a list of linked skills that have newer versions available
   * in their upstream repositories.
   *
   * @example
   * ```typescript
   * const updates = await bank.checkUpstream();
   * for (const update of updates) {
   *   console.log(`${update.localId}: ${update.localVersion} → ${update.remoteVersion}`);
   * }
   * ```
   */
  async checkUpstream(): Promise<UpstreamUpdate[]> {
    const federation = await this.ensureFederation();
    return federation.checkUpstream();
  }

  /**
   * Pull upstream changes for a linked skill.
   *
   * @example
   * ```typescript
   * // Merge upstream changes
   * await bank.pullUpstream('@team/auth-pattern');
   *
   * // Overwrite local with upstream
   * await bank.pullUpstream('@team/auth-pattern', { strategy: 'overwrite' });
   * ```
   */
  async pullUpstream(
    localId: string,
    options?: PullUpstreamOptions
  ): Promise<PullUpstreamResult> {
    const federation = await this.ensureFederation();
    return federation.pullUpstream(localId, options);
  }

  /**
   * Unlink a skill from its upstream (convert link to fork).
   *
   * After unlinking, the skill becomes independent and will no longer
   * receive upstream updates. The original source is recorded in `derivedFrom`.
   *
   * @example
   * ```typescript
   * // Stop tracking upstream changes
   * await bank.unlink('@team/auth-pattern');
   * // Skill is now a fork, free to modify without upstream sync
   * ```
   */
  async unlink(localId: string): Promise<void> {
    const federation = await this.ensureFederation();
    return federation.unlink(localId);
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
  totalAntiPatterns: number;
  /** Namespace breakdown (if namespace config is enabled) */
  byScope?: {
    personal: number;
    team: number;
    global: number;
  };
  byVisibility?: {
    private: number;
    'team-only': number;
    public: number;
  };
}

/**
 * Create a SkillBank with common defaults
 */
export function createSkillBank(config?: SkillBankConfig): SkillBank {
  return new SkillBank(config);
}
