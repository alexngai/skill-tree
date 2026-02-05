/**
 * Metrics Tracker - Tracks and analyzes skill usage
 */

import type { Skill, StorageAdapter } from '../types.js';
import type {
  MetricsConfig,
  MetricsStorage,
  UsageEvent,
  FeedbackEvent,
  SkillMetricsSnapshot,
  UsageTrend,
  SkillRanking,
  UsageReport,
  AgentMetricsSnapshot,
} from './types.js';
import { DEFAULT_METRICS_CONFIG } from './types.js';
import { MemoryMetricsStorage } from './storage.js';

/**
 * Main metrics tracker for skill usage analytics
 */
export class MetricsTracker {
  private config: Required<MetricsConfig>;
  private metricsStorage: MetricsStorage;
  private skillStorage?: StorageAdapter;
  private persistTimer?: ReturnType<typeof setInterval>;

  constructor(config?: MetricsConfig, metricsStorage?: MetricsStorage) {
    this.config = { ...DEFAULT_METRICS_CONFIG, ...config };
    this.metricsStorage = metricsStorage || new MemoryMetricsStorage();
  }

  /**
   * Set the skill storage adapter for updating skill metrics
   */
  setSkillStorage(storage: StorageAdapter): void {
    this.skillStorage = storage;
  }

  /**
   * Start automatic persistence (if using file storage)
   */
  startAutoPersist(): void {
    if (this.config.autoPersist && !this.persistTimer) {
      this.persistTimer = setInterval(async () => {
        if ('save' in this.metricsStorage) {
          await (this.metricsStorage as { save: () => Promise<void> }).save();
        }
      }, this.config.persistInterval);
    }
  }

  /**
   * Stop automatic persistence
   */
  stopAutoPersist(): void {
    if (this.persistTimer) {
      clearInterval(this.persistTimer);
      this.persistTimer = undefined;
    }
  }

  /**
   * Record a skill usage event
   */
  async recordUsage(
    skillId: string,
    version: string,
    success: boolean,
    options?: {
      executionTimeMs?: number;
      sessionId?: string;
      agentId?: string;
      context?: Record<string, unknown>;
    }
  ): Promise<void> {
    const event: UsageEvent = {
      skillId,
      version,
      timestamp: new Date(),
      success,
      executionTimeMs: options?.executionTimeMs,
      sessionId: options?.sessionId,
      agentId: options?.agentId,
      context: options?.context,
    };

    await this.metricsStorage.saveUsageEvent(event);

    // Update skill metrics if storage is available
    if (this.skillStorage) {
      await this.updateSkillMetrics(skillId);
    }
  }

  /**
   * Record feedback for a skill
   */
  async recordFeedback(
    skillId: string,
    version: string,
    score: number,
    options?: {
      comment?: string;
      source?: 'user' | 'automated' | 'system';
      agentId?: string;
    }
  ): Promise<void> {
    // Clamp score to valid range
    const clampedScore = Math.max(-1, Math.min(1, score));

    const event: FeedbackEvent = {
      skillId,
      version,
      timestamp: new Date(),
      score: clampedScore,
      comment: options?.comment,
      source: options?.source || 'user',
      agentId: options?.agentId,
    };

    await this.metricsStorage.saveFeedbackEvent(event);

    // Update skill metrics if storage is available
    if (this.skillStorage) {
      await this.updateSkillMetrics(skillId);
    }
  }

