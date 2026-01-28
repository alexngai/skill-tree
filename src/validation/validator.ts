/**
 * Skill Validator - Validates skills and suggests deprecations
 */

import type { Skill, StorageAdapter } from '../types.js';
import type {
  ValidatorConfig,
  ValidationTestCase,
  TestCaseResult,
  SkillValidationResult,
  ValidationRecommendation,
  ValidationSchedule,
  CompatibilityCheckResult,
  CompatibilityIssue,
  TestRunner,
} from './types.js';
import { DEFAULT_VALIDATOR_CONFIG } from './types.js';

/**
 * Main skill validator class
 */
export class SkillValidator {
  private config: Required<Omit<ValidatorConfig, 'testRunner'>> & { testRunner?: TestRunner };
  private storage?: StorageAdapter;
  private schedules: Map<string, ValidationSchedule> = new Map();
  private testRegistry: Map<string, ValidationTestCase[]> = new Map();

  constructor(config?: ValidatorConfig) {
    this.config = { ...DEFAULT_VALIDATOR_CONFIG, ...config };
  }

  /**
   * Set the storage adapter
   */
  setStorage(storage: StorageAdapter): void {
    this.storage = storage;
  }

  /**
   * Register test cases for a skill
   */
  registerTests(skillId: string, tests: ValidationTestCase[]): void {
    this.testRegistry.set(skillId, tests);
  }

  /**
   * Get registered tests for a skill
   */
  getTests(skillId: string): ValidationTestCase[] {
    return this.testRegistry.get(skillId) || [];
  }

  /**
   * Validate a skill
   */
  async validateSkill(skill: Skill, tests?: ValidationTestCase[]): Promise<SkillValidationResult> {
    const startTime = Date.now();
    const testCases = tests || this.testRegistry.get(skill.id) || [];
    const warnings: string[] = [];

    // Check if we have enough tests
    if (testCases.length < this.config.minTests) {
      if (this.config.autoGenerateTests) {
        const generated = this.generateTestsFromSkill(skill);
        testCases.push(...generated);
        warnings.push(`Auto-generated ${generated.length} test(s) from skill content`);
      } else {
        return {
          skillId: skill.id,
          version: skill.version,
          status: 'skipped',
          testResults: [],
          passedCount: 0,
          failedCount: 0,
          passRate: 0,
          validatedAt: new Date(),
          durationMs: Date.now() - startTime,
          warnings: [`Insufficient tests (${testCases.length}/${this.config.minTests} required)`],
        };
      }
    }

    // Run tests
    const testResults: TestCaseResult[] = [];
    for (const testCase of testCases) {
      const result = await this.runTest(skill, testCase);
      testResults.push(result);
    }

    // Calculate results
    const passedCount = testResults.filter((r) => r.passed).length;
    const failedCount = testResults.filter((r) => !r.passed).length;
    const passRate = testResults.length > 0 ? passedCount / testResults.length : 0;

    // Determine status
    let status: SkillValidationResult['status'];
    if (testResults.length === 0) {
      status = 'skipped';
    } else if (passRate >= this.config.minPassRate) {
      status = 'passed';
    } else if (passRate > 0) {
      status = 'partial';
    } else {
      status = 'failed';
    }

    // Generate recommendation
    const recommendation = this.generateRecommendation(skill, passRate, testResults);

    // Update schedule
    this.updateSchedule(skill.id, new Date());

    return {
      skillId: skill.id,
      version: skill.version,
      status,
      testResults,
      passedCount,
      failedCount,
      passRate,
      validatedAt: new Date(),
      durationMs: Date.now() - startTime,
      warnings,
      recommendation,
    };
  }

  /**
   * Validate all skills in storage
   */
  async validateAll(): Promise<Map<string, SkillValidationResult>> {
    if (!this.storage) {
      throw new Error('Storage not set. Call setStorage() first.');
    }

    const skills = await this.storage.listSkills({ status: ['active', 'experimental'] });
    const results = new Map<string, SkillValidationResult>();

    for (const skill of skills) {
      const result = await this.validateSkill(skill);
      results.set(skill.id, result);
    }

    return results;
  }

  /**
   * Get skills that need validation
   */
  async getSkillsNeedingValidation(): Promise<Skill[]> {
    if (!this.storage) {
      throw new Error('Storage not set. Call setStorage() first.');
    }

    const skills = await this.storage.listSkills({ status: ['active'] });
    const now = new Date();
    const needsValidation: Skill[] = [];

    for (const skill of skills) {
      const schedule = this.schedules.get(skill.id);
      if (!schedule || !schedule.enabled) {
        needsValidation.push(skill);
      } else if (schedule.nextValidation <= now) {
        needsValidation.push(skill);
      }
    }

    return needsValidation;
  }

