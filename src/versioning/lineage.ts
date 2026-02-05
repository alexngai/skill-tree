/**
 * Skill lineage tracking
 * Tracks the evolution and relationships between skills
 */

import type {
  Skill,
  SkillVersion,
  SkillLineage,
  SkillFork,
  StorageAdapter,
} from '../types.js';
import { hasForkSupport } from '../types.js';
import {
  bumpVersion,
  compareVersions,
  getLatestVersion,
  inferBumpType,
  type BumpType,
  type VersionChanges,
} from './semver.js';

/**
 * Options for creating a new version
 */
export interface NewVersionOptions {
  /** Type of version bump (auto-inferred if not provided) */
  bumpType?: BumpType;
  /** Changelog entry for this version */
  changelog?: string;
  /** Changes for auto-inferring bump type */
  changes?: VersionChanges;
}

/**
 * Options for rolling back a skill
 */
export interface RollbackOptions {
  /** Why the rollback is being performed */
  reason?: string;
  /** Custom changelog entry (auto-generated if not provided) */
  changelog?: string;
}

/**
 * Options for forking a skill
 */
export interface ForkOptions {
  /** New skill ID for the fork */
  newId: string;
  /** New name for the forked skill */
  newName?: string;
  /** Reason for forking */
  reason: string;
  /** Version to fork from (defaults to latest) */
  fromVersion?: string;
}

/**
 * Lineage tracker for managing skill versions and forks
 */
export class LineageTracker {
  constructor(private storage: StorageAdapter) {}

  /**
   * Create a new version of a skill
   */
  async createVersion(
    skillId: string,
    updates: Partial<Skill>,
    options: NewVersionOptions = {}
  ): Promise<Skill> {
    // Get current skill
    const currentSkill = await this.storage.getSkill(skillId);
    if (!currentSkill) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    // Determine new version
    const bumpType = options.bumpType || inferBumpType(options.changes || {});
    const newVersion = bumpVersion(currentSkill.version, bumpType);

    // Create updated skill
    const updatedSkill: Skill = {
      ...currentSkill,
      ...updates,
      id: skillId,
      version: newVersion,
      parentVersion: currentSkill.version,
      updatedAt: new Date(),
    };

    // Save the new version
    await this.storage.saveSkill(updatedSkill);

    return updatedSkill;
  }