  /**
   * Get metrics snapshot for a specific skill
   */
  async getSkillMetrics(skillId: string): Promise<SkillMetricsSnapshot> {
    const now = new Date();
    const recentCutoff = new Date(now.getTime() - this.config.recentDays * 24 * 60 * 60 * 1000);
    const weekAgoCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const allUsage = await this.metricsStorage.getUsageEvents(skillId);
    const recentUsage = allUsage.filter((e) => e.timestamp >= recentCutoff);
    const weekUsage = allUsage.filter((e) => e.timestamp >= weekAgoCutoff);
    const allFeedback = await this.metricsStorage.getFeedbackEvents(skillId);

    // Calculate metrics
    const totalUsage = allUsage.length;
    const successfulUsage = allUsage.filter((e) => e.success).length;
    const successRate = totalUsage > 0 ? successfulUsage / totalUsage : 0;

    const recentSuccessful = recentUsage.filter((e) => e.success).length;
    const recentSuccessRate = recentUsage.length > 0 ? recentSuccessful / recentUsage.length : 0;

    const executionTimes = allUsage
      .filter((e) => e.executionTimeMs !== undefined)
      .map((e) => e.executionTimeMs!);
    const avgExecutionTime = executionTimes.length > 0
      ? executionTimes.reduce((a, b) => a + b, 0) / executionTimes.length
      : 0;

    const feedbackScores = allFeedback.map((f) => f.score);
    const avgFeedbackScore = feedbackScores.length > 0
      ? feedbackScores.reduce((a, b) => a + b, 0) / feedbackScores.length
      : 0;

    // Calculate popularity score (0-100)
    // Based on usage volume, recency, and success rate
    const popularityScore = this.calculatePopularityScore(
      totalUsage,
      weekUsage.length,
      successRate,
      avgFeedbackScore
    );

    // Calculate freshness score (0-1)
    const lastUsedEvent = allUsage.length > 0
      ? allUsage.reduce((latest, e) => e.timestamp > latest.timestamp ? e : latest)
      : null;
    const lastUsed = lastUsedEvent?.timestamp;
    const freshnessScore = this.calculateFreshnessScore(lastUsed);

    const firstUsedEvent = allUsage.length > 0
      ? allUsage.reduce((earliest, e) => e.timestamp < earliest.timestamp ? e : earliest)
      : null;

    return {
      skillId,
      totalUsage,
      recentUsage: weekUsage.length,
      successRate,
      recentSuccessRate,
      avgExecutionTime,
      avgFeedbackScore,
      feedbackCount: allFeedback.length,
      popularityScore,
      freshnessScore,
      lastUsed,
      firstUsed: firstUsedEvent?.timestamp,
      calculatedAt: now,
    };
  }

  /**
   * Get usage trends over time for a skill
   */
  async getUsageTrends(
    skillId: string,
    granularity: 'day' | 'week' | 'month' = 'day',
    periods: number = 30
  ): Promise<UsageTrend[]> {
    const now = new Date();
    const msPerPeriod = granularity === 'day'
      ? 24 * 60 * 60 * 1000
      : granularity === 'week'
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;

    const startDate = new Date(now.getTime() - periods * msPerPeriod);
    const events = await this.metricsStorage.getUsageEvents(skillId, startDate);

    const trends: UsageTrend[] = [];
    for (let i = 0; i < periods; i++) {
      const periodStart = new Date(now.getTime() - (periods - i) * msPerPeriod);
      // Use <= for the last bucket to include events at exactly "now"
      const isLastBucket = i === periods - 1;
      const periodEnd = new Date(periodStart.getTime() + msPerPeriod);

      const periodEvents = events.filter(
        (e) => e.timestamp >= periodStart && (isLastBucket ? e.timestamp <= periodEnd : e.timestamp < periodEnd)
      );

      const usage = periodEvents.length;
      const successful = periodEvents.filter((e) => e.success).length;
      const successRate = usage > 0 ? successful / usage : 0;

      const executionTimes = periodEvents
        .filter((e) => e.executionTimeMs !== undefined)
        .map((e) => e.executionTimeMs!);
      const avgExecutionTime = executionTimes.length > 0
        ? executionTimes.reduce((a, b) => a + b, 0) / executionTimes.length
        : undefined;

      trends.push({
        date: periodStart,
        usage,
        successRate,
        avgExecutionTime,
      });
    }

    return trends;
  }