  /**
   * Suggest deprecations based on validation results
   */
  async suggestDeprecations(): Promise<Array<{ skill: Skill; reason: string; confidence: number }>> {
    if (!this.storage) {
      throw new Error('Storage not set. Call setStorage() first.');
    }

    const skills = await this.storage.listSkills({ status: ['active'] });
    const suggestions: Array<{ skill: Skill; reason: string; confidence: number }> = [];

    for (const skill of skills) {
      // Check validation results
      const tests = this.testRegistry.get(skill.id);
      if (tests && tests.length > 0) {
        const result = await this.validateSkill(skill, tests);
        if (result.recommendation?.action === 'deprecate') {
          suggestions.push({
            skill,
            reason: result.recommendation.reason,
            confidence: result.recommendation.confidence,
          });
          continue;
        }
      }

      // Check for stale skills
      const daysSinceUpdate = (Date.now() - skill.updatedAt.getTime()) / (24 * 60 * 60 * 1000);
      if (daysSinceUpdate > this.config.deprecationThresholdDays) {
        const lastUsed = skill.metrics.lastUsed;
        const daysSinceUse = lastUsed
          ? (Date.now() - lastUsed.getTime()) / (24 * 60 * 60 * 1000)
          : daysSinceUpdate;

        if (daysSinceUse > this.config.deprecationThresholdDays) {
          suggestions.push({
            skill,
            reason: `Skill not used in ${Math.floor(daysSinceUse)} days`,
            confidence: Math.min(0.9, daysSinceUse / (this.config.deprecationThresholdDays * 2)),
          });
        }
      }

      // Check for low success rate
      if (skill.metrics.usageCount >= 5 && skill.metrics.successRate < 0.3) {
        suggestions.push({
          skill,
          reason: `Low success rate: ${(skill.metrics.successRate * 100).toFixed(1)}%`,
          confidence: 0.7,
        });
      }
    }

    // Sort by confidence (highest first)
    return suggestions.sort((a, b) => b.confidence - a.confidence);
  }

  /**
   * Check version compatibility
   */
  checkVersionCompatibility(
    skill: Skill,
    previousVersion?: Skill
  ): CompatibilityCheckResult {
    const issues: CompatibilityIssue[] = [];
    const suggestions: string[] = [];

    if (!previousVersion) {
      return {
        skillId: skill.id,
        version: skill.version,
        isCompatible: true,
        issues: [],
        suggestions: [],
      };
    }

    // Check for breaking changes in triggers
    const oldTriggers = new Set(previousVersion.triggerConditions.map((t) => t.value));
    const newTriggers = new Set(skill.triggerConditions.map((t) => t.value));

    for (const oldTrigger of oldTriggers) {
      if (!newTriggers.has(oldTrigger)) {
        issues.push({
          type: 'breaking',
          field: 'triggerConditions',
          description: `Removed trigger: "${oldTrigger}"`,
          fix: 'Consider keeping the old trigger or adding a migration path',
        });
      }
    }

    // Check for solution changes
    if (skill.solution !== previousVersion.solution) {
      const oldSolutionLength = previousVersion.solution.length;
      const newSolutionLength = skill.solution.length;
      const changePct = Math.abs(newSolutionLength - oldSolutionLength) / Math.max(oldSolutionLength, 1);

      if (changePct > 0.5) {
        issues.push({
          type: 'warning',
          field: 'solution',
          description: `Solution changed significantly (${(changePct * 100).toFixed(0)}% difference)`,
          fix: 'Update tests to reflect new solution',
        });
      }
    }

    // Check for problem redefinition
    if (skill.problem !== previousVersion.problem) {
      issues.push({
        type: 'warning',
        field: 'problem',
        description: 'Problem statement changed',
        fix: 'Ensure the skill still addresses the original use case',
      });
    }

    // Check version bump appropriateness
    const [oldMajor, oldMinor] = previousVersion.version.split('.').map(Number);
    const [newMajor, newMinor] = skill.version.split('.').map(Number);

    const hasBreakingChanges = issues.some((i) => i.type === 'breaking');
    if (hasBreakingChanges && newMajor <= oldMajor) {
      suggestions.push('Breaking changes detected - consider a major version bump');
    }

    const hasWarnings = issues.some((i) => i.type === 'warning');
    if (hasWarnings && newMinor <= oldMinor && newMajor === oldMajor) {
      suggestions.push('Significant changes detected - consider a minor version bump');
    }

    return {
      skillId: skill.id,
      version: skill.version,
      isCompatible: !hasBreakingChanges,
      issues,
      suggestions,
    };
  }

  /**
   * Set validation schedule for a skill
   */
  setSchedule(skillId: string, frequencyDays: number, priority: number = 5): void {
    const now = new Date();
    this.schedules.set(skillId, {
      skillId,
      frequencyDays,
      lastValidated: undefined,
      nextValidation: now,
      enabled: true,
      priority,
    });
  }

  /**
   * Get validation schedule for a skill
   */
  getSchedule(skillId: string): ValidationSchedule | undefined {
    return this.schedules.get(skillId);
  }

  /**
   * Disable validation schedule
   */
  disableSchedule(skillId: string): void {
    const schedule = this.schedules.get(skillId);
    if (schedule) {
      schedule.enabled = false;
    }
  }

  /**
   * Get all scheduled validations
   */
  getScheduledValidations(): ValidationSchedule[] {
    return Array.from(this.schedules.values())
      .filter((s) => s.enabled)
      .sort((a, b) => a.nextValidation.getTime() - b.nextValidation.getTime());
  }

