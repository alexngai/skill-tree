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

skill-tree does **not** track per-skill usage metrics (`usageCount`, `successRate`, etc. were removed in 0.2.0 — never updated by any code path here). Live usage tracking belongs to systems that observe agents running, e.g. `cognitive-core`. See `README.md` ("Metrics ownership") and `CHANGELOG.md` for the migration guide.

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
  skillnet search|import`. Network only; no dependency on the sibling `skill-tree-indexer` project.
- **Indexer JSON export** (`src/import/converter.ts`): `convertIndexerSkill()` /
  `parseIndexerExport()` for the indexer's export format. CLI: `skill-tree import <file.json>`.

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
npm run build              # tsup build (cjs + esm + .d.ts)
npm test                   # vitest run (full suite)
npx vitest run test/skill-bank.test.ts   # single test file
npm run lint                # tsc --noEmit (type check only, no emit)
```

Live agent E2E tests (`test/live-agent.test.ts`) spawn a real `claude` CLI process and are skipped by default. Set `RUN_LIVE_AGENT_TESTS=1` to enable (needs the `claude` CLI installed and authenticated); optional `LIVE_AGENT_MODEL` (default `haiku`) and `LIVE_AGENT_TIMEOUT` env vars.

## Testing Patterns

Tests use vitest. Each test file wraps suites in `describe()/it()`. Shared assertion helpers live in `test/utils.ts` (`suite()`, `test()`, `assertEqual()`, `assertTrue()`, `assertNotNull()`, etc.) for tests ported from a pre-vitest harness (`npm run test:legacy` runs the older `test/run-all.ts` variant directly via `tsx`).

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

## Type Checking

`npm run lint` (`tsc --noEmit`) must pass with zero errors — CI gates on it. The
previously-known type errors in `src/config/loader.ts` and `src/services/sync.ts`
were fixed for the public launch; keep the type check clean when editing.

## Related Projects

- [OpenSkills](https://github.com/numman-ali/openskills): Skill format inspiration
- [Claudeception](https://github.com/blader/Claudeception): Quality gates concept
- [SkillNet](https://github.com/zjunlp/SkillNet): Public skill index; import interop target (`src/services/skillnet.ts`)
- `skill-tree-indexer` (in `scraper/`): companion AI-powered GitHub skills indexer with hierarchical taxonomy; produces the JSON export format consumed by `src/import/converter.ts`
- `cognitive-core`: sibling project that owns live per-skill usage metrics (see Core Concepts above)