  /**
   * Get skill rankings by various criteria
   */
  async getSkillRankings(
    criterion: 'usage' | 'success_rate' | 'popularity' | 'freshness',
    limit: number = 10,
    minUsage: number = 1
  ): Promise<SkillRanking[]> {
    if (!this.skillStorage) {
      throw new Error('Skill storage not set. Call setSkillStorage() first.');
    }

    const skills = await this.skillStorage.listSkills({ status: ['active'] });
    const metricsPromises = skills.map((s) => this.getSkillMetrics(s.id));
    const allMetrics = await Promise.all(metricsPromises);

    // Filter by minimum usage
    const filteredMetrics = allMetrics.filter((m) => m.totalUsage >= minUsage);

    // Sort by criterion
    const sorted = [...filteredMetrics].sort((a, b) => {
      switch (criterion) {
        case 'usage':
          return b.totalUsage - a.totalUsage;
        case 'success_rate':
          return b.successRate - a.successRate;
        case 'popularity':
          return b.popularityScore - a.popularityScore;
        case 'freshness':
          return b.freshnessScore - a.freshnessScore;
        default:
          return 0;
      }
    });

    // Get skill names and build rankings
    const rankings: SkillRanking[] = [];
    for (let i = 0; i < Math.min(limit, sorted.length); i++) {
      const metrics = sorted[i];
      const skill = skills.find((s) => s.id === metrics.skillId);

      let score: number;
      switch (criterion) {
        case 'usage':
          score = metrics.totalUsage;
          break;
        case 'success_rate':
          score = metrics.successRate * 100;
          break;
        case 'popularity':
          score = metrics.popularityScore;
          break;
        case 'freshness':
          score = metrics.freshnessScore * 100;
          break;
        default:
          score = 0;
      }

      rankings.push({
        rank: i + 1,
        skillId: metrics.skillId,
        skillName: skill?.name || metrics.skillId,
        score,
      });
    }

    return rankings;
  }

  /**
   * Generate a comprehensive usage report
   */
  async generateReport(
    periodStart: Date,
    periodEnd: Date = new Date()
  ): Promise<UsageReport> {
    if (!this.skillStorage) {
      throw new Error('Skill storage not set. Call setSkillStorage() first.');
    }

    const allUsage = await this.metricsStorage.getAllUsageEvents(periodStart);
    const periodUsage = allUsage.filter((e) => e.timestamp <= periodEnd);

    const skills = await this.skillStorage.listSkills();
    const activeSkillIds = new Set(periodUsage.map((e) => e.skillId));

    // Calculate overall success rate
    const successful = periodUsage.filter((e) => e.success).length;
    const overallSuccessRate = periodUsage.length > 0 ? successful / periodUsage.length : 0;

    // Get rankings
    const topByUsage = await this.getSkillRankings('usage', 10, 1);
    const topBySuccessRate = await this.getSkillRankings('success_rate', 10, 5);

    // Find skills needing attention (low success rate with significant usage)
    const allMetrics = await Promise.all(
      skills.map((s) => this.getSkillMetrics(s.id))
    );
    const needsAttention = allMetrics
      .filter((m) => m.totalUsage >= 5 && m.successRate < 0.5)
      .sort((a, b) => a.successRate - b.successRate)
      .slice(0, 10)
      .map((m, i) => ({
        rank: i + 1,
        skillId: m.skillId,
        skillName: skills.find((s) => s.id === m.skillId)?.name || m.skillId,
        score: m.successRate * 100,
      }));

    // Find unused skills
    const unusedSkills = skills
      .filter((s) => !activeSkillIds.has(s.id))
      .map((s) => s.id);

    // Generate usage trends
    const periodDays = Math.ceil((periodEnd.getTime() - periodStart.getTime()) / (24 * 60 * 60 * 1000));
    const granularity = periodDays <= 7 ? 'day' : periodDays <= 60 ? 'week' : 'month';

    // Aggregate trends across all skills
    const trendMap = new Map<string, UsageTrend>();
    for (const event of periodUsage) {
      const dateKey = this.getTrendDateKey(event.timestamp, granularity);
      const existing = trendMap.get(dateKey);
      if (existing) {
        existing.usage++;
        if (event.success) {
          existing.successRate = (existing.successRate * (existing.usage - 1) + 1) / existing.usage;
        } else {
          existing.successRate = (existing.successRate * (existing.usage - 1)) / existing.usage;
        }
      } else {
        trendMap.set(dateKey, {
          date: new Date(dateKey),
          usage: 1,
          successRate: event.success ? 1 : 0,
        });
      }
    }
    const trends = Array.from(trendMap.values()).sort((a, b) => a.date.getTime() - b.date.getTime());

    return {
      generatedAt: new Date(),
      periodStart,
      periodEnd,
      totalSkills: skills.length,
      activeSkills: activeSkillIds.size,
      totalUsage: periodUsage.length,
      overallSuccessRate,
      topByUsage,
      topBySuccessRate,
      mostImproved: [], // Would need historical data to calculate
      needsAttention,
      unusedSkills,
      trends,
    };
  }

