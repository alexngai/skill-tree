/**
 * ProjectDetector - Analyzes project directories to infer skill requirements
 *
 * Detects:
 * - Project type (Node.js, Python, Rust, Go, Java)
 * - Frameworks (React, Express, FastAPI, etc.)
 * - Patterns (CI/CD, Docker, etc.)
 * - Package manager
 *
 * @packageDocumentation
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { ProjectContext, LoadoutCriteria } from './types.js';

/**
 * Framework detection patterns
 */
interface FrameworkPattern {
  /** Framework name */
  name: string;
  /** Package name to look for in dependencies */
  packageName: string;
  /** Tags to add when detected */
  tags: string[];
}

/**
 * Project type patterns
 */
interface ProjectTypePattern {
  /** Manifest file to check for */
  manifestFile: string;
  /** Project type name */
  type: string;
  /** Tags to add when detected */
  tags: string[];
  /** Package manager */
  packageManager?: string;
}

/**
 * Directory patterns
 */
interface DirectoryPattern {
  /** Pattern to check (file or directory) */
  pattern: string;
  /** Feature name */
  feature: string;
  /** Tags to add when detected */
  tags: string[];
}

/**
 * Detects project context from file system
 */
export class ProjectDetector {
  /** Cache for project context */
  private cache = new Map<string, ProjectContext>();

  /** Project type patterns */
  private static PROJECT_TYPES: ProjectTypePattern[] = [
    { manifestFile: 'package.json', type: 'nodejs', tags: ['nodejs', 'javascript'], packageManager: 'npm' },
    { manifestFile: 'pyproject.toml', type: 'python', tags: ['python'], packageManager: 'pip' },
    { manifestFile: 'requirements.txt', type: 'python', tags: ['python'], packageManager: 'pip' },
    { manifestFile: 'Cargo.toml', type: 'rust', tags: ['rust'], packageManager: 'cargo' },
    { manifestFile: 'go.mod', type: 'go', tags: ['go', 'golang'] },
    { manifestFile: 'pom.xml', type: 'java', tags: ['java', 'maven'], packageManager: 'maven' },
    { manifestFile: 'build.gradle', type: 'java', tags: ['java', 'gradle'], packageManager: 'gradle' },
    { manifestFile: 'build.gradle.kts', type: 'kotlin', tags: ['kotlin', 'gradle'], packageManager: 'gradle' },
  ];

  /** TypeScript detection */
  private static TYPESCRIPT_FILES = ['tsconfig.json', 'tsconfig.base.json'];

  /** Node.js framework patterns */
  private static NODE_FRAMEWORKS: FrameworkPattern[] = [
    { name: 'react', packageName: 'react', tags: ['react', 'frontend'] },
    { name: 'next', packageName: 'next', tags: ['nextjs', 'react', 'fullstack'] },
    { name: 'vue', packageName: 'vue', tags: ['vue', 'frontend'] },
    { name: 'nuxt', packageName: 'nuxt', tags: ['nuxt', 'vue', 'fullstack'] },
    { name: 'angular', packageName: '@angular/core', tags: ['angular', 'frontend'] },
    { name: 'svelte', packageName: 'svelte', tags: ['svelte', 'frontend'] },
    { name: 'express', packageName: 'express', tags: ['express', 'backend', 'api'] },
    { name: 'fastify', packageName: 'fastify', tags: ['fastify', 'backend', 'api'] },
    { name: 'nestjs', packageName: '@nestjs/core', tags: ['nestjs', 'backend', 'api'] },
    { name: 'hono', packageName: 'hono', tags: ['hono', 'backend', 'api'] },
    { name: 'prisma', packageName: '@prisma/client', tags: ['prisma', 'database', 'orm'] },
    { name: 'drizzle', packageName: 'drizzle-orm', tags: ['drizzle', 'database', 'orm'] },
    { name: 'typeorm', packageName: 'typeorm', tags: ['typeorm', 'database', 'orm'] },
    { name: 'jest', packageName: 'jest', tags: ['testing', 'jest'] },
    { name: 'vitest', packageName: 'vitest', tags: ['testing', 'vitest'] },
    { name: 'playwright', packageName: '@playwright/test', tags: ['testing', 'e2e', 'playwright'] },
    { name: 'cypress', packageName: 'cypress', tags: ['testing', 'e2e', 'cypress'] },
  ];

