/**
 * Tests for semantic versioning utilities
 */

import { describe, it, expect } from 'vitest';
import {
  parseVersion,
  formatVersion,
  isValidVersion,
  compareVersions,
  bumpVersion,
  satisfiesRange,
  getLatestVersion,
  sortVersions,
} from '../src/versioning/semver.js';

describe('Semver', () => {
  describe('parseVersion', () => {
    it('parses basic version', () => {
      const parsed = parseVersion('1.2.3');
      expect(parsed.major).toBe(1);
      expect(parsed.minor).toBe(2);
      expect(parsed.patch).toBe(3);
    });

    it('parses version with prerelease', () => {
      const parsed = parseVersion('1.2.3-alpha.1');
      expect(parsed.major).toBe(1);
      expect(parsed.minor).toBe(2);
      expect(parsed.patch).toBe(3);
      expect(parsed.prerelease).toBe('alpha.1');
    });

    it('parses version with build metadata', () => {
      const parsed = parseVersion('1.2.3+build.123');
      expect(parsed.major).toBe(1);
      expect(parsed.build).toBe('build.123');
    });

    it('throws on invalid version', () => {
      expect(() => parseVersion('invalid')).toThrow();
    });
  });

  describe('formatVersion', () => {
    it('formats basic version', () => {
      expect(formatVersion({ major: 1, minor: 2, patch: 3 })).toBe('1.2.3');
    });

    it('formats version with prerelease', () => {
      expect(formatVersion({ major: 1, minor: 2, patch: 3, prerelease: 'beta' })).toBe('1.2.3-beta');
    });
  });

  describe('isValidVersion', () => {
    it('returns true for valid versions', () => {
      expect(isValidVersion('1.0.0')).toBe(true);
      expect(isValidVersion('0.0.1')).toBe(true);
      expect(isValidVersion('10.20.30')).toBe(true);
      expect(isValidVersion('1.0.0-alpha')).toBe(true);
    });

    it('returns false for invalid versions', () => {
      expect(isValidVersion('1.0')).toBe(false);
      expect(isValidVersion('v1.0.0')).toBe(false);
      expect(isValidVersion('1.0.0.0')).toBe(false);
      expect(isValidVersion('invalid')).toBe(false);
    });
  });

  describe('compareVersions', () => {
    it('compares major versions', () => {
      expect(compareVersions('2.0.0', '1.0.0')).toBe(1);
      expect(compareVersions('1.0.0', '2.0.0')).toBe(-1);
    });

    it('compares minor versions', () => {
      expect(compareVersions('1.2.0', '1.1.0')).toBe(1);
      expect(compareVersions('1.1.0', '1.2.0')).toBe(-1);
    });

    it('compares patch versions', () => {
      expect(compareVersions('1.0.2', '1.0.1')).toBe(1);
      expect(compareVersions('1.0.1', '1.0.2')).toBe(-1);
    });

    it('returns 0 for equal versions', () => {
      expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    });

    it('prerelease is less than release', () => {
      expect(compareVersions('1.0.0', '1.0.0-alpha')).toBe(1);
      expect(compareVersions('1.0.0-alpha', '1.0.0')).toBe(-1);
    });
  });

  describe('bumpVersion', () => {
    it('bumps major version', () => {
      expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0');
    });

    it('bumps minor version', () => {
      expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0');
    });

    it('bumps patch version', () => {
      expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4');
    });

    it('adds prerelease', () => {
      expect(bumpVersion('1.2.3', 'prerelease')).toBe('1.2.3-alpha.1');
    });
  });

  describe('satisfiesRange', () => {
    it('satisfies exact version', () => {
      expect(satisfiesRange('1.2.3', '1.2.3')).toBe(true);
      expect(satisfiesRange('1.2.4', '1.2.3')).toBe(false);
    });

    it('satisfies caret range', () => {
      expect(satisfiesRange('1.2.5', '^1.2.3')).toBe(true);
      expect(satisfiesRange('1.9.0', '^1.2.3')).toBe(true);
      expect(satisfiesRange('2.0.0', '^1.2.3')).toBe(false);
    });

    it('satisfies tilde range', () => {
      expect(satisfiesRange('1.2.5', '~1.2.3')).toBe(true);
      expect(satisfiesRange('1.3.0', '~1.2.3')).toBe(false);
    });

    it('satisfies greater/less than', () => {
      expect(satisfiesRange('1.2.4', '>1.2.3')).toBe(true);
      expect(satisfiesRange('1.2.3', '>1.2.3')).toBe(false);
      expect(satisfiesRange('1.2.3', '>=1.2.3')).toBe(true);
      expect(satisfiesRange('1.2.2', '<1.2.3')).toBe(true);
    });

    it('satisfies x-range', () => {
      expect(satisfiesRange('1.2.3', '1.x')).toBe(true);
      expect(satisfiesRange('1.9.9', '1.x')).toBe(true);
      expect(satisfiesRange('2.0.0', '1.x')).toBe(false);
      expect(satisfiesRange('1.2.9', '1.2.x')).toBe(true);
    });
  });

  describe('getLatestVersion', () => {
    it('gets latest version', () => {
      expect(getLatestVersion(['1.0.0', '2.0.0', '1.5.0'])).toBe('2.0.0');
      expect(getLatestVersion(['0.1.0', '0.2.0', '0.1.5'])).toBe('0.2.0');
    });

    it('returns null for empty array', () => {
      expect(getLatestVersion([])).toBeNull();
    });
  });

  describe('sortVersions', () => {
    it('sorts versions ascending', () => {
      const sorted = sortVersions(['2.0.0', '1.0.0', '1.5.0', '0.1.0']);
      expect(sorted).toEqual(['0.1.0', '1.0.0', '1.5.0', '2.0.0']);
    });
  });
});
