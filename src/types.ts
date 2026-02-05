/**
 * Core types for skill-tree
 * @packageDocumentation
 */

// =============================================================================
// SKILL TYPES
// =============================================================================

/**
 * Core skill representation combining OpenSkills format with versioning
 */
export interface Skill {
  /** Unique identifier (kebab-case) */
  id: string;
  /** Human-readable name */
  name: string;
  /** Semantic version (e.g., "1.0.0") */
  version: string;
  /** Short description optimized for semantic matching (1-2 sentences) */
  description: string;

  // Content (Claudeception-inspired structure)
  /** What problem does this skill solve? */
  problem: string;
  /** When should this skill be triggered? */
  triggerConditions: TriggerCondition[];
  /** Step-by-step solution */
  solution: string;
  /** How to verify the skill worked */
  verification: string;
  /** Concrete examples of usage */
  examples: SkillExample[];
  /** Additional notes, caveats, edge cases */
  notes?: string;

  // Metadata
  author: string;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;

  // Versioning & Evolution
  /** Status in the skill lifecycle */
  status: SkillStatus;
  /** Previous version this was derived from */
  parentVersion?: string;
  /** Skills this was composed from */
  derivedFrom?: string[];
  /** Skills forked from this one (source → child tracking) */
  forks?: string[];
  /** Performance metrics */
  metrics: SkillMetrics;

  // Federation (for linked/imported skills)
  /** Upstream tracking for skills imported with 'link' mode */
  upstream?: SkillUpstream;

  // Source tracking (OpenSkills-inspired)
  source?: SkillSource;

  // Extended fields for indexed/imported skills
  /** Taxonomy classification (from skill indexer) */
  taxonomy?: SkillTaxonomy;
  /** External source information (for imported skills) */
  externalSource?: ExternalSource;
  /** Relationships to other skills */
  relationships?: SkillRelationship[];

  /** Namespace and scope information for multi-tier skill trees */
  namespace?: SkillNamespace;

  // Serving layer metadata
  /** Serving-specific configuration for loadout/expansion behavior */
  serving?: SkillServingMetadata;

  // Validation
  /** Last validation result (stored as summary for space efficiency) */
  lastValidation?: SkillValidationSummary;
}

/**
 * Serving-specific metadata for a skill
 */
export interface SkillServingMetadata {
  /** Short summary for collapsed view (defaults to description) */
  summary?: string;
  /** Estimated token count for context budgeting */
  tokenEstimate?: number;
  /** Auto-expand triggers */
  autoExpand?: ExpandTriggerConfig[];
  /** Group ID for batch expansion */
  expansionGroup?: string;
}

/**
 * Trigger conditions for auto-expanding a skill
 */
export interface ExpandTriggerConfig {
  /** What event triggers expansion */
  on: 'use' | 'mention' | 'error-match' | 'file-match' | 'explicit';
  /** Optional conditions for the trigger */
  conditions?: {
    /** Keywords that trigger expansion */
    keywords?: string[];
    /** Error patterns that trigger expansion */
    errorPatterns?: string[];
    /** File patterns that trigger expansion */
    filePatterns?: string[];
  };
}

export type SkillStatus = 'draft' | 'active' | 'deprecated' | 'experimental';

export interface TriggerCondition {
  /** Type of trigger */
  type: 'error' | 'pattern' | 'context' | 'keyword' | 'custom';
  /** The actual condition (regex, keyword, description) */
  value: string;
  /** Optional description of when this triggers */
  description?: string;
}

export interface SkillExample {
  /** Description of the scenario */
  scenario: string;
  /** Input/before state */
  before: string;
  /** Output/after state */
  after: string;
}

export interface SkillMetrics {
  /** Number of times this skill was used */
  usageCount: number;
  /** Success rate (0-1) */
  successRate: number;
  /** When was this skill last used */
  lastUsed?: Date;
  /** User feedback scores */
  feedbackScores: number[];
  /** Average execution time in ms */
  avgExecutionTime?: number;
  /** Average confidence from matching */
  averageConfidence?: number;
}

/**
 * Compact validation result stored in skill
 */