  /** Python framework patterns (from pyproject.toml or requirements.txt) */
  private static PYTHON_FRAMEWORKS: FrameworkPattern[] = [
    { name: 'fastapi', packageName: 'fastapi', tags: ['fastapi', 'backend', 'api'] },
    { name: 'django', packageName: 'django', tags: ['django', 'backend', 'fullstack'] },
    { name: 'flask', packageName: 'flask', tags: ['flask', 'backend', 'api'] },
    { name: 'sqlalchemy', packageName: 'sqlalchemy', tags: ['sqlalchemy', 'database', 'orm'] },
    { name: 'pytest', packageName: 'pytest', tags: ['testing', 'pytest'] },
    { name: 'pydantic', packageName: 'pydantic', tags: ['pydantic', 'validation'] },
  ];

  /** Directory patterns */
  private static DIRECTORY_PATTERNS: DirectoryPattern[] = [
    { pattern: '.github/workflows', feature: 'github-actions', tags: ['ci', 'github-actions'] },
    { pattern: '.gitlab-ci.yml', feature: 'gitlab-ci', tags: ['ci', 'gitlab'] },
    { pattern: 'Dockerfile', feature: 'docker', tags: ['docker', 'containers'] },
    { pattern: 'docker-compose.yml', feature: 'docker-compose', tags: ['docker', 'containers'] },
    { pattern: 'docker-compose.yaml', feature: 'docker-compose', tags: ['docker', 'containers'] },
    { pattern: 'terraform', feature: 'terraform', tags: ['terraform', 'infrastructure'] },
    { pattern: 'kubernetes', feature: 'kubernetes', tags: ['kubernetes', 'infrastructure'] },
    { pattern: 'k8s', feature: 'kubernetes', tags: ['kubernetes', 'infrastructure'] },
    { pattern: '.env.example', feature: 'env-config', tags: ['configuration'] },
    { pattern: 'prisma/schema.prisma', feature: 'prisma', tags: ['prisma', 'database'] },
  ];

  /**
   * Detect project context from a directory
   */
  async detectProjectContext(projectPath: string): Promise<ProjectContext> {
    // Check cache first
    const cached = this.cache.get(projectPath);
    if (cached) {
      return cached;
    }

    const context: ProjectContext = {
      type: 'unknown',
      frameworks: [],
      patterns: [],
      packageManager: undefined,
    };

    // Detect project type
    this.detectProjectType(projectPath, context);

    // Detect TypeScript
    if (this.hasTypeScript(projectPath)) {
      if (!context.patterns.includes('typescript')) {
        context.patterns.push('typescript');
      }
    }

    // Detect frameworks based on project type
    if (context.type === 'nodejs') {
      this.detectNodeFrameworks(projectPath, context);
    } else if (context.type === 'python') {
      this.detectPythonFrameworks(projectPath, context);
    }

    // Detect directory patterns
    this.detectDirectoryPatterns(projectPath, context);

    // Cache the result
    this.cache.set(projectPath, context);

    return context;
  }