  // Private methods

  /**
   * Run a single test case
   */
  private async runTest(skill: Skill, testCase: ValidationTestCase): Promise<TestCaseResult> {
    const startTime = Date.now();
    const timeout = testCase.timeout || this.config.defaultTimeout;

    try {
      // Use custom test runner if provided
      if (this.config.testRunner) {
        return await Promise.race([
          this.config.testRunner(skill, testCase),
          this.timeoutPromise<TestCaseResult>(timeout, testCase),
        ]);
      }

      // Default test runner: pattern matching
      const result = await Promise.race([
        this.defaultTestRunner(skill, testCase),
        this.timeoutPromise<TestCaseResult>(timeout, testCase),
      ]);

      return result;
    } catch (error) {
      return {
        testCase,
        passed: false,
        error: (error as Error).message,
        executionTimeMs: Date.now() - startTime,
        timestamp: new Date(),
      };
    }
  }

  /**
   * Default test runner using pattern matching
   */
  private async defaultTestRunner(skill: Skill, testCase: ValidationTestCase): Promise<TestCaseResult> {
    const startTime = Date.now();

    // Check if input matches trigger conditions
    const matchesTrigger = skill.triggerConditions.some((trigger) => {
      try {
        if (trigger.type === 'pattern' || trigger.type === 'error') {
          const regex = new RegExp(trigger.value, 'i');
          return regex.test(testCase.input);
        }
        return testCase.input.toLowerCase().includes(trigger.value.toLowerCase());
      } catch {
        return false;
      }
    });

    // Determine if test passed
    let passed: boolean;
    if (testCase.expectedOutcome) {
      try {
        const regex = new RegExp(testCase.expectedOutcome, 'i');
        const matches = regex.test(skill.solution) || regex.test(skill.problem);
        passed = testCase.shouldMatch !== false ? matches : !matches;
      } catch {
        passed = skill.solution.includes(testCase.expectedOutcome) ||
                 skill.problem.includes(testCase.expectedOutcome);
      }
    } else {
      // Just check if skill would trigger
      passed = matchesTrigger;
    }

    return {
      testCase,
      passed,
      actualOutput: matchesTrigger ? 'Skill triggered' : 'Skill did not trigger',
      executionTimeMs: Date.now() - startTime,
      timestamp: new Date(),
    };
  }

  /**
   * Create a timeout promise
   */
  private timeoutPromise<T>(ms: number, testCase: ValidationTestCase): Promise<T> {
    return new Promise((_, reject) => {
      setTimeout(() => {
        reject(new Error(`Test timed out after ${ms}ms: ${testCase.name}`));
      }, ms);
    });
  }

  /**
   * Generate tests from skill content
   */
  private generateTestsFromSkill(skill: Skill): ValidationTestCase[] {
    const tests: ValidationTestCase[] = [];

    // Generate tests from trigger conditions
    for (const trigger of skill.triggerConditions) {
      tests.push({
        name: `Trigger: ${trigger.type} - ${trigger.value.slice(0, 50)}`,
        input: trigger.value,
        expectedOutcome: trigger.value,
        shouldMatch: true,
        tags: ['auto-generated', 'trigger-test'],
      });
    }

    // Generate tests from examples
    for (const example of skill.examples) {
      if (example.before) {
        tests.push({
          name: `Example: ${example.scenario.slice(0, 50)}`,
          input: example.before,
          tags: ['auto-generated', 'example-test'],
        });
      }
    }

    return tests;
  }

  /**
   * Generate recommendation based on validation results
   */
  private generateRecommendation(
    skill: Skill,
    passRate: number,
    testResults: TestCaseResult[]
  ): ValidationRecommendation {
    // All tests pass
    if (passRate >= this.config.minPassRate) {
      return {
        action: 'none',
        reason: 'Skill is performing well',
        confidence: passRate,
      };
    }

    // Partial pass
    if (passRate > 0.5) {
      return {
        action: 'review',
        reason: `Pass rate (${(passRate * 100).toFixed(0)}%) below threshold (${this.config.minPassRate * 100}%)`,
        confidence: 1 - passRate,
      };
    }

    // Mostly failing
    if (passRate > 0) {
      return {
        action: 'update',
        reason: `Low pass rate: ${(passRate * 100).toFixed(0)}%`,
        confidence: 1 - passRate,
      };
    }

    // Complete failure
    return {
      action: 'deprecate',
      reason: 'All tests failed',
      confidence: 0.9,
    };
  }

  /**
   * Update validation schedule after running validation
   */
  private updateSchedule(skillId: string, validatedAt: Date): void {
    const schedule = this.schedules.get(skillId);
    if (schedule) {
      schedule.lastValidated = validatedAt;
      schedule.nextValidation = new Date(
        validatedAt.getTime() + schedule.frequencyDays * 24 * 60 * 60 * 1000
      );
    }
  }
}

/**
 * Create a skill validator
 */
export function createSkillValidator(config?: ValidatorConfig): SkillValidator {
  return new SkillValidator(config);
}