export interface SkillValidationSummary {
  /** Validation status */
  status: 'passed' | 'failed' | 'partial' | 'skipped' | 'error';
  /** Pass rate (0-1) */
  passRate: number;
  /** Number of tests passed */
  passedCount: number;
  /** Number of tests failed */
  failedCount: number;
  /** When validation was run */
  validatedAt: Date;
  /** Recommended action */
  recommendedAction?: 'none' | 'review' | 'update' | 'deprecate' | 'delete';
}

export interface SkillSource {
  /** Where the skill came from */
  type: 'extracted' | 'manual' | 'imported' | 'composed';
  /** Original source location (git URL, local path, etc.) */
  location?: string;
  /** For extracted skills: the session it came from */
  sessionId?: string;
  /** Timestamp of import/extraction */
  importedAt: Date;
  /** Agent that created/extracted this skill */
  agentId?: string;
  /** Human-readable agent name */
  agentName?: string;
}

/**
 * Upstream tracking for skills imported from a remote with 'link' mode.
 * Enables checking for updates and pulling changes from the source.
 */
export interface SkillUpstream {
  /** Name of the remote this skill was imported from */
  remote: string;
  /** Original skill ID in the remote repository */
  skillId: string;
  /** Version of the skill when last synced */
  version: string;
  /** When the skill was last synced with upstream */
  syncedAt: Date;
}

/**
 * Taxonomy classification for indexed skills
 */
export interface SkillTaxonomy {
  /** Primary taxonomy path (e.g., ["Development", "Python", "Testing"]) */
  primaryPath: string[];
  /** Secondary taxonomy placements */
  secondaryPaths?: string[][];
  /** Classification confidence (0-1) */
  confidence?: number;
}

/**
 * External source information for imported skills
 */
export interface ExternalSource {
  /** Source URL */
  url: string;
  /** Source repository */
  repo: string;
  /** When the skill was scraped */
  scrapedAt: Date;
  /** ETag for change detection */
  etag?: string;
}

/**
 * Relationship between skills
 */
export interface SkillRelationship {
  /** Target skill ID */
  targetSkillId: string;
  /** Relationship type */
  type: 'depends_on' | 'extends' | 'alternative' | 'related';
  /** Confidence score (0-1) */
  confidence: number;
  /** Reasoning for the relationship */
  reasoning?: string;
}

// =============================================================================
// NAMESPACE & SCOPE TYPES (for multi-tier skill trees)
// =============================================================================

/**
 * Scope level for a skill
 * - personal: Private to a single agent
 * - team: Shared within a team/organization
 * - global: Shared across all teams (public)
 */
export type SkillScope = 'personal' | 'team' | 'global';

/**
 * Visibility level for skills
 * - private: Only owner can see
 * - team-only: Only team members can see
 * - public: Everyone can see
 */
export type SkillVisibility = 'private' | 'team-only' | 'public';

/**
 * Namespace configuration for scoped skills
 */
export interface SkillNamespace {
  /** Scope level (personal, team, global) */
  scope: SkillScope;

  /** Owner identifier (agent ID for personal, team name for team) */
  owner: string;

  /** Team name (for team-scoped skills) */
  team?: string;

  /** Visibility setting */
  visibility: SkillVisibility;

  /** Whether this skill can be promoted to a higher scope */
  promotable?: boolean;

  /** If promoted from a personal skill, the original ID */
  promotedFrom?: {
    originalId: string;
    originalOwner: string;
    promotedAt: Date;
  };
}

/**
 * Access control for fine-grained permissions
 */
export interface SkillAccessControl {
  /** Agent IDs that can read this skill */
  canRead: string[];
  /** Agent IDs that can modify this skill */
  canWrite: string[];
  /** Agent IDs that can delete this skill */
  canDelete: string[];
}

// =============================================================================
// SKILL VERSION TYPES
// =============================================================================

export interface SkillVersion {
  /** Skill ID this version belongs to */
  skillId: string;
  /** Version string (semver) */
  version: string;
  /** Full skill snapshot at this version */
  skill: Skill;
  /** What changed in this version */
  changelog: string;
  /** When this version was created */
  createdAt: Date;
  /** Hash of skill content for integrity checks */
  contentHash: string;
}

