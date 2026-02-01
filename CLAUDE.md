# CLAUDE.md

This file provides guidance for Claude Code when working with this repository.

## Project Overview

**skill-tree** is a TypeScript library for managing agent skill versions and evolution. It extracts, iterates, and adapts skills from agent trajectories, enabling AI agents to build and maintain reusable skill libraries.

## Key Architecture

```
src/
├── index.ts              # Main exports
├── skill-bank.ts         # Main orchestrator (SkillBank class)
├── types.ts              # Core type definitions
├── semver.ts             # Semantic versioning utilities
├── adapters/             # Session format adapters (Claude Code, OpenAI, etc.)
├── extraction/           # Manual and automatic skill extraction
├── storage/              # Storage adapters (memory, filesystem, SQLite)
├── matching/             # Semantic skill matching with embeddings
├── versioning/           # Lineage tracking and version management
├── learning/             # Learning providers for skill extraction
│   ├── types.ts          # LearningProvider interface, candidate types
│   └── providers/        # Provider implementations
│       ├── naive.ts      # Simple heuristic-based extraction
│       └── cognitive-core.ts  # Advanced batch learning via cognitive-core
├── validation/           # Skill validation and testing
├── metrics/              # Usage tracking and analytics
├── hooks/                # Event hooks and activation system
├── agents/               # AGENTS.md generation and parsing
├── composition/          # Skill composition and merging
└── cli/                  # Command-line interface
```

## Core Concepts

### Skill
A reusable piece of knowledge with:
- `problem`: What it solves
- `triggerConditions`: When to apply
- `solution`: Step-by-step guidance
- `verification`: How to verify success
- Semantic versioning and lineage tracking

### Trajectory
An agent session parsed into structured turns (user, assistant, tool interactions) with metadata and outcome.

### LearningProvider
Interface for extracting candidates from trajectories. Two implementations:
- `NaiveLearningProvider`: Simple, synchronous extraction
- `CognitiveCoreProvider`: Advanced batch learning with dependency injection

### LearningCandidate
Extracted knowledge before promotion to a versioned skill. Has kinds: `skill`, `strategy`, `pattern`, `error-fix`.

## Development Commands

```bash
# Build
npm run build

# Run all tests
npm test

# Run specific test file
npx tsx test/learning.test.ts

# Type check
npx tsc --noEmit
```

## Testing Patterns

Tests use a simple test harness in `test/run-all.ts`. Each test file exports tests via `describe()` and `it()` functions.

```typescript
describe('My Feature', () => {
  it('does something', () => {
    // assertions
  });
});
```

Mock factories are used for dependency injection testing, especially for `CognitiveCoreProvider`:

```typescript
function createMockCognitiveCoreFactory(): CognitiveCoreFactory & MockInspection {
  // Returns mock implementations with inspection helpers
}
```

## CognitiveCoreProvider

This provider integrates with [cognitive-core](./references/cognitive-core/) (Atlas) for advanced learning. Key design decisions:

1. **Dependency Injection**: Uses `CognitiveCoreFactory` interface instead of direct imports to avoid `tsconfig.json` `rootDir` issues and maintain clean separation.

2. **Batch Accumulation**: Accumulates trajectories until `minTrajectories` threshold, then runs batch extraction for cross-trajectory pattern detection.

3. **Trajectory Conversion**: Converts skill-tree `Turn[]` to cognitive-core's ReAct `Step[]` format when `convertToReAct: true`.

4. **Kind Inference**: Automatically determines `LearningKind` from playbook content (error triggers → `error-fix`, strategy keywords → `strategy`, etc.).

5. **Outcome Feedback**: Records success/failure to refine playbook confidence over time.

See `src/learning/providers/README.md` for detailed documentation.

## Important Files

- `src/skill-bank.ts`: Main API entry point
- `src/learning/types.ts`: Learning interface definitions
- `src/learning/providers/cognitive-core.ts`: Cognitive-core adapter
- `test/learning.test.ts`: Comprehensive learning provider tests

## Common Tasks

### Adding a new learning provider

1. Implement `LearningProvider` interface in `src/learning/providers/`
2. Export from `src/learning/providers/index.ts`
3. Re-export from `src/learning/index.ts`
4. Add tests in `test/learning.test.ts`

### Extending CognitiveCoreProvider

The provider uses interface types (`CCPlaybook`, `CCTrajectory`, etc.) that mirror cognitive-core. If cognitive-core adds new fields, update the interfaces in `cognitive-core.ts`.

### Running a subset of tests

```bash
# Run only learning tests
npx tsx test/learning.test.ts

# Run with verbose output
DEBUG=1 npx tsx test/learning.test.ts
```

## Code Style

- TypeScript with strict mode
- ES modules (`.js` extensions in imports)
- JSDoc comments for public APIs
- Interface types preferred over type aliases for extensibility
- Dependency injection for external integrations

## References

- [cognitive-core (Atlas)](./references/cognitive-core/README.md): External learning engine
- [OpenSkills](https://github.com/numman-ali/openskills): Skill format inspiration
- [Claudeception](https://github.com/blader/Claudeception): Quality gates concept