  /**
   * Fork a skill to create a new, related skill
   */
  async forkSkill(skillId: string, options: ForkOptions): Promise<Skill> {
    // Get source skill
    const sourceSkill = await this.storage.getSkill(skillId, options.fromVersion);
    if (!sourceSkill) {
      throw new Error(`Skill not found: ${skillId}${options.fromVersion ? `@${options.fromVersion}` : ''}`);
    }

    // Create forked skill
    const forkedSkill: Skill = {
      ...sourceSkill,
      id: options.newId,
      name: options.newName || `${sourceSkill.name}-fork`,
      version: '1.0.0',
      parentVersion: undefined,
      derivedFrom: [skillId],
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'draft',
      metrics: {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
      source: {
        type: 'composed',
        importedAt: new Date(),
      },
    };

    // Save forked skill
    await this.storage.saveSkill(forkedSkill);

    // Record the fork in the source skill's lineage
    const fork: SkillFork = {
      forkedSkillId: options.newId,
      fromVersion: sourceSkill.version,
      reason: options.reason,
      forkedAt: new Date(),
    };

    if (hasForkSupport(this.storage)) {
      await this.storage.recordFork(skillId, fork);
    }

    // Always persist fork reference on the source skill itself
    // This ensures fork tracking works regardless of storage backend
    const existingForks = sourceSkill.forks || [];
    if (!existingForks.includes(options.newId)) {
      sourceSkill.forks = [...existingForks, options.newId];
      await this.storage.saveSkill(sourceSkill);
    }

    return forkedSkill;
  }

  /**
   * Merge changes from one skill into another
   */
  async mergeSkill(
    targetId: string,
    sourceId: string,
    options: {
      /** Fields to merge */
      fields?: (keyof Skill)[];
      /** Strategy for conflicts */
      conflictStrategy?: 'source' | 'target' | 'combine';
      /** Changelog entry */
      changelog?: string;
    } = {}
  ): Promise<Skill> {
    const targetSkill = await this.storage.getSkill(targetId);
    const sourceSkill = await this.storage.getSkill(sourceId);

    if (!targetSkill) throw new Error(`Target skill not found: ${targetId}`);
    if (!sourceSkill) throw new Error(`Source skill not found: ${sourceId}`);

    const fields = options.fields || [
      'solution',
      'triggerConditions',
      'examples',
      'notes',
    ];
    const strategy = options.conflictStrategy || 'combine';

    // Build merged updates
    const updates: Partial<Skill> = {};

    for (const field of fields) {
      if (field === 'triggerConditions') {
        updates.triggerConditions = this.mergeTriggerConditions(
          targetSkill.triggerConditions,
          sourceSkill.triggerConditions
        );
      } else if (field === 'examples') {
        updates.examples = this.mergeExamples(
          targetSkill.examples,
          sourceSkill.examples
        );
      } else if (field === 'tags') {
        updates.tags = [...new Set([...targetSkill.tags, ...sourceSkill.tags])];
      } else if (field === 'solution' || field === 'notes') {
        updates[field] = this.mergeText(
          targetSkill[field] || '',
          sourceSkill[field] || '',
          strategy
        );
      }
    }

    // Track derivation
    updates.derivedFrom = [
      ...(targetSkill.derivedFrom || []),
      sourceId,
    ].filter((id, i, arr) => arr.indexOf(id) === i);

    // Create new version with merged content
    return this.createVersion(targetId, updates, {
      bumpType: 'minor',
      changelog: options.changelog || `Merged from ${sourceId}`,
      changes: { newFeatures: [`Merged content from ${sourceId}`] },
    });
  }

  /**
   * Get the full lineage tree for a skill
   */
  async getLineageTree(skillId: string): Promise<LineageTree | null> {
    const lineage = await this.storage.getLineage(skillId);
    if (!lineage) return null;

    const tree: LineageTree = {
      skillId,
      versions: lineage.versions,
      forks: [],
      ancestors: [],
    };

    // Get fork information
    for (const fork of lineage.forks) {
      const forkedSkill = await this.storage.getSkill(fork.forkedSkillId);
      if (forkedSkill) {
        tree.forks.push({
          skill: forkedSkill,
          fork,
        });
      }
    }

    // Get ancestor information (skills this was derived from)
    const currentSkill = await this.storage.getSkill(skillId);
    if (currentSkill?.derivedFrom) {
      for (const ancestorId of currentSkill.derivedFrom) {
        const ancestor = await this.storage.getSkill(ancestorId);
        if (ancestor) {
          tree.ancestors.push(ancestor);
        }
      }
    }

    return tree;
  }

  /**
   * Rollback a skill to a previous version.
   * Creates a new version (patch bump) with the content of the target version.
   * The rollback is recorded in the skill's notes for auditability.
   */
  async rollback(
    skillId: string,
    toVersion: string,
    options?: RollbackOptions
  ): Promise<Skill> {
    const targetSkill = await this.storage.getSkill(skillId, toVersion);
    if (!targetSkill) {
      throw new Error(`Version not found: ${skillId}@${toVersion}`);
    }

    const currentSkill = await this.storage.getSkill(skillId);
    if (!currentSkill) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    // Create new version that's a copy of the old version
    const newVersion = bumpVersion(currentSkill.version, 'patch');

    // Build rollback changelog entry
    const rollbackReason = options?.reason || 'No reason specified';
    const changelogEntry =
      options?.changelog ||
      `Rollback from ${currentSkill.version} to ${toVersion}: ${rollbackReason}`;

    // Append rollback note to existing notes for auditability
    const rollbackNote = `[rollback] ${currentSkill.version} → ${toVersion} (${rollbackReason})`;
    const notes = targetSkill.notes
      ? `${targetSkill.notes}\n${rollbackNote}`
      : rollbackNote;

    const rolledBackSkill: Skill = {
      ...targetSkill,
      version: newVersion,
      parentVersion: currentSkill.version,
      notes,
      updatedAt: new Date(),
    };

    await this.storage.saveSkill(rolledBackSkill);
    return rolledBackSkill;
  }

  /**
   * Compare two versions of a skill
   */
  async compareVersions(
    skillId: string,
    versionA: string,
    versionB: string
  ): Promise<VersionDiff> {
    const skillA = await this.storage.getSkill(skillId, versionA);
    const skillB = await this.storage.getSkill(skillId, versionB);

    if (!skillA) throw new Error(`Version not found: ${skillId}@${versionA}`);
    if (!skillB) throw new Error(`Version not found: ${skillId}@${versionB}`);

    return {
      versionA,
      versionB,
      changes: this.diffSkills(skillA, skillB),
    };
  }

  /**
   * Get suggested next version based on changes
   */
  async suggestNextVersion(skillId: string, changes: VersionChanges): Promise<string> {
    const skill = await this.storage.getSkill(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);

    const bumpType = inferBumpType(changes);
    return bumpVersion(skill.version, bumpType);
  }

  // ==========================================================================
  // Private helpers
  // ==========================================================================

  private mergeTriggerConditions(
    target: Skill['triggerConditions'],
    source: Skill['triggerConditions']
  ): Skill['triggerConditions'] {
    const seen = new Set(target.map((t) => `${t.type}:${t.value}`));
    const merged = [...target];

    for (const trigger of source) {
      const key = `${trigger.type}:${trigger.value}`;
      if (!seen.has(key)) {
        merged.push(trigger);
        seen.add(key);
      }
    }

    return merged;
  }

  private mergeExamples(
    target: Skill['examples'],
    source: Skill['examples']
  ): Skill['examples'] {
    const seen = new Set(target.map((e) => e.scenario));
    const merged = [...target];

    for (const example of source) {
      if (!seen.has(example.scenario)) {
        merged.push(example);
        seen.add(example.scenario);
      }
    }

    return merged;
  }

  private mergeText(
    target: string,
    source: string,
    strategy: 'source' | 'target' | 'combine'
  ): string {
    switch (strategy) {
      case 'source':
        return source;
      case 'target':
        return target;
      case 'combine':
        if (!target) return source;
        if (!source) return target;
        return `${target}\n\n---\n\n${source}`;
    }
  }

  private diffSkills(skillA: Skill, skillB: Skill): SkillDiffChanges {
    const changes: SkillDiffChanges = {
      modified: [],
      added: [],
      removed: [],
    };

    // Compare text fields
    const textFields: (keyof Skill)[] = [
      'name',
      'description',
      'problem',
      'solution',
      'verification',
      'notes',
    ];

    for (const field of textFields) {
      const valueA = skillA[field];
      const valueB = skillB[field];
      if (valueA !== valueB) {
        changes.modified.push({
          field,
          oldValue: valueA as string,
          newValue: valueB as string,
        });
      }
    }

    // Compare trigger conditions
    const triggersA = new Set(skillA.triggerConditions.map((t) => `${t.type}:${t.value}`));
    const triggersB = new Set(skillB.triggerConditions.map((t) => `${t.type}:${t.value}`));

    for (const trigger of triggersB) {
      if (!triggersA.has(trigger)) {
        changes.added.push({ type: 'triggerCondition', value: trigger });
      }
    }
    for (const trigger of triggersA) {
      if (!triggersB.has(trigger)) {
        changes.removed.push({ type: 'triggerCondition', value: trigger });
      }
    }

    // Compare tags
    const tagsA = new Set(skillA.tags);
    const tagsB = new Set(skillB.tags);

    for (const tag of tagsB) {
      if (!tagsA.has(tag)) {
        changes.added.push({ type: 'tag', value: tag });
      }
    }
    for (const tag of tagsA) {
      if (!tagsB.has(tag)) {
        changes.removed.push({ type: 'tag', value: tag });
      }
    }

    return changes;
  }
}

/**
 * Full lineage tree for a skill
 */
export interface LineageTree {
  skillId: string;
  versions: SkillVersion[];
  forks: Array<{
    skill: Skill;
    fork: SkillFork;
  }>;
  ancestors: Skill[];
}

/**
 * Diff between two versions
 */
export interface VersionDiff {
  versionA: string;
  versionB: string;
  changes: SkillDiffChanges;
}

/**
 * Detailed changes between skills
 */
export interface SkillDiffChanges {
  modified: Array<{
    field: string;
    oldValue: string;
    newValue: string;
  }>;
  added: Array<{
    type: string;
    value: string;
  }>;
  removed: Array<{
    type: string;
    value: string;
  }>;
}
