/**
 * Telemetry collector for progressive disclosure evaluation.
 *
 * Subscribes to SkillGraphServer events and accumulates a
 * DisclosureTrace recording every expand, collapse, and browse
 * action with token counts.
 */

import type { ServingEvent, ServingEventHandler } from './types.js';
import type { SkillGraphServer } from './graph-server.js';

export interface DisclosureEvent {
  timestamp: number;
  action: 'expand' | 'collapse' | 'browse_catalog' | 'search' | 'loadout_changed';
  skillId?: string;
  category?: string[];
  tokensBefore: number;
  tokensAfter: number;
}

export interface DisclosureTrace {
  sessionId: string;
  taskId: string;
  strategyId: string;
  events: DisclosureEvent[];
  startedAt: number;
  finishedAt?: number;
  finalState: {
    expanded: string[];
    collapsed: string[];
    neverTouched: string[];
  };
}

export class TelemetryCollector {
  private events: DisclosureEvent[] = [];
  private unsubscribe: (() => void) | null = null;
  private startedAt: number;

  constructor(
    private server: SkillGraphServer,
    private sessionId: string,
    private taskId: string,
    private strategyId: string,
  ) {
    this.startedAt = Date.now();
  }

  start(): void {
    const handler: ServingEventHandler = (event: ServingEvent) => {
      const tokensBefore = this.server.estimateTokens();

      const entry: DisclosureEvent = {
        timestamp: Date.now(),
        action: this.mapEventAction(event),
        tokensBefore,
        tokensAfter: tokensBefore,
      };

      if (event.type === 'skill:expanded' || event.type === 'skill:collapsed') {
        entry.skillId = event.skillId;
      }
      if (event.type === 'catalog:browsed') {
        entry.category = event.path;
      }
      if (event.type === 'catalog:added') {
        entry.skillId = event.skillId;
      }

      entry.tokensAfter = this.server.estimateTokens();
      this.events.push(entry);
    };

    this.unsubscribe = this.server.on(handler);
  }

  stop(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  getTrace(): DisclosureTrace {
    const state = this.server.getState();
    const allIds = Array.from(state.available.keys());
    const expandedIds = Array.from(state.expanded);
    const touchedIds = new Set(
      this.events
        .filter(e => e.skillId)
        .map(e => e.skillId!),
    );

    const collapsed = allIds.filter(id => !state.expanded.has(id) && touchedIds.has(id));
    const neverTouched = allIds.filter(id => !touchedIds.has(id) && !state.expanded.has(id));

    return {
      sessionId: this.sessionId,
      taskId: this.taskId,
      strategyId: this.strategyId,
      events: [...this.events],
      startedAt: this.startedAt,
      finishedAt: Date.now(),
      finalState: {
        expanded: expandedIds,
        collapsed,
        neverTouched,
      },
    };
  }

  getExpandedSkillIds(): string[] {
    return this.events
      .filter(e => e.action === 'expand' && e.skillId)
      .map(e => e.skillId!);
  }

  getEventCount(): number {
    return this.events.length;
  }

  private mapEventAction(event: ServingEvent): DisclosureEvent['action'] {
    switch (event.type) {
      case 'skill:expanded': return 'expand';
      case 'skill:collapsed': return 'collapse';
      case 'catalog:browsed': return 'browse_catalog';
      case 'catalog:added': return 'expand';
      case 'loadout:changed': return 'loadout_changed';
      default: return 'loadout_changed';
    }
  }
}

/**
 * Compute decision quality metrics from a disclosure trace.
 */
export function computeDecisionMetrics(
  trace: DisclosureTrace,
  oracleSkillIds: string[],
): DecisionMetrics {
  const expanded = new Set(trace.finalState.expanded);
  const oracleSet = new Set(oracleSkillIds);

  const expandedArr = Array.from(expanded);
  const oracleArr = Array.from(oracleSet);
  const truePositives = expandedArr.filter(id => oracleSet.has(id)).length;
  const falsePositives = expandedArr.filter(id => !oracleSet.has(id)).length;
  const falseNegatives = oracleArr.filter(id => !expanded.has(id)).length;

  const precision = expanded.size > 0 ? truePositives / expanded.size : 1;
  const recall = oracleSet.size > 0 ? truePositives / oracleSet.size : 1;
  const f1 = precision + recall > 0
    ? 2 * precision * recall / (precision + recall)
    : 0;

  const allSkills = new Set([
    ...trace.finalState.expanded,
    ...trace.finalState.collapsed,
    ...trace.finalState.neverTouched,
  ]);
  const distractorsExpanded = falsePositives;
  const distractorAvoidance = expanded.size > 0
    ? 1 - distractorsExpanded / expanded.size
    : 1;

  return {
    expandPrecision: precision,
    expandRecall: recall,
    expandF1: f1,
    distractorAvoidance,
    overExpansionRate: expanded.size > 0 ? falsePositives / expanded.size : 0,
    underExpansionRate: oracleSet.size > 0 ? falseNegatives / oracleSet.size : 0,
    totalExpanded: expanded.size,
    totalAvailable: allSkills.size,
    expandEvents: trace.events.filter(e => e.action === 'expand').length,
    collapseEvents: trace.events.filter(e => e.action === 'collapse').length,
  };
}

export interface DecisionMetrics {
  expandPrecision: number;
  expandRecall: number;
  expandF1: number;
  distractorAvoidance: number;
  overExpansionRate: number;
  underExpansionRate: number;
  totalExpanded: number;
  totalAvailable: number;
  expandEvents: number;
  collapseEvents: number;
}
