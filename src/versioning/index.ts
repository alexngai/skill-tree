/**
 * Versioning module for semantic versioning and lineage tracking
 */

export {
  parseVersion,
  formatVersion,
  isValidVersion,
  compareVersions,
  bumpVersion,
  satisfiesRange,
  getLatestVersion,
  sortVersions,
  inferBumpType,
  type ParsedVersion,
  type BumpType,
  type VersionChanges,
} from './semver.js';

export {
  LineageTracker,
  type NewVersionOptions,
  type ForkOptions,
  type RollbackOptions,
  type LineageTree,
  type VersionDiff,
  type SkillDiffChanges,
} from './lineage.js';

export {
  SkillMerger,
  createSkillMerger,
  type MergeStrategy,
  type MergeConfig,
  type MergeConflict,
  type ConflictResolution,
  type MergePreview,
  type MergeResult,
  type MergeSuggestion,
} from './merge.js';
