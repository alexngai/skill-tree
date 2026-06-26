# CLAUDE.md

This file provides guidance for Claude Code when working with this repository.

## Project Overview

**skill-tree** is a TypeScript library for managing agent skill versions and evolution. It provides versioned skill storage, a serving layer for dynamic loadouts, multi-agent sync, and federation across repositories.

## Key Architecture

```
src/
├── index.ts              # Main exports (barrel)
├── skill-bank.ts         # Main orchestrator (SkillBank class)
├── types.ts              # Core type definitions
├── adapters/             # Session format adapters (Claude Code, OpenAI, etc.) — standalone utilities, not wired into SkillBank
├── storage/              # Storage adapters (memory, cached filesystem+SQLite)
├── versioning/           # Lineage tracking, version management, skill merging
├── hooks/                # Event hooks and hook registry
├── agents/               # AGENTS.md generation, parsing, and bidirectional sync
├── serving/              # Serving layer (loadouts, profiles, token budgeting)
├── materialization/      # Agent-discoverable output (symlinks, AGENTS.md auto-regen)
├── federation/           # Remote repository connections and skill sharing
├── sync/                 # Git-based multi-agent sync
├── config/               # Configuration loading
├── services/             # Indexer and sync services
├── import/               # Skill import utilities (SKILL.md parsing/conversion, local + indexer import)
└── cli/                  # Command-line interface
```

## Core Concepts

### Skill
A reusable piece of knowledge with:
- `description`: Short summary for discovery
- `instructions`: Free-form markdown body (the SKILL.md content)
- Semantic versioning and lineage tracking

### SkillBank
Main orchestrator. Unified interface for CRUD, versioning, serving, sync, and federation. Created via `createSkillBank(config)`.

### SkillGraphServer
Serving layer created via `bank.createServingLayer()`. Manages dynamic skill loadouts with expand/collapse, profiles, and token budgeting. Has separate orchestrator API and agent API.

### Storage
Two storage backends:
- `MemoryStorageAdapter`: In-memory (for testing)
- `CachedStorageAdapter`: JSON filesystem (source of truth) + SQLite cache (fast queries)

### HookRegistry
Async event hook system. Two levels:
- `bank.on(handler)`: Simple synchronous event listeners for `skill:created/updated/deleted/deprecated`
- `bank.getHookRegistry().register()`: Advanced async hooks with priority, filtering, and storage-level events (`storage:after-save`, `storage:after-delete`)

### Importing Skills
Skills can be brought into a bank from several sources. All paths funnel through a single
source-agnostic converter, `skillFromSkillMd()` (`src/import/skill-from-md.ts`), which maps
an OpenSkills SKILL.md document → `Skill` with consistent id/tag/status resolution:
- **Local filesystem** (`src/import/local.ts`): `importLocalSkillDir()` recursively scans for
  `<skill-id>/SKILL.md` folders; `importSkillMdFile()` imports a single file. CLI: `skill-tree
  import <dir|file.md>` (auto-detected, or forced with `--skill-md`).
- **SkillNet** (`src/services/skillnet.ts`): `SkillNetClient` searches the public SkillNet
  index, fetches each result's SKILL.md from GitHub raw, and imports it. CLI: `skill-tree
  skillnet search|import`. Network only; no dependency on the optional `scraper/` package.
- **Indexer JSON export** (`src/import/converter.ts`): `convertIndexerSkill()` /
  `parseIndexerExport()` for the scraper's export format. CLI: `skill-tree import <file.json>`.

### Materializer
Agent-discoverable skill output following the [Agent Skills standard](https://agentskills.io). Configured via `materialization` in `SkillBankConfig`:
- **Symlinks**: Creates symlinks from standard discovery paths (`.claude/skills/`, `.agent/skills/`) into `.skilltree/skills/`
- **AGENTS.md**: Auto-regenerates on skill changes with `<!-- SKILLTREE_START/END -->` markers to coexist with other content
- **Read command**: `skill-tree read <name>` outputs SKILL.md to stdout for agent activation (OpenSkills-compatible progressive disclosure)

## SkillBank Public API

```
Lifecycle:     initialize(), shutdown()
CRUD:          getSkill(), listSkills(filter), searchSkills(), saveSkill(), deleteSkill(), deprecateSkill()
Versioning:    createVersion(), forkSkill(), getVersionHistory(), getLineage(), rollbackSkill(), compareVersions()
Events:        on(), off(), getEventHandlerCount()
Utilities:     getStats(), exportAll(), importSkills()
Accessors:     getStorage(), getHookRegistry()
Serving:       createServingLayer()
Sync:          sync (getter → SyncManager)
Federation:    federation (getter → FederationManager)
```

## Development Commands

```bash
# Build
npm run build

