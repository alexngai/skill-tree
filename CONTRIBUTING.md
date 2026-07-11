# Contributing to skill-tree

Thanks for your interest in improving skill-tree! This project manages agent
skill versions and evolution — versioned storage, a serving layer, multi-agent
sync, and federation.

## Getting started

```bash
git clone https://github.com/alexngai/skill-tree.git
cd skill-tree
npm install
npm run build      # tsup build (cjs + esm + .d.ts)
npm test           # vitest run (full suite)
npm run lint       # tsc --noEmit (type check only)
```

Requires Node.js 20 or 22 (matching CI).

## Development workflow

1. **Fork and branch.** Create a feature branch off `main`.
2. **Write tests.** New behavior needs test coverage. Tests use
   [vitest](https://vitest.dev/); each file wraps suites in `describe()/it()`.
   Run a single file with `npx vitest run test/<file>.test.ts`.
3. **Keep the type check clean.** `npm run lint` must pass with zero errors —
   CI now gates on it.
4. **Follow the code style** (see below).
5. **Open a PR** against `main` with a clear description. CI runs the test
   suite and type check on Node 20 and 22.

## Code style

- TypeScript with strict mode.
- ES modules — use `.js` extensions in relative imports even though source is
  `.ts` (e.g. `import { foo } from './bar.js'`).
- JSDoc comments on public APIs.
- Prefer `interface` over `type` aliases for extensibility.
- Dependency injection for external integrations (git, embedders, network).

## Project layout

See [CLAUDE.md](CLAUDE.md) for the full architecture guide. In short:

```
src/
  skill-bank.ts     # Main orchestrator (SkillBank)
  storage/          # Memory + cached filesystem/SQLite adapters
  versioning/       # Lineage, versions, merging
  serving/          # Loadouts, profiles, token budgeting
  materialization/  # Symlinks + AGENTS.md auto-regen
  federation/       # Cross-repo skill sharing
  sync/             # Git-based multi-agent sync
  import/           # SKILL.md parsing/conversion
  cli/              # Command-line interface
```

## Reporting bugs & requesting features

Open an issue on the
[issue tracker](https://github.com/alexngai/skill-tree/issues). For security
issues, follow [SECURITY.md](SECURITY.md) instead of filing a public issue.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](LICENSE).
