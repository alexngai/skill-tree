# Changelog

## 0.2.0 (BREAKING)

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

The SQLite cache schema (`storage/sqlite.ts`) drops the `metrics` column
on init via `ALTER TABLE skills DROP COLUMN metrics`. SQLite 3.35+ runs
the migration cleanly; older versions silently fail and leave the
column as harmless dead weight (no longer read or written).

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

See `docs/SKILL_TREE_METRICS_DEPRECATION.md` in the openhive monorepo
for the full design rationale and four-phase rollout plan (this is
phases 1+2; phase 3 updates cognitive-core's `convertPlaybookToSkill`).