export interface SkillLineage {
  /** Root skill ID */
  rootId: string;
  /** Version history in chronological order */
  versions: SkillVersion[];
  /** Branches/forks from this skill */
  forks: SkillFork[];
}

export interface SkillFork {
  /** New skill ID that forked */
  forkedSkillId: string;
  /** Version it forked from */
  fromVersion: string;
  /** Reason for forking */
  reason: string;
  /** When the fork happened */
  forkedAt: Date;
}

// =============================================================================
// TRAJECTORY / SESSION TYPES
// =============================================================================

/**
 * Represents a parsed agent session/trajectory
 */
export interface Trajectory {
  /** Unique session identifier */
  sessionId: string;
  /** When the session started */
  startedAt: Date;
  /** When the session ended */
  endedAt?: Date;
  /** The messages/turns in this session */
  turns: Turn[];
  /** Overall session metadata */
  metadata: TrajectoryMetadata;
  /** Session outcome */
  outcome?: TrajectoryOutcome;
}

export interface Turn {
  /** Turn index (0-based) */
  index: number;
  /** Role: user, assistant, system, tool */
  role: 'user' | 'assistant' | 'system' | 'tool';
  /** Content of the turn */
  content: string;
  /** Tool calls made in this turn */
  toolCalls?: ToolCall[];
  /** Tool results returned in this turn */
  toolResults?: ToolResult[];
  /** Timestamp of this turn */
  timestamp?: Date;
  /** Extension data from custom extractors */
  [key: string]: unknown;
}

export interface ToolCall {
  /** Tool name */
  name: string;
  /** Tool input/arguments */
  input: Record<string, unknown>;
  /** Unique call ID */
  callId?: string;
}

export interface ToolResult {
  /** Corresponding call ID */
  callId?: string;
  /** Tool name */
  name: string;
  /** Result content */
  output: string;
  /** Whether the tool succeeded */
  success: boolean;
  /** Error message if failed */
  error?: string;
}

export interface TrajectoryMetadata {
  /** Agent type (claude-code, custom, etc.) */
  agentType: string;
  /** Model used */
  model?: string;
  /** Working directory */
  workingDirectory?: string;
  /** Project/repo name */
  projectName?: string;
  /** Custom metadata */
  custom?: Record<string, unknown>;
}

export interface TrajectoryOutcome {
  /** Did the session succeed in its goal? */
  success: boolean;
  /** Summary of what was accomplished */
  summary?: string;
  /** Files modified */
  filesModified?: string[];
  /** Errors encountered */
  errors?: string[];
  /** User satisfaction signal if available */
  userSatisfaction?: 'positive' | 'negative' | 'neutral';
}

// =============================================================================
// EXTRACTION TYPES
// =============================================================================

/**
 * Configuration for skill extraction
 */
export interface ExtractionConfig {
  /** Extraction mode */
  mode: 'manual' | 'automatic' | 'hybrid';
  /** Quality gates to apply */
  qualityGates: QualityGate[];
  /** Minimum confidence score (0-1) for automatic extraction */
  minConfidence?: number;
  /** LLM to use for extraction (if automatic) */
  llmProvider?: LLMProvider;
}

export interface QualityGate {
  /** Gate name */
  name: string;
  /** Gate type */
  type: 'reusability' | 'non-trivial' | 'verified' | 'specific' | 'custom';
  /** Description of what this gate checks */
  description: string;
  /** Whether this gate is required to pass */
  required: boolean;
}

/**
 * Result of extraction attempt
 */
export interface ExtractionResult {
  /** Whether extraction succeeded */
  success: boolean;
  /** Extracted skill (if successful) */
  skill?: Skill;
  /** Confidence score (0-1) */
  confidence: number;
  /** Quality gate results */
  gateResults: QualityGateResult[];
  /** Reason for failure (if failed) */
  failureReason?: string;
  /** Source trajectory info */
  sourceTrajectory: {
    sessionId: string;
    turnRange: [number, number];
  };
}

