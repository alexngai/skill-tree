/**
 * Types for the skill-tree serving layer
 * @packageDocumentation
 */

import type { Skill, SkillStatus, SkillServingMetadata, ExpandTriggerConfig } from '../types.js';
import type { UtilityScorer } from './utility/types.js';
import type { RerankProvider } from './rerank/types.js';

// Re-export types from main types.ts for convenience
export type { SkillServingMetadata, ExpandTriggerConfig };

// Alias for backward compatibility within serving module
export type ExpandTrigger = ExpandTriggerConfig;

// =============================================================================
// SKILL STATE TYPES
// =============================================================================

/**
 * Visibility/loading state of a skill in the loadout
 */
export type SkillState = 'available' | 'expanded' | 'pending';

// =============================================================================
// LOADOUT CRITERIA
// =============================================================================

/**
 * Flexible criteria for selecting skills into a loadout
 */
export interface LoadoutCriteria {
  // === Explicit Selection ===
  /**
   * Always include these skill IDs in the result, regardless of other
   * filters (status, tags, author, relationships, etc.). Missing skills
   * are fetched from storage on demand. The list is treated as a SET +
   * order hint — included skills come first in the order they appear
   * here, then the rest of the filtered set.
   *
   * `exclude` wins over `include`: IDs listed in both are excluded.
   *
   * For "restrict to exactly these N skills" semantics, combine
   * `include: [...]` with `maxSkills: include.length`.
   */
  include?: string[];
  /**
   * Drop these skill IDs from the result. Wins over `include` —
   * an ID in both lists is excluded.
   */
  exclude?: string[];

  // === Filter-Based ===
  /** Match any of these tags */
  tags?: string[];
  /** Must have ALL these tags */
  tagsAll?: string[];
  /** Filter by status (default: ['active']) */
  status?: SkillStatus[];
  /** Filter by author */
  author?: string;

  // === Semantic/Context-Based ===
  /** Semantic match to task description */
  taskDescription?: string;
  /** Current problem being solved */
  problemContext?: string;
  /** Error message to match */
  errorContext?: string;
  /** Keyword triggers */
  keywords?: string[];

  // === Project-Based ===
  /** Project type (e.g., "python", "typescript", "rust") */
  projectType?: string;
  /** Glob patterns of files in scope */
  filePatterns?: string[];
  /** Detected frameworks */
  frameworks?: string[];

  // === Relationship-Based ===
  /** Start with these skills, traverse relationships */
  rootSkills?: string[];
  /** Follow 'depends_on' edges */
  includeDependencies?: boolean;
  /** Include 'related' skills */
  includeRelated?: boolean;
  /** Max traversal depth (default: 2) */
  depth?: number;

  // === Limits ===
  /** Cap on loadout size */
  maxSkills?: number;
  /** Context budget (estimated tokens) */
  maxTokens?: number;
  /**
   * How to order results for selection. Currently only `'relevance'` is
   * recognized; it's a no-op until skill-tree gains semantic ranking. Live
   * usage-based ranking (formerly `'usage'` / `'successRate'` / `'recent'`)
   * is now the caller's responsibility — pre-rank and pass IDs via
   * `include: [...]`. See README "Metrics ownership" for the rationale.
   */
  priorityOrder?: 'relevance';

  // === Merge Behavior ===
  /** How to apply to current state */
  mode?: 'replace' | 'merge' | 'subtract';
}

// =============================================================================
// LOADOUT STATE
// =============================================================================

/**
 * How a loadout was created
 */
export interface LoadoutSource {
  /** Source type */
  type: 'criteria' | 'profile' | 'task' | 'project' | 'manual';
  /** Criteria used (if type is 'criteria') */
  criteria?: LoadoutCriteria;
  /** Profile name (if type is 'profile') */
  profileName?: string;
  /** Task description (if type is 'task') */
  taskDescription?: string;
  /** Project path (if type is 'project') */
  projectPath?: string;
}

/**
 * Current state of what's loaded for an agent
 */
export interface LoadoutState {
  /** Skills available to the agent (summaries visible) */
  available: Map<string, Skill>;
  /** Skills with full content expanded */
  expanded: Set<string>;
  /** Skills requested by agent, pending orchestrator approval */
  pending: Set<string>;
  /** How this loadout was created */
  source: LoadoutSource;
  /** When the loadout was last modified */
  updatedAt: Date;
}

// =============================================================================
// VIEW TYPES
// =============================================================================

/**
 * Summary of a skill for display in loadout views
 */
export interface SkillSummary {
  /** Skill ID */
  id: string;
  /** Human-readable name */
  name: string;
  /** Short description */
  description: string;
  /** Whether the skill is currently expanded */
  expanded: boolean;
  /** Skill tags */
  tags: string[];
}

/**
 * View of the current loadout for agents
 */
export interface LoadoutView {
  /** Available skills as summaries */
  available: SkillSummary[];
  /** Pending skill request IDs */
  pending: string[];
  /** Available profile names */
  profiles: string[];
}

// =============================================================================
// PROJECT DETECTION
// =============================================================================

/**
 * Detected project context for auto-configuration
 */
