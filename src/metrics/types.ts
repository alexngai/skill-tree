/**
 * Metrics and Analytics Types
 */

import type { Skill } from '../types.js';

/**
 * Usage event for tracking skill usage
 */
export interface UsageEvent {
  /** Skill ID */
  skillId: string;
  /** Skill version at time of use */
  version: string;
  /** When the skill was used */
  timestamp: Date;
  /** Whether the skill was successfully applied */
  success: boolean;
  /** Execution time in milliseconds (if available) */
  executionTimeMs?: number;
  /** Session ID where skill was used */
  sessionId?: string;
  /** Agent ID that used the skill */
  agentId?: string;
  /** Additional context */
  context?: Record<string, unknown>;
}

/**
 * Feedback event for skill quality tracking
 */
export interface FeedbackEvent {
  /** Skill ID */
  skillId: string;
  /** Skill version */
  version: string;
  /** When feedback was given */
  timestamp: Date;
  /** Feedback score (-1 to 1, where -1 is negative, 0 is neutral, 1 is positive) */
  score: number;
  /** Optional feedback comment */
  comment?: string;
  /** Who provided the feedback */
  source?: 'user' | 'automated' | 'system';
  /** Agent ID that provided the feedback */
  agentId?: string;
}

/**
 * Aggregated metrics for a skill
 */
export interface SkillMetricsSnapshot {
  /** Skill ID */
  skillId: string;
  /** Total usage count */
  totalUsage: number;
  /** Usage in the last 7 days */
  recentUsage: number;
  /** Overall success rate (0-1) */
  successRate: number;
  /** Recent success rate (last 30 days) */
  recentSuccessRate: number;
  /** Average execution time in ms */
  avgExecutionTime: number;
  /** Average feedback score (-1 to 1) */
  avgFeedbackScore: number;
  /** Number of feedback responses */
  feedbackCount: number;
  /** Popularity score (0-100) */
  popularityScore: number;
  /** Freshness score (0-1, decays over time) */
  freshnessScore: number;
  /** Last used timestamp */
  lastUsed?: Date;
  /** First used timestamp */
  firstUsed?: Date;
  /** When metrics were calculated */
  calculatedAt: Date;
}

/**
 * Time-series data point for usage trends
 */
export interface UsageTrend {
  /** Date bucket (start of day/week/month) */
  date: Date;
  /** Total usage in this period */
  usage: number;
  /** Success rate in this period */
  successRate: number;
  /** Average execution time */
  avgExecutionTime?: number;
}

/**
 * Skill ranking entry
 */
export interface SkillRanking {
  /** Rank position (1 = highest) */
  rank: number;
  /** Skill ID */
  skillId: string;
  /** Skill name */
  skillName: string;
  /** The score used for ranking */
  score: number;
  /** Change from previous ranking (+/- positions) */
  change?: number;
}

/**
 * Configuration for metrics tracker
 */
export interface MetricsConfig {
  /** Number of days for "recent" calculations (default: 30) */
  recentDays?: number;
  /** Decay half-life in days for freshness score (default: 30) */
  freshnessHalfLife?: number;
  /** Enable automatic persistence (default: true) */
  autoPersist?: boolean;
  /** Persistence interval in ms (default: 60000) */
  persistInterval?: number;
}

/**
 * Usage report summary
 */
export interface UsageReport {
  /** Report generation time */
  generatedAt: Date;
  /** Report period start */
  periodStart: Date;
  /** Report period end */
  periodEnd: Date;
  /** Total skills in the system */
  totalSkills: number;
  /** Skills used in the period */
  activeSkills: number;
  /** Total usage events */
  totalUsage: number;
  /** Overall success rate */
  overallSuccessRate: number;
  /** Top skills by usage */
  topByUsage: SkillRanking[];
  /** Top skills by success rate (min 5 uses) */
  topBySuccessRate: SkillRanking[];
  /** Most improved skills */
  mostImproved: SkillRanking[];
  /** Skills that may need attention (low success rate) */
  needsAttention: SkillRanking[];
  /** Unused skills in the period */
  unusedSkills: string[];
  /** Usage trends over time */
  trends: UsageTrend[];
}

/**
 * Metrics storage interface for persistence
 */
export interface MetricsStorage {
  /** Save a usage event */
  saveUsageEvent(event: UsageEvent): Promise<void>;
  /** Save a feedback event */
  saveFeedbackEvent(event: FeedbackEvent): Promise<void>;
  /** Get usage events for a skill */
  getUsageEvents(skillId: string, since?: Date): Promise<UsageEvent[]>;
  /** Get feedback events for a skill */
  getFeedbackEvents(skillId: string, since?: Date): Promise<FeedbackEvent[]>;
  /** Get all usage events */
  getAllUsageEvents(since?: Date): Promise<UsageEvent[]>;
  /** Get all feedback events */
  getAllFeedbackEvents(since?: Date): Promise<FeedbackEvent[]>;
  /** Get usage events by agent */
  getUsageEventsByAgent?(agentId: string, since?: Date): Promise<UsageEvent[]>;
  /** Get feedback events by agent */
  getFeedbackEventsByAgent?(agentId: string, since?: Date): Promise<FeedbackEvent[]>;
  /** Clear old events (for maintenance) */
  clearOldEvents(before: Date): Promise<number>;
}

/**
 * Agent-level metrics snapshot
 */
export interface AgentMetricsSnapshot {
  /** Agent ID */
  agentId: string;
  /** Total skills used by this agent */
  skillsUsed: number;
  /** Total usage events */
  totalUsage: number;
  /** Overall success rate */
  successRate: number;
  /** Average feedback score given */
  avgFeedbackGiven: number;
  /** Number of feedback responses given */
  feedbackCount: number;
  /** Most frequently used skills */
  topSkills: Array<{ skillId: string; usageCount: number }>;
  /** When metrics were calculated */
  calculatedAt: Date;
}

/**
 * Default metrics configuration
 */
export const DEFAULT_METRICS_CONFIG: Required<MetricsConfig> = {
  recentDays: 30,
  freshnessHalfLife: 30,
  autoPersist: true,
  persistInterval: 60000,
};
