/**
 * Skill Validation Types
 */

import type { Skill } from '../types.js';

/**
 * Validation test case
 */
export interface ValidationTestCase {
  /** Test name/description */
  name: string;
  /** Input/scenario to test */
  input: string;
  /** Expected outcome (regex pattern or exact match) */
  expectedOutcome?: string;
  /** Whether the outcome should match or not match */
  shouldMatch?: boolean;
  /** Timeout in ms for the test */
  timeout?: number;
  /** Tags for categorizing tests */
  tags?: string[];
}

/**
 * Result of a single test case
 */
export interface TestCaseResult {
  /** Test case that was run */
  testCase: ValidationTestCase;
  /** Whether the test passed */
  passed: boolean;
  /** Actual output/result */
  actualOutput?: string;
  /** Error message if test failed */
  error?: string;
  /** Execution time in ms */
  executionTimeMs: number;
  /** When the test was run */
  timestamp: Date;
}

/**
 * Result of validating a skill
 */
export interface SkillValidationResult {
  /** Skill that was validated */
  skillId: string;
  /** Skill version */
  version: string;
  /** Overall validation status */
  status: 'passed' | 'failed' | 'partial' | 'skipped' | 'error';
  /** Individual test results */
  testResults: TestCaseResult[];
  /** Number of passed tests */
  passedCount: number;
  /** Number of failed tests */
  failedCount: number;
  /** Overall pass rate (0-1) */
  passRate: number;
  /** When validation was run */
  validatedAt: Date;
  /** Duration of validation in ms */
  durationMs: number;
  /** Warnings/suggestions */
  warnings: string[];
  /** Recommendation based on results */
  recommendation?: ValidationRecommendation;
}

/**
 * Validation recommendation
 */
export interface ValidationRecommendation {
  /** Action to take */
  action: 'none' | 'review' | 'update' | 'deprecate' | 'delete';
  /** Reason for recommendation */
  reason: string;
  /** Confidence in recommendation (0-1) */
  confidence: number;
}

/**
 * Validation schedule entry
 */
export interface ValidationSchedule {
  /** Skill ID */
  skillId: string;
  /** Validation frequency in days */
  frequencyDays: number;
  /** Last validation timestamp */
  lastValidated?: Date;
  /** Next scheduled validation */
  nextValidation: Date;
  /** Whether validation is enabled */
  enabled: boolean;
  /** Priority (lower = higher priority) */
  priority: number;
}

/**
 * Skill validator configuration
 */
export interface ValidatorConfig {
  /** Default timeout for tests in ms (default: 5000) */
  defaultTimeout?: number;
  /** Minimum pass rate to consider skill valid (default: 0.8) */
  minPassRate?: number;
  /** Days without use before suggesting deprecation (default: 90) */
  deprecationThresholdDays?: number;
  /** Minimum tests required for meaningful validation (default: 1) */
  minTests?: number;
  /** Enable automatic test generation (default: false) */
  autoGenerateTests?: boolean;
  /** Custom test runner function */
  testRunner?: TestRunner;
}

/**
 * Test runner function type
 */
export type TestRunner = (
  skill: Skill,
  testCase: ValidationTestCase
) => Promise<TestCaseResult>;

/**
 * Version compatibility check result
 */
export interface CompatibilityCheckResult {
  /** Skill ID */
  skillId: string;
  /** Version being checked */
  version: string;
  /** Whether version is compatible */
  isCompatible: boolean;
  /** Compatibility issues found */
  issues: CompatibilityIssue[];
  /** Suggested fixes */
  suggestions: string[];
}

/**
 * Compatibility issue
 */
export interface CompatibilityIssue {
  /** Issue type */
  type: 'breaking' | 'warning' | 'info';
  /** Field/area affected */
  field: string;
  /** Description of the issue */
  description: string;
  /** How to fix */
  fix?: string;
}

/**
 * Default validator configuration
 */
export const DEFAULT_VALIDATOR_CONFIG: Required<Omit<ValidatorConfig, 'testRunner'>> = {
  defaultTimeout: 5000,
  minPassRate: 0.8,
  deprecationThresholdDays: 90,
  minTests: 1,
  autoGenerateTests: false,
};