export interface QualityGateResult {
  /** Gate name */
  gateName: string;
  /** Whether the gate passed */
  passed: boolean;
  /** Score (0-1) */
  score: number;
  /** Explanation */
  explanation: string;
}

/**
 * Manual extraction request
 */
export interface ManualExtractionRequest {
  /** Session to extract from (optional, can be inferred from trajectory) */
  sessionId?: string;
  /** Turn range to extract [start, end] */
  turnRange?: [number, number];
  /** Suggested skill name */
  suggestedName?: string;
  /** User-provided description */
  description?: string;
  /** Tags to apply */
  tags?: string[];
}

// =============================================================================
// STORAGE TYPES
// =============================================================================

export interface StorageAdapter {
  /** Initialize the storage */
  initialize(): Promise<void>;

  // Skill operations
  saveSkill(skill: Skill): Promise<void>;
  getSkill(id: string, version?: string): Promise<Skill | null>;
  listSkills(filter?: SkillFilter): Promise<Skill[]>;
  deleteSkill(id: string, version?: string): Promise<boolean>;

  // Version operations
  getVersionHistory(skillId: string): Promise<SkillVersion[]>;
  getLineage(skillId: string): Promise<SkillLineage | null>;

  // Search
  searchSkills(query: string): Promise<Skill[]>;

  // Learning candidate operations (optional - for extended storage)
  /** Save a learning candidate */
  saveCandidate?(candidate: LearningCandidateRecord): Promise<void>;
  /** Get a candidate by ID */
  getCandidate?(id: string): Promise<LearningCandidateRecord | null>;
  /** List candidates with optional filtering */
  listCandidates?(filter?: CandidateFilter): Promise<LearningCandidateRecord[]>;
  /** Update candidate status */
  updateCandidateStatus?(
    id: string,
    status: 'pending' | 'promoted' | 'rejected',
    details?: { promotedToSkillId?: string; rejectionReason?: string }
  ): Promise<boolean>;
  /** Delete a candidate */
  deleteCandidate?(id: string): Promise<boolean>;

  // Anti-pattern operations (optional - for extended storage)
  /** Save anti-patterns for a skill */
  saveAntiPatterns?(skillId: string, patterns: AntiPatternRecord[]): Promise<void>;
  /** Get anti-patterns for a skill */
  getAntiPatterns?(skillId: string): Promise<AntiPatternRecord[]>;
  /** List all anti-patterns */
  listAntiPatterns?(): Promise<Array<{ skillId: string; patterns: AntiPatternRecord[] }>>;

  // Taxonomy operations (optional - for indexed skills)
  /** Place a skill in the taxonomy tree */
  placeInTaxonomy?(skillId: string, taxonomy: SkillTaxonomy): Promise<void>;

  // Sync operations (optional - for synchronized storage)
  /** Get sync states for all remotes */
  getSyncStates?(): Promise<Array<{ remote: string; syncedAt: Date; commitHash?: string }>>;
  /** Save sync state for a remote */
  saveSyncState?(state: { remote: string; syncedAt: Date; commitHash?: string }): Promise<void>;

  // Fork tracking (optional - for lineage-aware storage)
  /** Record a fork relationship on the source skill's lineage */
  recordFork?(sourceSkillId: string, fork: SkillFork): Promise<void>;
}

/**
 * Type guard for storage adapters with taxonomy support
 */
export function hasTaxonomySupport(
  storage: StorageAdapter
): storage is StorageAdapter & { placeInTaxonomy: NonNullable<StorageAdapter['placeInTaxonomy']> } {
  return typeof (storage as StorageAdapter).placeInTaxonomy === 'function';
}

/**
 * Type guard for storage adapters with sync support
 */
export function hasSyncSupport(
  storage: StorageAdapter
): storage is StorageAdapter & {
  getSyncStates: NonNullable<StorageAdapter['getSyncStates']>;
  saveSyncState: NonNullable<StorageAdapter['saveSyncState']>;
} {
  return (
    typeof (storage as StorageAdapter).getSyncStates === 'function' &&
    typeof (storage as StorageAdapter).saveSyncState === 'function'
  );
}

