/**
 * Loadout state persistence for CLI usage
 *
 * Serializes/deserializes LoadoutState (Map, Set, Date) to/from JSON on disk.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Skill } from '../types.js';
import type { LoadoutState, LoadoutSource } from './types.js';

const STATE_FILENAME = '.loadout-state.json';

interface SerializedState {
  available: Array<[string, Skill]>;
  expanded: string[];
  pending: string[];
  source: LoadoutSource;
  updatedAt: string;
}

/**
 * Load persisted loadout state from disk
 */
export function loadState(skillPath: string): LoadoutState | null {
  const filePath = path.join(skillPath, STATE_FILENAME);
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data: SerializedState = JSON.parse(raw);
    return {
      available: new Map(data.available),
      expanded: new Set(data.expanded),
      pending: new Set(data.pending),
      source: data.source,
      updatedAt: new Date(data.updatedAt),
    };
  } catch {
    return null;
  }
}

/**
 * Save loadout state to disk
 */
export function saveState(skillPath: string, state: LoadoutState): void {
  const filePath = path.join(skillPath, STATE_FILENAME);
  const data: SerializedState = {
    available: Array.from(state.available.entries()),
    expanded: Array.from(state.expanded),
    pending: Array.from(state.pending),
    source: state.source,
    updatedAt: state.updatedAt.toISOString(),
  };
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

/**
 * Delete persisted loadout state
 */
export function clearState(skillPath: string): boolean {
  const filePath = path.join(skillPath, STATE_FILENAME);
  try {
    fs.unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}
