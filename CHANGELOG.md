# Changelog

## Unreleased

### Security

- **Command injection removed from federation git ops.** `runGit` now executes
  via `execFile` (argv passed directly, no shell) instead of building a shell
  string, closing an RCE vector when a remote's URL, branch, name, or a commit
  message contained shell metacharacters (`$(…)`, backticks, `;`).
- **CLI subprocess spawns no longer use `shell: true`.** Arguments are passed
  directly to the `skillindexer`/editor executables, so they are not
  interpreted by a shell.
- **Remote-config validation.** A remote's URL, branch, and name are validated
  on save and re-validated when `remotes.json` is loaded from disk, so a planted
  config can't smuggle unvalidated values into git operations.
- **Skill-id path-traversal guard.** Skill IDs are validated before being used
  to build filesystem paths, rejecting `..`, null bytes, and absolute paths.
- **`simple-git` bumped to `^3.36.0`** to pick up the fix for GHSA-hffm-xvc3-vprc.

### Changed

- The published bundle no longer inlines the optional `@aws-sdk/*` Bedrock
  clients — they stay externalized/optional, shrinking the npm tarball.

### Added

- `LICENSE` (MIT), `SECURITY.md`, and `CONTRIBUTING.md` for the open-source
  launch.

## skill-tree-indexer 0.2.3 — 2026-08-15

### Fixed

- **SQLite consumers no longer install PostgreSQL packages.** The `pg` client
  is now an optional peer dependency loaded only when the PostgreSQL adapter
  connects, and the unused `pgvector` npm package has been removed.
  PostgreSQL users should install `pg`; SQLite users need no migration.

## 0.3.1 — 2026-07-07

### Changed

- Tooling and docs only: eval/regression harness updates, standalone
  CLAUDE.md/AGENTS.md, dependency lockfile refresh, and a hardened `.gitignore`
  that excludes agent trajectory dumps.

## 0.3.0 — 2026-07-07

### Added