export interface ProjectContext {
  /** Primary project type (e.g., "typescript", "python") */
  type: string;
  /** Detected frameworks */
  frameworks: string[];
  /** File patterns found */
  patterns: string[];
  /** Package manager (e.g., "npm", "pip") */
  packageManager?: string;
}

// =============================================================================
// CONFIGURATION
// =============================================================================

/**
 * Configuration for LoadoutCompiler
 */
export interface LoadoutCompilerConfig {
  /** Default max skills when not specified (default: 15) */
  defaultMaxSkills?: number;
  /** Default status filter (default: ['active']) */
  defaultStatus?: SkillStatus[];
  /** Minimum similarity threshold for semantic matching (default: 0.6) */
  semanticThreshold?: number;
  /**
   * Hybrid-retrieval options for `compileWithScoring` (Tier 1). When set,
   * task scoring uses field-weighted BM25 (incl. the skill body) optionally
   * fused with dense embeddings, instead of the legacy Jaccard scorer.
   */
  retrieval?: HybridRetrievalOptions;
  /**
   * Size of the candidate pool that `compileWithScoring` scores over
   * before confidence-partitioning (default: 200). Larger than
   * `defaultMaxSkills` so the hybrid ranker re-ranks a real corpus rather
   * than just the lexically pre-filtered top-N.
   */
  scoringPoolSize?: number;
}

/**
 * Configuration for CatalogRenderer (browsable skill catalog)
 */
export interface CatalogRendererConfig {
  /** Max categories to show at each level (default: 12) */
  maxCategoriesPerLevel: number;
  /** Max skills to list at leaf nodes (default: 8) */
  maxSkillsAtLeaf: number;
  /** Max summary length for leaf-level skill descriptions (default: 80) */
  maxSummaryLength: number;
}

/**
 * A skill with its computed relevance score from task-based compilation.
 */
export interface ScoredSkill {
  skill: Skill;
  relevanceScore: number;
}

/**
 * Confidence thresholds for hybrid loadout compilation.
 * Skills above `expandAbove` are auto-expanded; between `expandAbove`
 * and `includeAbove` are included as summaries; below `includeAbove`
 * are excluded entirely.
 */
export interface ConfidenceThresholds {
  /** Score above which skills are auto-expanded (default: 0.3) */
  expandAbove: number;
  /** Score above which skills are included as summaries (default: 0.15) */
  includeAbove: number;
  /**
   * Absolute abstain floor (Tier 1, T1.3). If set, and even the
   * single best-scoring skill falls below this, the loadout injects
   * **nothing** — a first-class "no relevant skill" outcome (B=0).
   *
   * This is distinct from `includeAbove`: it can be set *higher* than
   * `includeAbove` to demand strong top-of-pool relevance before any
   * skill is served, which prevents the documented regression where
   * irrelevant retrieved skills drag task success *below* the no-skill
   * baseline (SkillsBench: 16/84 tasks went negative with curated skills;
   * "Skills in the Wild": retrieval drops weak models below baseline).
   *
   * Recommended to calibrate per domain. Default: undefined (no extra
   * floor beyond `includeAbove`).
   */
  minConfidence?: number;
}

/**
 * Provider of dense embeddings for hybrid retrieval (Tier 1, T1.1).
 *
 * Pluggable so callers can supply any embedding backend (e.g. a local
 * model, an API, or cognitive-core's provider). When no embedder is
 * configured, hybrid retrieval gracefully degrades to a field-weighted
 * BM25 lexical ranking (still a strict improvement over the legacy
 * Jaccard term-overlap scorer, since BM25 indexes the skill **body**).
 */
export interface EmbeddingProvider {
  /**
   * Embed a batch of texts into comparable numeric vectors. The first
   * element is conventionally the query; the rest are skill documents.
   * Implementations should return vectors of equal dimensionality.
   */
  embed(texts: string[]): Promise<number[][]>;
}

/**
 * Per-field weights for the BM25(F) lexical signal. Mirrors the
 * "Skills in the Wild" recipe (name:10 / description:5 / body:5);
 * tags get a small weight. The skill **body** (instructions) is indexed
 * because it carries the dominant retrieval signal (SkillRouter: ~92%
 * of reranker attention is on the body).
 */
export interface FieldWeights {
  name: number;
  description: number;
  body: number;
  tags: number;
}

/** How the lexical and dense signals are fused for ordering. */
export type FusionStrategy = 'weighted' | 'rrf';

/**
 * Options for hybrid retrieval scoring (Tier 1, T1.1 + T1.2).
 */
