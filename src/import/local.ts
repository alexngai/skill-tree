/**
 * Local SKILL.md importers.
 *
 * Bulk-import skills from the filesystem into a SkillBank — a single SKILL.md file or a
 * directory tree of OpenSkills-style `<skill-id>/SKILL.md` folders (e.g. a downloaded
 * skill pack, `.claude/skills/`, or any `skills/` directory). No network involved.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { Skill } from '../types.js';
import type { SkillBank } from '../skill-bank.js';
import { skillFromSkillMd, type SkillFromMdOptions } from './skill-from-md.js';

/** Matches the OpenSkills skill file (SKILL.md, case-insensitive; also skill.md). */
const SKILL_FILE_RE = /^skill\.md$/i;

/** Result of a local import operation. */
export interface LocalImportResult {
  imported: number;
  failed: number;
  skills: Skill[];
  errors: string[];
}

/**
 * A SKILL.md file found on disk.
 */
export interface FoundSkillMd {
  /** Absolute path to the SKILL.md file */
  filePath: string;
  /** Directory containing the SKILL.md file */
  directory: string;
  /** Id derived from the containing directory name */
  id: string;
}

/**
 * Recursively find SKILL.md files under a root directory.
 * Skips hidden directories (except the root itself) and `node_modules`.
 */
export async function findSkillMdFiles(
  root: string,
  maxDepth = 6,
): Promise<FoundSkillMd[]> {
  const found: FoundSkillMd[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }

    for (const entry of entries) {
      if (entry.isFile() && SKILL_FILE_RE.test(entry.name)) {
        found.push({
          filePath: path.join(dir, entry.name),
          directory: dir,
          id: path.basename(dir),
        });
      }
    }

    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        entry.name !== 'node_modules'
      ) {
        await walk(path.join(dir, entry.name), depth + 1);
      }
    }
  }

  await walk(root, 0);
  return found;
}

/**
 * Import a single SKILL.md file into a SkillBank.
 * The skill id defaults to the containing directory name (OpenSkills convention),
 * falling back to the frontmatter name.
 */
export async function importSkillMdFile(
  filePath: string,
  bank: SkillBank,
  options: SkillFromMdOptions = {},
): Promise<{ skill: Skill; warnings: string[] }> {
  const content = await fs.readFile(filePath, 'utf-8');
  const dirName = path.basename(path.dirname(filePath));
  const now = new Date();

  const { skill, warnings } = skillFromSkillMd(content, {
    source: { type: 'imported', location: filePath, importedAt: now },
    now,
    ...options,
    id: options.id ?? dirName,
  });

  await bank.saveSkill(skill);
  return { skill, warnings };
}

/**
 * Import all SKILL.md skills found under a directory into a SkillBank.
 * Duplicate ids are skipped (first occurrence wins) and recorded in `errors`.
 */
export async function importLocalSkillDir(
  dirPath: string,
  bank: SkillBank,
  options: SkillFromMdOptions = {},
): Promise<LocalImportResult> {
  const result: LocalImportResult = {
    imported: 0,
    failed: 0,
    skills: [],
    errors: [],
  };

  const files = await findSkillMdFiles(dirPath);
  const seen = new Set<string>();

  for (const file of files) {
    if (seen.has(file.id)) {
      result.errors.push(`Skipped duplicate id "${file.id}" at ${file.filePath}`);
      continue;
    }
    try {
      const { skill } = await importSkillMdFile(file.filePath, bank, {
        ...options,
        id: file.id,
      });
      seen.add(skill.id);
      result.imported++;
      result.skills.push(skill);
    } catch (err) {
      result.failed++;
      result.errors.push(`Failed to import ${file.filePath}: ${(err as Error).message}`);
    }
  }

  return result;
}