  /**
   * Update a skill's metrics in storage
   */
  async updateSkillMetrics(skillId: string): Promise<void> {
    if (!this.skillStorage) return;

    const skill = await this.skillStorage.getSkill(skillId);
    if (!skill) return;

    const metrics = await this.getSkillMetrics(skillId);

    // Get recent feedback scores
    const recentFeedback = await this.metricsStorage.getFeedbackEvents(
      skillId,
      new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
    );

    const updatedSkill: Skill = {
      ...skill,
      metrics: {
        usageCount: metrics.totalUsage,
        successRate: metrics.successRate,
        lastUsed: metrics.lastUsed,
        feedbackScores: recentFeedback.map((f) => f.score),
        avgExecutionTime: metrics.avgExecutionTime > 0 ? metrics.avgExecutionTime : undefined,
      },
      updatedAt: new Date(),
    };

    await this.skillStorage.saveSkill(updatedSkill);
  }

  /**
   * Suggest skills that might need deprecation
   */
  async suggestDeprecations(
    thresholds?: {
      maxDaysUnused?: number;
      minUsageForRating?: number;
      maxSuccessRate?: number;
    }
  ): Promise<Array<{ skillId: string; reason: string; metrics: SkillMetricsSnapshot }>> {
    if (!this.skillStorage) {
      throw new Error('Skill storage not set. Call setSkillStorage() first.');
    }

    const {
      maxDaysUnused = 90,
      minUsageForRating = 5,
      maxSuccessRate = 0.3,
    } = thresholds || {};

    const skills = await this.skillStorage.listSkills({ status: ['active'] });
    const suggestions: Array<{ skillId: string; reason: string; metrics: SkillMetricsSnapshot }> = [];

    for (const skill of skills) {
      const metrics = await this.getSkillMetrics(skill.id);

      // Check if skill is stale (not used recently)
      if (metrics.lastUsed) {
        const daysSinceUse = (Date.now() - metrics.lastUsed.getTime()) / (24 * 60 * 60 * 1000);
        if (daysSinceUse > maxDaysUnused) {
          suggestions.push({
            skillId: skill.id,
            reason: `Not used in ${Math.floor(daysSinceUse)} days`,
            metrics,
          });
          continue;
        }
      } else if (metrics.firstUsed) {
        // Has history but no recent usage
        const daysSinceFirst = (Date.now() - metrics.firstUsed.getTime()) / (24 * 60 * 60 * 1000);
        if (daysSinceFirst > maxDaysUnused && metrics.totalUsage === 0) {
          suggestions.push({
            skillId: skill.id,
            reason: `Never used since creation (${Math.floor(daysSinceFirst)} days ago)`,
            metrics,
          });
          continue;
        }
      }

      // Check for low success rate with sufficient usage
      if (metrics.totalUsage >= minUsageForRating && metrics.successRate < maxSuccessRate) {
        suggestions.push({
          skillId: skill.id,
          reason: `Low success rate: ${(metrics.successRate * 100).toFixed(1)}% (${metrics.totalUsage} uses)`,
          metrics,
        });
      }
    }

    return suggestions;
  }

  /**
   * Clean up old events
   */
  async cleanup(daysToKeep: number = 365): Promise<number> {
    const cutoff = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
    return this.metricsStorage.clearOldEvents(cutoff);
  }

  /**
   * Get metrics snapshot for a specific agent
   */
  async getAgentMetrics(agentId: string): Promise<AgentMetricsSnapshot> {
    const now = new Date();

    // Get all events and filter by agent
    const allUsage = await this.metricsStorage.getAllUsageEvents();
    const agentUsage = allUsage.filter((e) => e.agentId === agentId);

    const allFeedback = await this.metricsStorage.getAllFeedbackEvents();
    const agentFeedback = allFeedback.filter((e) => e.agentId === agentId);

    // Calculate metrics
    const totalUsage = agentUsage.length;
    const successfulUsage = agentUsage.filter((e) => e.success).length;
    const successRate = totalUsage > 0 ? successfulUsage / totalUsage : 0;

    const feedbackScores = agentFeedback.map((f) => f.score);
    const avgFeedbackGiven = feedbackScores.length > 0
      ? feedbackScores.reduce((a, b) => a + b, 0) / feedbackScores.length
      : 0;

    // Calculate unique skills used
    const skillIds = new Set(agentUsage.map((e) => e.skillId));

    // Calculate top skills
    const skillUsageCounts = new Map<string, number>();
    for (const event of agentUsage) {
      skillUsageCounts.set(event.skillId, (skillUsageCounts.get(event.skillId) || 0) + 1);
    }
    const topSkills = Array.from(skillUsageCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([skillId, usageCount]) => ({ skillId, usageCount }));

    return {
      agentId,
      skillsUsed: skillIds.size,
      totalUsage,
      successRate,
      avgFeedbackGiven,
      feedbackCount: agentFeedback.length,
      topSkills,
      calculatedAt: now,
    };
  }

