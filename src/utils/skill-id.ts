/**
 * Skill id safety guards.
 *
 * Skill ids can originate from untrusted sources (direct `saveSkill`, federation
 * `writeSkill`, materialization). They flow into `path.join(...)` on write paths,
 * so they must never be able to traverse out of their intended base directory.
 */

import path from 'path';

/**
 * Assert that a skill id is safe to use as a path segment.
 *
 * Namespaced ids containing `/` (e.g. `@team/foo`) are legitimate and pass;
 * the `..` / null-byte / absolute-path checks are what stop traversal.
 */
export function assertSafeSkillId(id: string): void {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error(`Invalid skill id: ${JSON.stringify(id)}`);
  }
  if (id.includes('..') || id.includes('\0') || path.isAbsolute(id)) {
    throw new Error(`Unsafe skill id: ${id}`);
  }
  // allow namespaced ids (letters, digits, . _ @ / -) including the leading `@`
  // used by scopes like `@team/foo`, but nothing that can traverse. Traversal is
  // blocked by the `..` / null-byte / absolute-path checks above, not by the
  // leading-char rule (a leading `/` is already caught by path.isAbsolute, and a
  // leading `.` is rejected here since `.` is not in the first character class).
  if (!/^[A-Za-z0-9@][A-Za-z0-9._@/-]*$/.test(id)) {
    throw new Error(`Unsafe skill id: ${id}`);
  }
}

/**
 * Assert that a resolved target path stays within a known base directory.
 * Stronger check to use when a base dir is available.
 */
export function assertWithinBase(baseDir: string, targetPath: string): void {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes base dir: ${targetPath}`);
  }
}
