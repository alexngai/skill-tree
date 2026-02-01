/**
 * Batch processor for multiple session extraction
 */

import type {
  Trajectory,
  Skill,
  ExtractionResult,
  LLMProvider,
} from '../types.js';
import { ManualExtractor } from '../extraction/manual.js';
import { AutomaticExtractor } from '../extraction/automatic.js';
import { SemanticMatcher, SimpleHashEmbedding, type EmbeddingProvider } from '../matching/index.js';

/**
 * Session input for batch processing
 */
export interface SessionInput {
  /** Raw session content (JSONL, JSON, etc.) */
  content: string;
  /** Optional source identifier (e.g., file path) */
  source?: string;
  /** Pre-parsed trajectory (if already parsed) */
  trajectory?: Trajectory;
}

/**
 * Deduplication strategy
 */
export type DeduplicationStrategy = 'none' | 'exact' | 'semantic';

/**
 * Batch processing configuration
 */
export interface BatchConfig {
  /** Maximum concurrent extractions */
  concurrency?: number;
  /** Minimum confidence for automatic extraction */
  minConfidence?: number;
  /** Deduplication strategy */
  deduplication?: DeduplicationStrategy;
  /** Similarity threshold for semantic deduplication */
  deduplicationThreshold?: number;
  /** Skip quality gates during extraction */
  skipQualityGates?: boolean;
  /** LLM provider for automatic extraction */
  llmProvider?: LLMProvider;
  /** Embedding provider for semantic deduplication */
  embeddingProvider?: EmbeddingProvider;
  /** Whether to extract automatically (requires LLM) or just identify candidates */
  extractionMode?: 'manual' | 'automatic' | 'candidates-only';
  /** Progress callback */
  onProgress?: (progress: BatchProgress) => void;
}

/**
 * Progress information during batch processing
 */
export interface BatchProgress {
  /** Total number of sessions */
  total: number;
  /** Number of sessions processed */
  processed: number;
  /** Number of skills extracted so far */
  skillsExtracted: number;
  /** Number of duplicates found */
  duplicatesFound: number;
  /** Current session being processed */
  currentSession?: string;
  /** Current phase */
  phase: 'parsing' | 'extracting' | 'deduplicating' | 'complete';
  /** Percentage complete (0-100) */
  percentage: number;
}

/**
 * Result of batch processing
 */
export interface BatchResult {
  /** Extracted skills (deduplicated) */
  skills: ExtractionResult[];
  /** Total sessions processed */
  totalSessions: number;
  /** Sessions that failed to process */
  failedSessions: Array<{
    source?: string;
    error: string;
  }>;
  /** Duplicate skills found (before deduplication) */
  duplicates: Array<{
    skill: ExtractionResult;
    duplicateOf: string;
    similarity?: number;
  }>;
  /** Processing statistics */
  stats: {
    totalExtractions: number;
    uniqueSkills: number;
    duplicatesRemoved: number;
    averageConfidence: number;
    processingTimeMs: number;
  };
}

/**
 * Batch processor for extracting skills from multiple sessions
 */
export class BatchProcessor {
  private config: Required<Omit<BatchConfig, 'llmProvider' | 'embeddingProvider' | 'onProgress'>> & {
    llmProvider?: LLMProvider;
    embeddingProvider?: EmbeddingProvider;
    onProgress?: (progress: BatchProgress) => void;
  };
  private manualExtractor: ManualExtractor;
  private automaticExtractor: AutomaticExtractor;
  private matcher: SemanticMatcher;

  constructor(config: BatchConfig = {}) {
    this.config = {
      concurrency: config.concurrency ?? 5,
      minConfidence: config.minConfidence ?? 0.6,
      deduplication: config.deduplication ?? 'semantic',
      deduplicationThreshold: config.deduplicationThreshold ?? 0.85,
      skipQualityGates: config.skipQualityGates ?? false,
      extractionMode: config.extractionMode ?? 'manual',
      llmProvider: config.llmProvider,
      embeddingProvider: config.embeddingProvider,
      onProgress: config.onProgress,
    };

    this.manualExtractor = new ManualExtractor();
    this.automaticExtractor = new AutomaticExtractor({
      minConfidence: this.config.minConfidence,
    });

    if (this.config.llmProvider) {
      this.automaticExtractor.setLLMProvider(this.config.llmProvider);
    }

    this.matcher = new SemanticMatcher({
      embeddingProvider: this.config.embeddingProvider || new SimpleHashEmbedding(),
      similarityThreshold: this.config.deduplicationThreshold,
    });
  }

