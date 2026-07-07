# Agent Instructions

**skill-tree** is a TypeScript library for versioned skill storage, evolution (fork/merge/rollback), a dynamic-loadout serving layer, AGENTS.md generation/sync, git-based multi-agent sync, and cross-repo federation for AI agent skills. Main entry point is `SkillBank`, created via `createSkillBank(config)` (see `src/skill-bank.ts`).

## Build & test

```bash
npm run build   # tsup build (cjs + esm + .d.ts)
npm test        # vitest run (full suite)
npm run lint    # tsc --noEmit (type check only)
```

Live agent E2E tests (`test/live-agent.test.ts`) are opt-in: set `RUN_LIVE_AGENT_TESTS=1` (requires an authenticated `claude` CLI).

## Conventions

- TypeScript strict mode, ES modules — use `.js` extensions in relative imports even though source is `.ts`.
- JSDoc comments on public APIs; prefer `interface` over `type` aliases for extensibility.
- `src/config/loader.ts` and `src/services/sync.ts` have known pre-existing type errors that don't affect test runs.
- skill-tree does not track live per-skill usage metrics (removed in 0.2.0) — that responsibility belongs to consuming systems (e.g. `cognitive-core`).

See `CLAUDE.md` for the full architecture guide.
