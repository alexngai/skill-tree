/**
 * Metrics Storage Implementations
 */

import type { MetricsStorage, UsageEvent, FeedbackEvent } from './types.js';

/**
 * In-memory metrics storage (for testing and lightweight use)
 */
export class MemoryMetricsStorage implements MetricsStorage {
  private usageEvents: UsageEvent[] = [];
  private feedbackEvents: FeedbackEvent[] = [];

  async saveUsageEvent(event: UsageEvent): Promise<void> {
    this.usageEvents.push({ ...event });
  }

  async saveFeedbackEvent(event: FeedbackEvent): Promise<void> {
    this.feedbackEvents.push({ ...event });
  }

  async getUsageEvents(skillId: string, since?: Date): Promise<UsageEvent[]> {
    return this.usageEvents.filter(
      (e) =>
        e.skillId === skillId && (!since || e.timestamp >= since)
    );
  }

  async getFeedbackEvents(skillId: string, since?: Date): Promise<FeedbackEvent[]> {
    return this.feedbackEvents.filter(
      (e) =>
        e.skillId === skillId && (!since || e.timestamp >= since)
    );
  }

  async getAllUsageEvents(since?: Date): Promise<UsageEvent[]> {
    if (!since) return [...this.usageEvents];
    return this.usageEvents.filter((e) => e.timestamp >= since);
  }

  async getAllFeedbackEvents(since?: Date): Promise<FeedbackEvent[]> {
    if (!since) return [...this.feedbackEvents];
    return this.feedbackEvents.filter((e) => e.timestamp >= since);
  }

  async clearOldEvents(before: Date): Promise<number> {
    const usageBefore = this.usageEvents.length;
    const feedbackBefore = this.feedbackEvents.length;

    this.usageEvents = this.usageEvents.filter((e) => e.timestamp >= before);
    this.feedbackEvents = this.feedbackEvents.filter((e) => e.timestamp >= before);

    return (usageBefore - this.usageEvents.length) + (feedbackBefore - this.feedbackEvents.length);
  }

  /**
   * Clear all events (for testing)
   */
  clear(): void {
    this.usageEvents = [];
    this.feedbackEvents = [];
  }

  /**
   * Get event counts (for testing/debugging)
   */
  getCounts(): { usage: number; feedback: number } {
    return {
      usage: this.usageEvents.length,
      feedback: this.feedbackEvents.length,
    };
  }
}

/**
 * JSON file-based metrics storage
 */
export class FileMetricsStorage implements MetricsStorage {
  private usageEvents: UsageEvent[] = [];
  private feedbackEvents: FeedbackEvent[] = [];
  private filePath: string;
  private dirty = false;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async initialize(): Promise<void> {
    try {
      const fs = await import('fs');
      if (fs.existsSync(this.filePath)) {
        const data = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(data);
        this.usageEvents = (parsed.usageEvents || []).map((e: Record<string, unknown>) => ({
          ...e,
          timestamp: new Date(e.timestamp as string),
        }));
        this.feedbackEvents = (parsed.feedbackEvents || []).map((e: Record<string, unknown>) => ({
          ...e,
          timestamp: new Date(e.timestamp as string),
        }));
      }
    } catch {
      // File doesn't exist or is invalid, start fresh
      this.usageEvents = [];
      this.feedbackEvents = [];
    }
  }

  async save(): Promise<void> {
    if (!this.dirty) return;

    const fs = await import('fs');
    const path = await import('path');

    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const data = JSON.stringify({
      usageEvents: this.usageEvents,
      feedbackEvents: this.feedbackEvents,
    }, null, 2);

    fs.writeFileSync(this.filePath, data);
    this.dirty = false;
  }

  async saveUsageEvent(event: UsageEvent): Promise<void> {
    this.usageEvents.push({ ...event });
    this.dirty = true;
  }

  async saveFeedbackEvent(event: FeedbackEvent): Promise<void> {
    this.feedbackEvents.push({ ...event });
    this.dirty = true;
  }

  async getUsageEvents(skillId: string, since?: Date): Promise<UsageEvent[]> {
    return this.usageEvents.filter(
      (e) =>
        e.skillId === skillId && (!since || e.timestamp >= since)
    );
  }

  async getFeedbackEvents(skillId: string, since?: Date): Promise<FeedbackEvent[]> {
    return this.feedbackEvents.filter(
      (e) =>
        e.skillId === skillId && (!since || e.timestamp >= since)
    );
  }

  async getAllUsageEvents(since?: Date): Promise<UsageEvent[]> {
    if (!since) return [...this.usageEvents];
    return this.usageEvents.filter((e) => e.timestamp >= since);
  }

  async getAllFeedbackEvents(since?: Date): Promise<FeedbackEvent[]> {
    if (!since) return [...this.feedbackEvents];
    return this.feedbackEvents.filter((e) => e.timestamp >= since);
  }

  async clearOldEvents(before: Date): Promise<number> {
    const usageBefore = this.usageEvents.length;
    const feedbackBefore = this.feedbackEvents.length;

    this.usageEvents = this.usageEvents.filter((e) => e.timestamp >= before);
    this.feedbackEvents = this.feedbackEvents.filter((e) => e.timestamp >= before);

    const removed = (usageBefore - this.usageEvents.length) + (feedbackBefore - this.feedbackEvents.length);
    if (removed > 0) {
      this.dirty = true;
    }
    return removed;
  }
}