  /**
   * Process multiple sessions and extract skills
   */
  async process(
    sessions: SessionInput[],
    parseSession: (content: string) => Trajectory | Promise<Trajectory>
  ): Promise<BatchResult> {
    const startTime = Date.now();
    const allExtractions: ExtractionResult[] = [];
    const failedSessions: BatchResult['failedSessions'] = [];

    const progress: BatchProgress = {
      total: sessions.length,
      processed: 0,
      skillsExtracted: 0,
      duplicatesFound: 0,
      phase: 'parsing',
      percentage: 0,
    };

    this.reportProgress(progress);

    // Process sessions in batches based on concurrency
    const batches = this.createBatches(sessions, this.config.concurrency);

    for (const batch of batches) {
      progress.phase = 'extracting';

      const batchPromises = batch.map(async (session) => {
        progress.currentSession = session.source;
        this.reportProgress(progress);

        try {
          // Parse if not already parsed
          const trajectory = session.trajectory || await parseSession(session.content);

          // Extract based on mode
          let results: ExtractionResult[] = [];

          if (this.config.extractionMode === 'automatic' && this.config.llmProvider) {
            results = await this.automaticExtractor.extract(trajectory);
          } else if (this.config.extractionMode === 'manual') {
            results = await this.manualExtractor.extract(trajectory, {
              suggestedName: this.generateSkillName(trajectory, session.source),
              skipValidation: this.config.skipQualityGates,
            });
          } else if (this.config.extractionMode === 'candidates-only') {
            // Just create a candidate extraction without full processing
            results = [this.createCandidateExtraction(trajectory, session.source)];
          }

          // Filter successful extractions
          const successful = results.filter(r => r.success && r.skill);
          allExtractions.push(...successful);
          progress.skillsExtracted += successful.length;
        } catch (error) {
          failedSessions.push({
            source: session.source,
            error: error instanceof Error ? error.message : String(error),
          });
        }

        progress.processed++;
        progress.percentage = Math.round((progress.processed / progress.total) * 100);
        this.reportProgress(progress);
      });

      await Promise.all(batchPromises);
    }

    // Deduplicate
    progress.phase = 'deduplicating';
    this.reportProgress(progress);

    const { unique, duplicates } = await this.deduplicate(allExtractions);

    progress.duplicatesFound = duplicates.length;
    progress.phase = 'complete';
    progress.percentage = 100;
    this.reportProgress(progress);

    // Calculate stats
    const avgConfidence = unique.length > 0
      ? unique.reduce((sum, e) => sum + e.confidence, 0) / unique.length
      : 0;

    return {
      skills: unique,
      totalSessions: sessions.length,
      failedSessions,
      duplicates,
      stats: {
        totalExtractions: allExtractions.length,
        uniqueSkills: unique.length,
        duplicatesRemoved: duplicates.length,
        averageConfidence: avgConfidence,
        processingTimeMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Process session files from file paths
   */
  async processFiles(
    filePaths: string[],
    readFile: (path: string) => Promise<string>,
    parseSession: (content: string) => Trajectory | Promise<Trajectory>
  ): Promise<BatchResult> {
    const sessions: SessionInput[] = [];

    for (const path of filePaths) {
      const content = await readFile(path);
      sessions.push({
        content,
        source: path,
      });
    }

    return this.process(sessions, parseSession);
  }

  /**
   * Set LLM provider for automatic extraction
   */
  setLLMProvider(provider: LLMProvider): void {
    this.config.llmProvider = provider;
    this.automaticExtractor.setLLMProvider(provider);
  }

  /**
   * Set embedding provider for semantic deduplication
   */
  setEmbeddingProvider(provider: EmbeddingProvider): void {
    this.config.embeddingProvider = provider;
    this.matcher = new SemanticMatcher({
      embeddingProvider: provider,
      similarityThreshold: this.config.deduplicationThreshold,
    });
  }

  /**
   * Update configuration
   */
  setConfig(config: Partial<BatchConfig>): void {
    if (config.concurrency !== undefined) {
      this.config.concurrency = config.concurrency;
    }
    if (config.minConfidence !== undefined) {
      this.config.minConfidence = config.minConfidence;
      this.automaticExtractor = new AutomaticExtractor({
        minConfidence: config.minConfidence,
      });
      if (this.config.llmProvider) {
        this.automaticExtractor.setLLMProvider(this.config.llmProvider);
      }
    }
    if (config.deduplication !== undefined) {
      this.config.deduplication = config.deduplication;
    }
    if (config.deduplicationThreshold !== undefined) {
      this.config.deduplicationThreshold = config.deduplicationThreshold;
      this.matcher.setConfig({ similarityThreshold: config.deduplicationThreshold });
    }
    if (config.skipQualityGates !== undefined) {
      this.config.skipQualityGates = config.skipQualityGates;
    }
    if (config.extractionMode !== undefined) {
      this.config.extractionMode = config.extractionMode;
    }
    if (config.onProgress !== undefined) {
      this.config.onProgress = config.onProgress;
    }
    if (config.llmProvider !== undefined) {
      this.setLLMProvider(config.llmProvider);
    }
    if (config.embeddingProvider !== undefined) {
      this.setEmbeddingProvider(config.embeddingProvider);
    }
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  /**
   * Create batches for parallel processing
   */
  private createBatches<T>(items: T[], batchSize: number): T[][] {
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
    }
    return batches;
  }

  /**
   * Deduplicate extracted skills
   */
  private async deduplicate(
    extractions: ExtractionResult[]
  ): Promise<{
    unique: ExtractionResult[];
    duplicates: BatchResult['duplicates'];
  }> {
    if (this.config.deduplication === 'none' || extractions.length === 0) {
      return { unique: extractions, duplicates: [] };
    }

    const unique: ExtractionResult[] = [];
    const duplicates: BatchResult['duplicates'] = [];

    for (const extraction of extractions) {
      if (unique.length === 0) {
        unique.push(extraction);
        continue;
      }

      const isDuplicate = await this.checkDuplicate(extraction, unique);

      if (isDuplicate) {
        duplicates.push(isDuplicate);
      } else {
        unique.push(extraction);
      }
    }

    return { unique, duplicates };
  }

  /**
   * Check if an extraction is a duplicate of existing ones
   */
  private async checkDuplicate(
    extraction: ExtractionResult,
    existing: ExtractionResult[]
  ): Promise<BatchResult['duplicates'][0] | null> {
    const extractionSkill = extraction.skill;
    if (!extractionSkill) return null;

    if (this.config.deduplication === 'exact') {
      // Check for exact name/problem match
      for (const e of existing) {
        const existingSkill = e.skill;
        if (!existingSkill) continue;

        if (
          existingSkill.name === extractionSkill.name ||
          existingSkill.problem === extractionSkill.problem
        ) {
          return {
            skill: extraction,
            duplicateOf: existingSkill.id,
          };
        }
      }
    } else if (this.config.deduplication === 'semantic') {
      // Use semantic similarity
      const existingSkills = existing
        .filter((e): e is ExtractionResult & { skill: Skill } => e.skill !== undefined)
        .map((e) => e.skill);

      const matches = await this.matcher.findMatches(
        `${extractionSkill.name} ${extractionSkill.problem} ${extractionSkill.description}`,
        existingSkills,
        { threshold: this.config.deduplicationThreshold, maxResults: 1 }
      );

      if (matches.length > 0) {
        return {
          skill: extraction,
          duplicateOf: matches[0].skill.id,
          similarity: matches[0].similarity,
        };
      }
    }

    return null;
  }

  /**
   * Generate skill name from trajectory
   */
  private generateSkillName(trajectory: Trajectory, source?: string): string {
    // Try to extract from first user turn
    const firstUserTurn = trajectory.turns.find((t) => t.role === 'user');
    if (firstUserTurn?.content) {
      // Extract first sentence or line
      const firstLine = firstUserTurn.content.split(/[.\n]/)[0].trim();
      if (firstLine.length > 0 && firstLine.length < 60) {
        return this.slugify(firstLine);
      }
    }

    // Fall back to source-based name
    if (source) {
      const baseName = source.split('/').pop()?.replace(/\.[^.]+$/, '');
      if (baseName) {
        return `skill-from-${this.slugify(baseName)}`;
      }
    }

    // Random fallback
    return `skill-${Date.now().toString(36)}`;
  }

  /**
   * Convert string to slug
   */
  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .substring(0, 50);
  }

  /**
   * Create a candidate extraction without full processing
   */
  private createCandidateExtraction(
    trajectory: Trajectory,
    source?: string
  ): ExtractionResult {
    const name = this.generateSkillName(trajectory, source);
    const firstUserTurn = trajectory.turns.find((t) => t.role === 'user');

    return {
      success: true,
      skill: {
        id: name,
        name: name.replace(/-/g, ' '),
        description: 'Candidate skill - needs review',
        problem: firstUserTurn?.content?.substring(0, 500) || 'Unknown problem',
        solution: 'Solution pending extraction',
        verification: 'Verification pending',
        triggerConditions: [],
        tags: [],
        version: '0.1.0',
        status: 'draft',
        examples: [],
        author: 'batch-processor',
        metrics: {
          usageCount: 0,
          successRate: 0,
          feedbackScores: [],
        },
        source: {
          type: 'extracted',
          sessionId: trajectory.sessionId,
          importedAt: new Date(),
        },
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      confidence: 0.3,
      gateResults: [],
      sourceTrajectory: {
        sessionId: trajectory.sessionId,
        turnRange: [0, trajectory.turns.length - 1],
      },
    };
  }

  /**
   * Report progress to callback
   */
  private reportProgress(progress: BatchProgress): void {
    if (this.config.onProgress) {
      this.config.onProgress({ ...progress });
    }
  }
}