- **SkillNet import.** New `SkillNetClient` (`createSkillNetClient()`) loads
  GitHub-hosted skills from the public [SkillNet](https://github.com/zjunlp/SkillNet)
  index: `search()` queries the free API (keyword or vector), and
  `importSkill()` / `importFromSearch()` fetch each result's SKILL.md from
  GitHub raw and save it as a versioned skill. Works entirely over `fetch`
  (injectable for tests); no dependency on the optional `scraper/` package.
  CLI: `skill-tree skillnet search|import`. Honors `GITHUB_TOKEN`,
  `GITHUB_MIRROR`, and `SKILLNET_API_URL`.
- **Generic SKILL.md converter.** `skillFromSkillMd(content, options)`
  (plus `parseSkillMd()` / `splitFrontmatter()` and `slugify()`) converts any
  OpenSkills SKILL.md document into a `Skill`, with consistent id/tag/status
  resolution. Shared by all import paths (SkillNet's converter now delegates
  to it).
- **Local filesystem import.** `importLocalSkillDir(dir, bank)` recursively
  scans for `<skill-id>/SKILL.md` folders (skips hidden dirs and
  `node_modules`, dedupes by id); `importSkillMdFile(file, bank)` imports a
  single file; `findSkillMdFiles(root)` exposes the scanner. The `skill-tree
  import` CLI command now auto-detects directories and `.md` files (override
  with `--skill-md`) alongside the existing JSON import.

## 0.2.1 — 2026-06-22

### Added

- Cross-runtime SQLite storage adapter (`node:sqlite` + `bun:sqlite`). This was
  later removed in 0.3.0 in favor of the `better-sqlite3`-backed adapter (the
  BM25 full-text-search fix was retained).

## 0.2.0 (BREAKING)

### Changed

- **`LoadoutCriteria.include` semantics fixed.** Pre-0.2, `include` was an
  additive ordering hint that put listed skills at the front of the result —
  but the included skills could still be silently dropped by subsequent
  filters (status, tags, author, relationships). The "you can request a
  skill that's then thrown away" behavior contradicted both the field name
  and the in-source comment.
  
  In 0.2, `include` is a **presence guarantee**: every ID listed is in the
  result regardless of other filters. Missing skills are fetched from
  storage on demand. `exclude` still wins (an ID in both lists is excluded,
  consistent with openteams' "deny wins" pattern). Order in the include
  list is preserved.
  
  For "restrict to exactly these N skills" semantics, combine
  `include: [...]` with `maxSkills: include.length`.
  
  This is technically a behavior change, but it changes broken behavior to
  intended behavior — pre-0.2 callers who relied on the old reorder-then-drop
  semantics weren't getting useful results.

### Removed

- **`Skill.metrics` field** — was a snapshot, never live-updated by any
  skill-tree code path. Live usage tracking belongs in upstream systems
  (cognitive-core's playbook evolution) that observe agents running. See
  the README's "Metrics ownership" section.
- **`SkillMetrics` interface** and all sub-fields (`usageCount`,
  `successRate`, `lastUsed`, `feedbackScores`, `avgExecutionTime`,
  `averageConfidence`) — removed from the public type surface.
- **`LoadoutCriteria.minSuccessRate`** — filter no longer applicable.
- **`LoadoutCriteria.priorityOrder: 'usage' | 'successRate' | 'recent'`**
  modes. Only `'relevance'` remains, currently a no-op pending semantic
  ranking. Live usage-based ranking is now the caller's responsibility:
  pre-rank externally and pass IDs via `include: [...]`.
- **`SkillFilter.minSuccessRate`** — same reason.
- **`SkillSelector.minSuccessRate`** (in `agents/types.ts`) — same.
- **`SkillBankStats.avgSuccessRate`, `SkillBankStats.totalUsage`** — were
  derived from per-skill metrics that no longer exist.
- **Built-in `securityProfile`** no longer carries `minSuccessRate: 0.7`.
  It now filters on `tags: ['security']` and `tagsAll: ['security']`
  alone.
- **`SkillGraphServer.recordUsage()`** — was misnamed; only updated LRU
  state, never recorded any metric. Use `expandSkill()` directly if you
  want LRU-aware expansion.
- **`loadout use` CLI subcommand** — only existed to call `recordUsage()`.
  Use `loadout expand` to expand a skill in the active loadout.
- **`ServingToSkillBankEvent` event types `skill:used`, `skill:feedback`,
  `skill:requested`** — handlers in `skill-bank.ts` were unreachable
  (no producer in any known consumer emitted them). The remaining event
  is `loadout:changed`.
- **`handleServingEvent` cases** for the removed event types.

### Storage migration

The SQLite cache schema (`storage/sqlite.ts`) drops the legacy `metrics`
column on init. Two paths:
- **SQLite ≥ 3.35:** `ALTER TABLE skills DROP COLUMN metrics` runs and
  cleanly removes the column.
- **SQLite < 3.35:** DROP COLUMN isn't supported, so the adapter falls
  back to a "table dance" — CREATE NEW → INSERT FROM OLD → DROP OLD →
  RENAME, inside a transaction. This is necessary because the legacy
  schema declared `metrics TEXT NOT NULL` with no default; without the
  rebuild, new INSERTs (which omit `metrics`) would violate the NOT
  NULL constraint.

The filesystem adapter no longer reads or writes `metrics` to the
`.skilltree.json` sidecar. Skills loaded from existing installs lose
their persisted metrics on next save, but no code path in skill-tree
reads them, so no observable behavior changes.

### Migration guide for external consumers

If your code references any removed type or filter:

| Before | After |
|---|---|
| `skill.metrics.successRate` | Query upstream system (cognitive-core's `getPlaybookSuccessRate`) |
| `skill.metrics.usageCount` | Same — upstream `playbook.evolution.successCount + failureCount` |
| `skill.metrics.lastUsed` | Use `skill.updatedAt`, or query upstream |
| `LoadoutCriteria.minSuccessRate` | Pre-filter externally; pass IDs via `include: [...]` |
| `LoadoutCriteria.priorityOrder: 'usage'` | Pre-sort externally; pass ordered IDs via `include` |
| `LoadoutCriteria.priorityOrder: 'successRate'` | Same |
| `LoadoutCriteria.priorityOrder: 'recent'` | Same |
| `bridge.emitToSkillBank({ type: 'skill:used', ... })` | Track in upstream system |
| `bridge.emitToSkillBank({ type: 'skill:feedback', ... })` | Same |
| `server.recordUsage(id)` | Drop call; use `server.expandSkill(id)` if you want auto-expand |
| `loadout use <id>` | `loadout expand <id>` |

Conflict resolution in the sync layer now uses `skill.updatedAt` (the
"newer wins" semantics it should have had all along) instead of
`skill.metrics.lastUsed`.