  /**
   * Get all agents that have usage data
   */
  async listActiveAgents(since?: Date): Promise<string[]> {
    const allUsage = await this.metricsStorage.getAllUsageEvents(since);
    const agentIds = new Set<string>();
    for (const event of allUsage) {
      if (event.agentId) {
        agentIds.add(event.agentId);
      }
    }
    return Array.from(agentIds);
  }

  /**
   * Get agent rankings by various criteria
   */
  async getAgentRankings(
    criterion: 'usage' | 'success_rate' | 'skill_diversity',
    limit: number = 10
  ): Promise<Array<{ agentId: string; rank: number; score: number }>> {
    const agents = await this.listActiveAgents();
    const metricsPromises = agents.map((id) => this.getAgentMetrics(id));
    const allMetrics = await Promise.all(metricsPromises);

    // Sort by criterion
    const sorted = [...allMetrics].sort((a, b) => {
      switch (criterion) {
        case 'usage':
          return b.totalUsage - a.totalUsage;
        case 'success_rate':
          return b.successRate - a.successRate;
        case 'skill_diversity':
          return b.skillsUsed - a.skillsUsed;
        default:
          return 0;
      }
    });

    return sorted.slice(0, limit).map((m, i) => {
      let score: number;
      switch (criterion) {
        case 'usage':
          score = m.totalUsage;
          break;
        case 'success_rate':
          score = m.successRate * 100;
          break;
        case 'skill_diversity':
          score = m.skillsUsed;
          break;
        default:
          score = 0;
      }
      return { agentId: m.agentId, rank: i + 1, score };
    });
  }

  // Private helper methods

  private calculatePopularityScore(
    totalUsage: number,
    recentUsage: number,
    successRate: number,
    avgFeedbackScore: number
  ): number {
    // Weights for different factors
    const usageWeight = 0.3;
    const recencyWeight = 0.3;
    const successWeight = 0.25;
    const feedbackWeight = 0.15;

    // Normalize usage (log scale to handle varying magnitudes)
    const normalizedUsage = Math.min(1, Math.log10(totalUsage + 1) / 3); // Cap at 1000 uses

    // Normalize recent usage
    const normalizedRecent = Math.min(1, recentUsage / 10); // Cap at 10 recent uses

    // Success rate is already 0-1
    const normalizedSuccess = successRate;

    // Normalize feedback (-1 to 1) to (0 to 1)
    const normalizedFeedback = (avgFeedbackScore + 1) / 2;

    const score =
      usageWeight * normalizedUsage +
      recencyWeight * normalizedRecent +
      successWeight * normalizedSuccess +
      feedbackWeight * normalizedFeedback;

    return Math.round(score * 100);
  }

  private calculateFreshnessScore(lastUsed?: Date): number {
    if (!lastUsed) return 0;

    const daysSinceUse = (Date.now() - lastUsed.getTime()) / (24 * 60 * 60 * 1000);

    // Exponential decay with configurable half-life
    return Math.exp(-Math.LN2 * daysSinceUse / this.config.freshnessHalfLife);
  }

  private getTrendDateKey(date: Date, granularity: 'day' | 'week' | 'month'): string {
    const d = new Date(date);

    switch (granularity) {
      case 'day':
        d.setHours(0, 0, 0, 0);
        break;
      case 'week':
        // Start of week (Sunday)
        const day = d.getDay();
        d.setDate(d.getDate() - day);
        d.setHours(0, 0, 0, 0);
        break;
      case 'month':
        d.setDate(1);
        d.setHours(0, 0, 0, 0);
        break;
    }

    return d.toISOString();
  }
}

/**
 * Create a metrics tracker with default configuration
 */
export function createMetricsTracker(config?: MetricsConfig): MetricsTracker {
  return new MetricsTracker(config);
}