# Run all tests
npm test

# Run specific test file
npx vitest run test/skill-bank.test.ts

# Type check
npx tsc --noEmit
```

## Testing Patterns

Tests use vitest with a custom test harness. Each test file wraps suites in `describe()/it()`:

```typescript
describe('My Feature', () => {
  it('passes all tests', async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
```

Test utilities in `test/utils.ts`: `suite()`, `test()`, `assertEqual()`, `assertTrue()`, `assertNotNull()`, etc.

## Important Files

- `src/skill-bank.ts`: Main API entry point
- `src/index.ts`: Public barrel exports
- `src/serving/graph-server.ts`: Serving layer (loadouts, profiles)
- `src/materialization/materializer.ts`: Symlink management and AGENTS.md auto-regen
- `src/federation/federation-manager.ts`: Federation orchestrator
- `src/sync/sync-manager.ts`: Git-based multi-agent sync
- `src/hooks/registry.ts`: Hook registry for event-driven extensibility
- `src/storage/cached.ts`: Cached storage adapter (JSON + SQLite)
- `src/import/skill-from-md.ts`: Generic SKILL.md → Skill converter (shared by all import paths)
- `src/import/local.ts`: Local filesystem skill import (single file + directory tree)
- `src/services/skillnet.ts`: SkillNet client (search + import from GitHub-hosted skills)

## Code Style

- TypeScript with strict mode
- ES modules (`.js` extensions in imports)
- JSDoc comments for public APIs
- Interface types preferred over type aliases for extensibility
- Dependency injection for external integrations

## Known Pre-existing Type Errors

`src/config/loader.ts` and `src/services/sync.ts` have type errors that predate recent refactors. These don't affect test runs.

## References

- [OpenSkills](https://github.com/numman-ali/openskills): Skill format inspiration
- [Claudeception](https://github.com/blader/Claudeception): Quality gates concept
- [SkillNet](https://github.com/zjunlp/SkillNet): Public skill index; import interop target (`src/services/skillnet.ts`)

<!-- SWARMKIT-WIKI:START -->
## SwarmKit Ecosystem Knowledge Base

This repository participates in the SwarmKit ecosystem. Before changing architecture, package boundaries, cross-repo integrations, protocols, task/dispatch behavior, memory/learning flows, workspace/git behavior, or agent orchestration semantics, query the shared knowledge base:

```sh
node /Users/alexngai/GitHub/swarmkit-wiki/scripts/query-knowledge.mjs context --cwd "$PWD"
node /Users/alexngai/GitHub/swarmkit-wiki/scripts/query-knowledge.mjs repo skill-tree
node /Users/alexngai/GitHub/swarmkit-wiki/scripts/query-knowledge.mjs interactions skill-tree
node /Users/alexngai/GitHub/swarmkit-wiki/scripts/query-knowledge.mjs search "<concept>"
```

Canonical ecosystem memory lives at `/Users/alexngai/GitHub/swarmkit-wiki`.

When this repo changes knowledge that should persist across agents, update the relevant wiki article, semantic model, raw snapshot, graph artifact, or cross-repo interaction data in `swarmkit-wiki`. Do not treat this repo's local `.understand-anything/` cache as canonical; graph artifacts are centralized in `swarmkit-wiki/.understand-anything/graphs/`.
<!-- SWARMKIT-WIKI:END -->
