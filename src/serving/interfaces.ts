/**
 * Interfaces for clean coupling between SkillBank and Serving Layer
 *
 * These interfaces provide:
 * - SkillStorageView: Read-only view for serving layer to access skills
 * - ServingEventBridge: Bidirectional event flow between SkillBank and Serving
 */

import type { Skill, SkillFilter } from '../types.js';
import type { ServingEvent, LoadoutState } from './types.js';

/**
 * Read-only view of skill storage for the serving layer
 * This interface provides only the methods needed for serving,
 * without exposing mutation operations.
 */
export interface SkillStorageView {
  /**
   * Get a skill by ID (optionally a specific version)
   */
  getSkill(id: string, version?: string): Promise<Skill | null>;

  /**
   * List skills matching a filter
   */
  listSkills(filter?: SkillFilter): Promise<Skill[]>;

  /**
   * Search skills by query
   */
  searchSkills(query: string): Promise<Skill[]>;
}

/**
 * Events that flow from SkillBank to Serving Layer
 */
export type SkillBankToServingEvent =
  | { type: 'skill:created'; skill: Skill }
  | { type: 'skill:updated'; skill: Skill; previousVersion: string }
  | { type: 'skill:deleted'; skillId: string }
  | { type: 'skill:deprecated'; skillId: string };

/**
 * Events that flow from Serving Layer to SkillBank.
 *
 * `skill:used`, `skill:feedback`, and `skill:requested` were removed when
 * skill-tree dropped its `SkillMetrics` model — usage tracking is now
 * external (e.g., cognitive-core's `playbook.evolution.*`). See
 * docs/SKILL_TREE_METRICS_DEPRECATION.md.
 */
export type ServingToSkillBankEvent =
  | { type: 'loadout:changed'; state: LoadoutState };

/**
 * Bidirectional event bridge between SkillBank and Serving Layer
 *
 * The serving layer registers to receive SkillBank events,
 * and the bridge forwards serving events back to SkillBank.
 */
export interface ServingEventBridge {
  /**
   * Register handler for SkillBank → Serving events
   */
  onSkillBankEvent(handler: (event: SkillBankToServingEvent) => void): () => void;

  /**
   * Emit event from Serving → SkillBank
   */
  emitToSkillBank(event: ServingToSkillBankEvent): void;

  /**
   * Cleanup and disconnect
   */
  disconnect(): void;
}

/**
 * Factory function type for creating serving layer components
 */
export interface ServingLayerFactory {
  /**
   * Create a SkillGraphServer wired to the SkillBank
   */
  createServer(): Promise<import('./graph-server.js').SkillGraphServer>;

  /**
   * Get the event bridge for this serving layer
   */
  getEventBridge(): ServingEventBridge;

  /**
   * Get the storage view
   */
  getStorageView(): SkillStorageView;
}

/**
 * Create a storage view from a full storage adapter
 * This wraps the storage to only expose read operations
 */
export function createStorageView(storage: {
  getSkill(id: string, version?: string): Promise<Skill | null>;
  listSkills(filter?: SkillFilter): Promise<Skill[]>;
  searchSkills(query: string): Promise<Skill[]>;
}): SkillStorageView {
  return {
    getSkill: storage.getSkill.bind(storage),
    listSkills: storage.listSkills.bind(storage),
    searchSkills: storage.searchSkills.bind(storage),
  };
}

/**
 * Create an event bridge
 */
export function createServingEventBridge(): {
  bridge: ServingEventBridge;
  emitFromSkillBank: (event: SkillBankToServingEvent) => void;
  onServingEvent: (handler: (event: ServingToSkillBankEvent) => void) => () => void;
} {
  const skillBankHandlers = new Set<(event: SkillBankToServingEvent) => void>();
  const servingHandlers = new Set<(event: ServingToSkillBankEvent) => void>();

  const bridge: ServingEventBridge = {
    onSkillBankEvent(handler) {
      skillBankHandlers.add(handler);
      return () => skillBankHandlers.delete(handler);
    },

    emitToSkillBank(event) {
      for (const handler of servingHandlers) {
        handler(event);
      }
    },

    disconnect() {
      skillBankHandlers.clear();
      servingHandlers.clear();
    },
  };

  return {
    bridge,
    emitFromSkillBank: (event) => {
      for (const handler of skillBankHandlers) {
        handler(event);
      }
    },
    onServingEvent: (handler) => {
      servingHandlers.add(handler);
      return () => servingHandlers.delete(handler);
    },
  };
}
