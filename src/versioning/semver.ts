/**
 * Semantic versioning utilities
 */

/**
 * Parsed semantic version
 */
export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: string;
  build?: string;
}

/**
 * Version bump type
 */
export type BumpType = 'major' | 'minor' | 'patch' | 'prerelease';

/**
 * Parse a version string into components
 */
export function parseVersion(version: string): ParsedVersion {
  const match = version.match(
    /^(\d+)\.(\d+)\.(\d+)(?:-([a-zA-Z0-9.-]+))?(?:\+([a-zA-Z0-9.-]+))?$/
  );

  if (!match) {
    throw new Error(`Invalid version format: ${version}`);
  }

  return {
    major: parseInt(match[1], 10),
    minor: parseInt(match[2], 10),
    patch: parseInt(match[3], 10),
    prerelease: match[4],
    build: match[5],
  };
}

/**
 * Format a parsed version back to string
 */
export function formatVersion(parsed: ParsedVersion): string {
  let version = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  if (parsed.prerelease) {
    version += `-${parsed.prerelease}`;
  }
  if (parsed.build) {
    version += `+${parsed.build}`;
  }
  return version;
}

/**
 * Check if a version string is valid semver
 */
export function isValidVersion(version: string): boolean {
  try {
    parseVersion(version);
    return true;
  } catch {
    return false;
  }
}

/**
 * Compare two versions
 * Returns: -1 if a < b, 0 if a === b, 1 if a > b
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parsedA = parseVersion(a);
  const parsedB = parseVersion(b);

  // Compare major
  if (parsedA.major !== parsedB.major) {
    return parsedA.major < parsedB.major ? -1 : 1;
  }

  // Compare minor
  if (parsedA.minor !== parsedB.minor) {
    return parsedA.minor < parsedB.minor ? -1 : 1;
  }

  // Compare patch
  if (parsedA.patch !== parsedB.patch) {
    return parsedA.patch < parsedB.patch ? -1 : 1;
  }

  // Compare prerelease (no prerelease > prerelease)
  if (!parsedA.prerelease && parsedB.prerelease) return 1;
  if (parsedA.prerelease && !parsedB.prerelease) return -1;
  if (parsedA.prerelease && parsedB.prerelease) {
    return parsedA.prerelease < parsedB.prerelease ? -1 : parsedA.prerelease > parsedB.prerelease ? 1 : 0;
  }

  return 0;
}

/**
 * Bump a version
 */
export function bumpVersion(version: string, type: BumpType): string {
  const parsed = parseVersion(version);

  switch (type) {
    case 'major':
      return formatVersion({
        major: parsed.major + 1,
        minor: 0,
        patch: 0,
      });

    case 'minor':
      return formatVersion({
        major: parsed.major,
        minor: parsed.minor + 1,
        patch: 0,
      });

    case 'patch':
      return formatVersion({
        major: parsed.major,
        minor: parsed.minor,
        patch: parsed.patch + 1,
      });

    case 'prerelease':
      if (parsed.prerelease) {
        // Increment prerelease number if exists
        const match = parsed.prerelease.match(/^(.+?)(\d+)$/);
        if (match) {
          return formatVersion({
            ...parsed,
            prerelease: `${match[1]}${parseInt(match[2], 10) + 1}`,
          });
        }
        return formatVersion({
          ...parsed,
          prerelease: `${parsed.prerelease}.1`,
        });
      }
      // Add new prerelease
      return formatVersion({
        ...parsed,
        prerelease: 'alpha.1',
      });

    default:
      throw new Error(`Unknown bump type: ${type}`);
  }
}

/**
 * Check if version a satisfies version range b
 * Supports: exact, ^, ~, >=, >, <=, <, x ranges
 */
export function satisfiesRange(version: string, range: string): boolean {
  const parsed = parseVersion(version);

  // Exact match
  if (isValidVersion(range)) {
    return compareVersions(version, range) === 0;
  }

  // Caret range (^): allows changes that do not modify the left-most non-zero digit
  if (range.startsWith('^')) {
    const rangeVersion = parseVersion(range.slice(1));
    if (parsed.major !== rangeVersion.major) return false;
    if (rangeVersion.major === 0) {
      if (parsed.minor !== rangeVersion.minor) return false;
      if (rangeVersion.minor === 0) {
        return parsed.patch >= rangeVersion.patch;
      }
      return parsed.patch >= rangeVersion.patch;
    }
    return compareVersions(version, range.slice(1)) >= 0;
  }

  // Tilde range (~): allows patch-level changes
  if (range.startsWith('~')) {
    const rangeVersion = parseVersion(range.slice(1));
    return (
      parsed.major === rangeVersion.major &&
      parsed.minor === rangeVersion.minor &&
      parsed.patch >= rangeVersion.patch
    );
  }

  // Greater than or equal
  if (range.startsWith('>=')) {
    return compareVersions(version, range.slice(2)) >= 0;
  }

  // Greater than
  if (range.startsWith('>')) {
    return compareVersions(version, range.slice(1)) > 0;
  }

  // Less than or equal
  if (range.startsWith('<=')) {
    return compareVersions(version, range.slice(2)) <= 0;
  }

  // Less than
  if (range.startsWith('<')) {
    return compareVersions(version, range.slice(1)) < 0;
  }

  // X-range (e.g., 1.x, 1.2.x)
  if (range.includes('x') || range.includes('*')) {
    const parts = range.split('.');
    if (parts[0] === 'x' || parts[0] === '*') return true;
    if (parsed.major !== parseInt(parts[0], 10)) return false;
    if (parts[1] === 'x' || parts[1] === '*' || parts.length === 1) return true;
    if (parsed.minor !== parseInt(parts[1], 10)) return false;
    if (parts[2] === 'x' || parts[2] === '*' || parts.length === 2) return true;
    return parsed.patch === parseInt(parts[2], 10);
  }

  return false;
}

/**
 * Get the latest version from a list
 */
export function getLatestVersion(versions: string[]): string | null {
  if (versions.length === 0) return null;

  return versions.reduce((latest, current) => {
    return compareVersions(current, latest) > 0 ? current : latest;
  });
}

/**
 * Sort versions in ascending order
 */
export function sortVersions(versions: string[]): string[] {
  return [...versions].sort((a, b) => compareVersions(a, b));
}

/**
 * Determine bump type based on changes
 */
export function inferBumpType(changes: VersionChanges): BumpType {
  if (changes.breakingChanges && changes.breakingChanges.length > 0) {
    return 'major';
  }
  if (changes.newFeatures && changes.newFeatures.length > 0) {
    return 'minor';
  }
  return 'patch';
}

/**
 * Changes between versions
 */
export interface VersionChanges {
  /** Breaking changes that require major bump */
  breakingChanges?: string[];
  /** New features that require minor bump */
  newFeatures?: string[];
  /** Bug fixes and patches */
  bugFixes?: string[];
  /** Other changes */
  other?: string[];
}
