/**
 * Built-in Loadout Profiles
 *
 * Pre-configured loadout criteria for common use cases.
 * These can be used directly or as templates for custom profiles.
 *
 * @packageDocumentation
 */

import type { LoadoutCriteria } from '../types.js';

/**
 * Code Review Profile
 *
 * Optimized for reviewing code quality, security, and best practices.
 * Focuses on skills related to code analysis, security patterns, and quality gates.
 */
export const codeReviewProfile: LoadoutCriteria = {
  tags: ['review', 'quality', 'security', 'best-practices'],
  taskDescription: 'review code for quality, security, and best practices',
  maxSkills: 6,
  priorityOrder: 'relevance',
};

/**
 * Implementation Profile
 *
 * Optimized for writing new code and features.
 * Focuses on TDD, coding standards, and development patterns.
 */
export const implementationProfile: LoadoutCriteria = {
  rootSkills: ['tdd-workflow', 'coding-standards'],
  includeDependencies: true,
  tags: ['development', 'testing', 'patterns'],
  maxSkills: 8,
  priorityOrder: 'relevance',
};

/**
 * Debugging Profile
 *
 * Optimized for diagnosing and fixing bugs.
 * Focuses on error analysis, logging, and debugging techniques.
 */
export const debuggingProfile: LoadoutCriteria = {
  taskDescription: 'diagnose and fix bugs, analyze errors, debug issues',
  tags: ['debugging', 'logging', 'error-handling', 'troubleshooting'],
  maxSkills: 5,
  priorityOrder: 'relevance',
};

/**
 * Security Profile
 *
 * Optimized for security-focused work.
 * Focuses on vulnerability detection, secure coding, and security reviews.
 */
export const securityProfile: LoadoutCriteria = {
  tags: ['security'],
  tagsAll: ['security'],
  taskDescription: 'security review, vulnerability detection, secure coding',
  maxSkills: 8,
  minSuccessRate: 0.7,
  priorityOrder: 'relevance',
};

/**
 * Testing Profile
 *
 * Optimized for writing and maintaining tests.
 * Focuses on test patterns, coverage, and test-driven development.
 */
export const testingProfile: LoadoutCriteria = {
  tags: ['testing', 'tdd', 'e2e', 'unit-test', 'integration-test'],
  taskDescription: 'write tests, improve coverage, test-driven development',
  maxSkills: 6,
  priorityOrder: 'relevance',
};

/**
 * Refactoring Profile
 *
 * Optimized for improving existing code.
 * Focuses on code quality, patterns, and safe refactoring techniques.
 */
export const refactoringProfile: LoadoutCriteria = {
  tags: ['refactoring', 'patterns', 'clean-code', 'quality'],
  taskDescription: 'refactor code, improve structure, apply design patterns',
  maxSkills: 6,
  priorityOrder: 'relevance',
};

/**
 * Documentation Profile
 *
 * Optimized for writing and maintaining documentation.
 * Focuses on technical writing, API docs, and code comments.
 */
export const documentationProfile: LoadoutCriteria = {
  tags: ['documentation', 'api-docs', 'comments', 'readme'],
  taskDescription: 'write documentation, API docs, technical guides',
  maxSkills: 4,
  priorityOrder: 'relevance',
};

/**
 * DevOps Profile
 *
 * Optimized for infrastructure and deployment work.
 * Focuses on CI/CD, Docker, Kubernetes, and cloud patterns.
 */
export const devopsProfile: LoadoutCriteria = {
  tags: ['devops', 'ci', 'docker', 'kubernetes', 'infrastructure', 'deployment'],
  taskDescription: 'CI/CD pipelines, containerization, infrastructure as code',
  maxSkills: 6,
  priorityOrder: 'relevance',
};

/**
 * All built-in profiles keyed by name
 */
export const builtInProfiles: Record<string, LoadoutCriteria> = {
  'code-review': codeReviewProfile,
  'implementation': implementationProfile,
  'debugging': debuggingProfile,
  'security': securityProfile,
  'testing': testingProfile,
  'refactoring': refactoringProfile,
  'documentation': documentationProfile,
  'devops': devopsProfile,
};

/**
 * Get a built-in profile by name
 */
export function getBuiltInProfile(name: string): LoadoutCriteria | undefined {
  return builtInProfiles[name];
}

/**
 * List all built-in profile names
 */
export function listBuiltInProfiles(): string[] {
  return Object.keys(builtInProfiles);
}