/**
 * Type guard for storage adapters with fork tracking support
 */
export function hasForkSupport(
  storage: StorageAdapter
): storage is StorageAdapter & { recordFork: NonNullable<StorageAdapter['recordFork']> } {
  return typeof (storage as StorageAdapter).recordFork === 'function';
}

/**
 * Learning candidate record for storage
 */
export interface LearningCandidateRecord {
  id: string;
  kind: 'skill' | 'strategy' | 'pattern' | 'error-fix';
  name: string;
  content: unknown; // LearningContent from learning/types.ts
  confidence: number;
  source: {
    trajectoryId: string;
    provider: string;
    extractedAt: Date;
    turnRange?: [number, number];
  };
  tags?: string[];
  reasoning?: string;
  createdAt: Date;
  updatedAt: Date;
  status: 'pending' | 'promoted' | 'rejected';
  promotedToSkillId?: string;
  rejectionReason?: string;
}

/**
 * Filter for listing candidates
 */
export interface CandidateFilter {
  kind?: ('skill' | 'strategy' | 'pattern' | 'error-fix')[];
  status?: ('pending' | 'promoted' | 'rejected')[];
  minConfidence?: number;
  createdAfter?: Date;
  createdBefore?: Date;
}

/**
 * Anti-pattern record for storage
 */
export interface AntiPatternRecord {
  id: string;
  pattern: string;
  description: string;
  context?: string;
  severity: 'warning' | 'error';
  learnedAt: Date;
  occurrences: number;
}

export interface SkillFilter {
  status?: SkillStatus[];
  tags?: string[];
  author?: string;
  minSuccessRate?: number;
  createdAfter?: Date;
  createdBefore?: Date;

  // Namespace filtering (for multi-tier skill trees)
  /** Filter by scope */
  scope?: SkillScope | SkillScope[];
  /** Filter by owner (agent ID or team name) */
  owner?: string;
  /** Filter by team */
  team?: string;
  /** Filter by visibility */
  visibility?: SkillVisibility | SkillVisibility[];
  /** Filter to skills accessible by this agent ID */
  accessibleBy?: string;
  /** The team of the agent specified in accessibleBy (for team-only visibility checks) */
  accessibleByTeam?: string;
}

export interface StorageConfig {
  /** Storage type */
  type: 'filesystem' | 'sqlite' | 'memory';
  /** Base path for filesystem storage */
  basePath?: string;
  /** Whether to use OpenSkills-compatible format */
  openSkillsCompatible?: boolean;
}

// =============================================================================
// SESSION ADAPTER TYPES
// =============================================================================

/**
 * Adapter for parsing different session formats
 */
export interface SessionAdapter {
  /** Adapter name */
  name: string;
  /** Supported file extensions */
  supportedExtensions: string[];

  /** Check if this adapter can handle the given input */
  canHandle(input: string | Buffer): boolean;

  /** Parse raw input into a Trajectory */
  parse(input: string | Buffer): Promise<Trajectory>;

  /** Parse multiple sessions from a directory or file */
  parseMany(input: string): Promise<Trajectory[]>;
}

// =============================================================================
// LLM PROVIDER TYPES (for automatic extraction)
// =============================================================================

export interface LLMProvider {
  /** Provider name */
  name: string;

  /** Generate completion */
  complete(prompt: string, options?: LLMOptions): Promise<string>;

  /** Generate structured output */
  completeStructured<T>(prompt: string, schema: object, options?: LLMOptions): Promise<T>;
}

export interface LLMOptions {
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

// =============================================================================
// EVENT TYPES (for hooks/observers)
// =============================================================================

export type SkillTreeEvent =
  | { type: 'skill:created'; skill: Skill }
  | { type: 'skill:updated'; skill: Skill; previousVersion: string }
  | { type: 'skill:deprecated'; skillId: string }
  | { type: 'skill:deleted'; skillId: string }
  | { type: 'extraction:started'; sessionId: string }
  | { type: 'extraction:completed'; result: ExtractionResult }
  | { type: 'extraction:failed'; error: string };

export type SkillTreeEventHandler = (event: SkillTreeEvent) => void | Promise<void>;
