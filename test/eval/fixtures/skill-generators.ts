/**
 * Synthetic skill generation for evaluation benchmarks.
 * Produces realistic skill banks at varying scales.
 */

import type { Skill } from '../../../src/types.js';

const DOMAINS = [
  { tag: 'python', topics: ['debugging', 'testing', 'data-processing', 'async', 'packaging', 'typing', 'web-scraping', 'cli'] },
  { tag: 'typescript', topics: ['testing', 'type-safety', 'build-config', 'monorepo', 'react', 'node', 'bundling', 'linting'] },
  { tag: 'security', topics: ['auth', 'secrets', 'xss', 'sql-injection', 'csrf', 'dependency-audit', 'encryption', 'cors'] },
  { tag: 'devops', topics: ['docker', 'kubernetes', 'ci-cd', 'monitoring', 'terraform', 'nginx', 'logging', 'dns'] },
  { tag: 'git', topics: ['branching', 'rebasing', 'bisect', 'hooks', 'cherry-pick', 'submodules', 'lfs', 'worktrees'] },
  { tag: 'testing', topics: ['unit', 'integration', 'e2e', 'mocking', 'fixtures', 'coverage', 'snapshot', 'property-based'] },
  { tag: 'database', topics: ['postgresql', 'migrations', 'indexing', 'query-optimization', 'transactions', 'replication', 'backup', 'redis'] },
  { tag: 'api', topics: ['rest', 'graphql', 'grpc', 'openapi', 'rate-limiting', 'versioning', 'pagination', 'webhooks'] },
  { tag: 'performance', topics: ['profiling', 'caching', 'lazy-loading', 'bundling', 'memory-leaks', 'concurrency', 'compression', 'cdn'] },
  { tag: 'documentation', topics: ['readme', 'api-docs', 'changelogs', 'architecture-decisions', 'runbooks', 'onboarding', 'diagrams', 'style-guides'] },
];

const INSTRUCTION_PARAGRAPHS = [
  'Identify the root cause by examining error logs and stack traces. Check recent changes that may have introduced the regression.',
  'Apply the fix incrementally, testing each change in isolation before combining them. Use feature flags if the change is risky.',
  'Write automated tests that cover the fixed behavior. Include both positive and negative test cases to prevent regressions.',
  'Document the solution in the project wiki or ADR. Include the context, decision, and consequences for future reference.',
  'Review the change with at least one team member. Focus on edge cases and potential side effects in adjacent systems.',
  'Deploy the change to staging first. Monitor error rates and performance metrics for at least 30 minutes before promoting to production.',
  'Set up alerts for the specific failure mode. Use structured logging to make future debugging faster.',
  'Consider whether this pattern recurs elsewhere in the codebase. If so, create a shared utility or abstraction to prevent duplication.',
];

function pickRandom<T>(arr: T[], count: number): T[] {
  const shuffled = [...arr].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count);
}

function generateInstructions(paragraphCount: number): string {
  const paragraphs = pickRandom(INSTRUCTION_PARAGRAPHS, paragraphCount);
  return paragraphs.join('\n\n');
}

export function generateSkill(domain: string, topic: string, index: number): Skill {
  const id = `${domain}-${topic}-${index}`;
  const name = `${capitalize(domain)} ${capitalize(topic)} Guide ${index}`;
  const description = `Best practices for ${topic} in ${domain} projects. Covers common patterns, pitfalls, and verification steps.`;
  const paragraphCount = 2 + (index % 5); // 2-6 paragraphs, varying size
  const instructions = generateInstructions(paragraphCount);
  const secondaryTag = DOMAINS[(DOMAINS.findIndex(d => d.tag === domain) + 1) % DOMAINS.length].tag;

  return {
    id,
    name,
    version: '1.0.0',
    description,
    instructions,
    author: 'eval-generator',
    tags: [domain, topic, secondaryTag],
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    status: 'active',
    serving: {
      tokenEstimate: Math.ceil((name.length + description.length + instructions.length) / 4),
    },
  };
}

/**
 * Generate a skill bank of a given size with realistic distribution across domains.
 * Returns skills deterministically for a given size (seeded by index).
 */