export interface HybridRetrievalOptions {
  /** Optional dense-embedding provider. Absent → BM25-only. */
  embedder?: EmbeddingProvider;
  /** Field weights for BM25 (default: name:10/description:5/body:5/tags:3). */
  fieldWeights?: FieldWeights;
  /** Reciprocal-rank-fusion constant (default: 60). */
  rrfK?: number;
  /**
   * Ordering fusion strategy (default: 'weighted'). Both strategies report
   * the same absolute, calibrated `relevanceScore` (so confidence thresholds
   * and the abstain floor stay meaningful); they differ only in sort order.
   * 'rrf' uses reciprocal rank fusion of the lexical and dense rankings
   * (only meaningful when an embedder is present).
   */
  fusion?: FusionStrategy;
  /** Blend weights for the absolute score (renormalized over available signals). */
  signalWeights?: { lexical: number; dense: number };
  /** BM25 term-frequency saturation (default: 1.2). */
  bm25K1?: number;
  /** BM25 length normalization (default: 0.75). */
  bm25B?: number;
  /**
   * Saturation constant mapping raw BM25 → absolute [0,1] confidence
   * (default: 8). Larger = stricter (needs more lexical evidence to look
   * confident). Keeps the score on the same scale the confidence
   * thresholds expect.
   */
  bm25Saturation?: number;
  /**
   * Optional learned utility scorer (Tier 2, T2.1). When present *and
   * trained*, its `score(task, skill) ∈ [0,1]` replaces the lexical/dense
   * blend as the `relevanceScore`, so the confidence gate ranks by *learned
   * utility* (does this skill help?) rather than raw similarity (does it look
   * relevant?). Falls back to the blend when absent or untrained.
   */
  utilityScorer?: UtilityScorer;
  /**
   * Optional listwise reranker (Tier 1.5). When set, the top `rerankTopN`
   * candidates from first-stage retrieval are reordered by the reranker over
   * their full body. Measured lift on SkillsBench: recall@3 50%→65% (BM25→rerank).
   */
  reranker?: RerankProvider;
  /** Shortlist size sent to the reranker (default: 20). */
  rerankTopN?: number;
}

/**
 * Eviction strategy when maxExpanded is reached
 */
export type EvictionStrategy = 'lru' | 'priority' | 'manual' | 'relevance';

/**
 * Configuration for SkillGraphServer
 */
export interface GraphServerConfig {
  // === Core ===
  /** Initial loadout criteria (optional) */
  initialLoadout?: LoadoutCriteria;

  // === Agent Permissions ===
  /** Whether agent can modify loadout (default: true) */
  agentCanModify?: boolean;
  /** Whether agent can replace entire loadout (default: false) */
  agentCanSetLoadout?: boolean;
  /** Whether agent can switch profiles (default: true) */
  agentCanSwitchProfile?: boolean;
  /** Whether agent additions need approval (default: false) */
  requireApproval?: boolean;

  // === Expansion Behavior ===
  /** Auto-expand skills on first use (default: true) */
  autoExpandOnUse?: boolean;
  /** Auto-expand related skills when one expands (default: true) */
  autoExpandRelated?: boolean;
  /** Max skills in expanded state (default: 5) */
  maxExpanded?: number;
  /** Eviction strategy when maxExpanded reached */
  evictionStrategy?: EvictionStrategy;

  // === Profiles ===
  /** Available loadout profiles */
  profiles?: Record<string, LoadoutCriteria>;
  /** Default profile to use */
  defaultProfile?: string;

  // === Persistence ===
  /** Persist state across sessions (default: false) */
  persistState?: boolean;

  // === Rendering ===
  /** Output format for system prompt (default: 'xml') */
  outputFormat?: 'xml' | 'markdown';
  /** Include token estimates in output (default: false) */
  includeTokenEstimates?: boolean;

  // === Hybrid Loadout ===
  /** Confidence thresholds for task-based auto-expansion */
  confidenceThresholds?: ConfidenceThresholds;
  /**
   * Hybrid-retrieval options for task-based loadouts (Tier 1). Passed
   * through to the LoadoutCompiler's `compileWithScoring`. When omitted,
   * scoring uses field-weighted BM25 over name/description/body/tags with
   * default weights; supply an `embedder` to enable dense+lexical fusion.
   */
  retrieval?: HybridRetrievalOptions;
  /** Candidate pool size scored before confidence-partitioning (default: 200). */
  scoringPoolSize?: number;
  /** Defer showing expanded content until agent explicitly requests it (default: false) */
  deferExpansion?: boolean;

  // === Catalog ===
  /** Enable catalog browsing for large libraries (default: true) */
  enableCatalog?: boolean;
  /** Catalog renderer config overrides */
  catalogConfig?: Partial<CatalogRendererConfig>;
}

// =============================================================================
// EVENT TYPES
// =============================================================================

/**
 * Events emitted by the serving layer
 */
export type ServingEvent =
  | { type: 'loadout:changed'; state: LoadoutState }
  | { type: 'skill:expanded'; skillId: string }
  | { type: 'skill:collapsed'; skillId: string }
  | { type: 'pending:added'; skillIds: string[] }
  | { type: 'pending:approved'; skillIds: string[] }
  | { type: 'pending:denied'; skillIds: string[] }
  | { type: 'catalog:browsed'; path: string[] }
  | { type: 'catalog:added'; skillId: string };

/**
 * Handler for serving events
 */
export type ServingEventHandler = (event: ServingEvent) => void;

// =============================================================================
// MCP TYPES
// =============================================================================

/**
 * MCP tool definition structure
 */
export interface ToolDefinition {
  /** Tool name */
  name: string;
  /** Tool description for LLM */
  description: string;
  /** JSON Schema for input */
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}