  /**
   * Convert project context to loadout criteria
   */
  contextToCriteria(context: ProjectContext): LoadoutCriteria {
    const tags = new Set<string>();

    // Add project type tags
    if (context.type !== 'unknown') {
      tags.add(context.type);
    }

    // Add framework tags
    for (const framework of context.frameworks) {
      // Find framework pattern and add its tags
      const nodePattern = ProjectDetector.NODE_FRAMEWORKS.find(f => f.name === framework);
      if (nodePattern) {
        nodePattern.tags.forEach(t => tags.add(t));
      }
      const pythonPattern = ProjectDetector.PYTHON_FRAMEWORKS.find(f => f.name === framework);
      if (pythonPattern) {
        pythonPattern.tags.forEach(t => tags.add(t));
      }
    }

    // Add pattern tags
    for (const pattern of context.patterns) {
      const dirPattern = ProjectDetector.DIRECTORY_PATTERNS.find(p => p.feature === pattern);
      if (dirPattern) {
        dirPattern.tags.forEach(t => tags.add(t));
      }
      // Also add the pattern itself
      tags.add(pattern);
    }

    return {
      tags: Array.from(tags),
      priorityOrder: 'relevance',
    };
  }

  /**
   * Clear the detection cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  // ===========================================================================
  // Private detection methods
  // ===========================================================================

  /**
   * Detect project type from manifest files
   */
  private detectProjectType(projectPath: string, context: ProjectContext): void {
    for (const pattern of ProjectDetector.PROJECT_TYPES) {
      if (existsSync(join(projectPath, pattern.manifestFile))) {
        context.type = pattern.type;
        context.packageManager = pattern.packageManager;
        context.patterns.push(...pattern.tags);
        return;
      }
    }
  }

  /**
   * Check for TypeScript
   */
  private hasTypeScript(projectPath: string): boolean {
    return ProjectDetector.TYPESCRIPT_FILES.some(file =>
      existsSync(join(projectPath, file))
    );
  }

  /**
   * Detect Node.js frameworks from package.json
   */
  private detectNodeFrameworks(projectPath: string, context: ProjectContext): void {
    const packageJsonPath = join(projectPath, 'package.json');
    if (!existsSync(packageJsonPath)) return;

    try {
      const content = readFileSync(packageJsonPath, 'utf-8');
      const pkg = JSON.parse(content);
      const allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
      };

      for (const framework of ProjectDetector.NODE_FRAMEWORKS) {
        if (allDeps[framework.packageName]) {
          context.frameworks.push(framework.name);
        }
      }

      // Detect package manager from lock files
      if (existsSync(join(projectPath, 'pnpm-lock.yaml'))) {
        context.packageManager = 'pnpm';
      } else if (existsSync(join(projectPath, 'yarn.lock'))) {
        context.packageManager = 'yarn';
      } else if (existsSync(join(projectPath, 'bun.lockb'))) {
        context.packageManager = 'bun';
      }
    } catch {
      // Ignore parse errors
    }
  }

  /**
   * Detect Python frameworks from dependencies
   */
  private detectPythonFrameworks(projectPath: string, context: ProjectContext): void {
    // Check pyproject.toml
    const pyprojectPath = join(projectPath, 'pyproject.toml');
    if (existsSync(pyprojectPath)) {
      try {
        const content = readFileSync(pyprojectPath, 'utf-8');
        for (const framework of ProjectDetector.PYTHON_FRAMEWORKS) {
          if (content.includes(framework.packageName)) {
            context.frameworks.push(framework.name);
          }
        }
      } catch {
        // Ignore read errors
      }
    }

    // Check requirements.txt
    const requirementsPath = join(projectPath, 'requirements.txt');
    if (existsSync(requirementsPath)) {
      try {
        const content = readFileSync(requirementsPath, 'utf-8');
        for (const framework of ProjectDetector.PYTHON_FRAMEWORKS) {
          if (content.includes(framework.packageName)) {
            if (!context.frameworks.includes(framework.name)) {
              context.frameworks.push(framework.name);
            }
          }
        }
      } catch {
        // Ignore read errors
      }
    }
  }

  /**
   * Detect patterns from directory structure
   */
  private detectDirectoryPatterns(projectPath: string, context: ProjectContext): void {
    for (const pattern of ProjectDetector.DIRECTORY_PATTERNS) {
      if (existsSync(join(projectPath, pattern.pattern))) {
        if (!context.patterns.includes(pattern.feature)) {
          context.patterns.push(pattern.feature);
        }
      }
    }
  }
}