export function generateSkillBank(size: number): Skill[] {
  const skills: Skill[] = [];
  let idx = 0;

  while (skills.length < size) {
    for (const domain of DOMAINS) {
      for (const topic of domain.topics) {
        if (skills.length >= size) break;
        skills.push(generateSkill(domain.tag, topic, idx));
      }
      if (skills.length >= size) break;
    }
    idx++;
  }

  return skills;
}

/**
 * Generate a specific set of "target" skills that benchmarks will search for,
 * plus N distractor skills that should NOT match.
 */
export function generateTargetAndDistractors(
  targetCount: number,
  distractorCount: number,
): { targets: Skill[]; distractors: Skill[] } {
  const targets: Skill[] = [];
  const distractors: Skill[] = [];

  // Targets: well-defined, specific skills
  const targetSpecs = [
    { domain: 'python', topic: 'debugging', desc: 'Step-by-step Python debugging with pdb, breakpoints, and logging' },
    { domain: 'typescript', topic: 'testing', desc: 'TypeScript testing patterns with vitest, mocking, and coverage' },
    { domain: 'security', topic: 'auth', desc: 'Authentication and authorization patterns including OAuth, JWT, and session management' },
    { domain: 'devops', topic: 'docker', desc: 'Docker containerization best practices for development and production' },
    { domain: 'git', topic: 'rebasing', desc: 'Interactive rebasing workflows for clean commit history' },
    { domain: 'database', topic: 'migrations', desc: 'Database migration strategies with rollback safety and zero-downtime deploys' },
    { domain: 'api', topic: 'rest', desc: 'RESTful API design principles including resource naming, status codes, and pagination' },
    { domain: 'testing', topic: 'e2e', desc: 'End-to-end testing with Playwright, Cypress, or Selenium for web applications' },
    { domain: 'performance', topic: 'caching', desc: 'Caching strategies including Redis, CDN, browser cache, and invalidation patterns' },
    { domain: 'documentation', topic: 'api-docs', desc: 'API documentation generation with OpenAPI/Swagger and automated doc testing' },
    { domain: 'python', topic: 'async', desc: 'Asyncio patterns for concurrent Python including task groups and structured concurrency' },
    { domain: 'typescript', topic: 'monorepo', desc: 'Monorepo setup with Turborepo, Nx, or pnpm workspaces for TypeScript projects' },
    { domain: 'security', topic: 'dependency-audit', desc: 'Dependency vulnerability scanning with npm audit, Snyk, and automated patching' },
    { domain: 'devops', topic: 'monitoring', desc: 'Application monitoring with Prometheus, Grafana, and structured alerting' },
    { domain: 'git', topic: 'hooks', desc: 'Git hooks for pre-commit linting, commit message validation, and CI triggers' },
    { domain: 'database', topic: 'indexing', desc: 'Database index design for query performance including composite, partial, and covering indexes' },
    { domain: 'api', topic: 'graphql', desc: 'GraphQL schema design with resolvers, dataloaders, and N+1 query prevention' },
    { domain: 'testing', topic: 'mocking', desc: 'Test mocking patterns with dependency injection, test doubles, and mock verification' },
    { domain: 'performance', topic: 'profiling', desc: 'Application profiling with flame graphs, heap snapshots, and trace analysis' },
    { domain: 'documentation', topic: 'architecture-decisions', desc: 'Architecture Decision Records (ADRs) for documenting design choices and rationale' },
  ];

  for (let i = 0; i < Math.min(targetCount, targetSpecs.length); i++) {
    const spec = targetSpecs[i];
    targets.push({
      id: `target-${spec.domain}-${spec.topic}`,
      name: `${capitalize(spec.domain)} ${capitalize(spec.topic)} Guide`,
      version: '1.0.0',
      description: spec.desc,
      instructions: generateInstructions(4),
      author: 'eval-target',
      tags: [spec.domain, spec.topic],
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      status: 'active',
    });
  }

  // Distractors: generic skills that shouldn't match specific queries
  for (let i = 0; i < distractorCount; i++) {
    const domainIdx = i % DOMAINS.length;
    const domain = DOMAINS[domainIdx];
    const topicIdx = Math.floor(i / DOMAINS.length) % domain.topics.length;
    const topic = domain.topics[topicIdx];
    distractors.push(generateSkill(domain.tag, topic, 1000 + i));
  }

  return { targets, distractors };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');
}
