# Security Policy

## Supported Versions

skill-tree is pre-1.0. Security fixes are applied to the latest published
`0.x` release. Please always run the most recent version.

## Reporting a Vulnerability

**Please do not open a public issue for security vulnerabilities.**

Report privately through either channel:

- **GitHub Security Advisories** — use the
  [private vulnerability reporting](https://github.com/alexngai/skill-tree/security/advisories/new)
  form on this repository (preferred).
- **Email** — `alex@sudocode.ai` with the subject line `skill-tree security`.

Please include:

- The affected version / commit.
- A description of the issue and its impact.
- Steps to reproduce (a minimal proof-of-concept if possible).

You can expect an acknowledgement within a few business days. We will keep you
informed as we investigate and will credit you in the release notes unless you
prefer to remain anonymous.

## Scope & Threat Model

skill-tree runs untrusted-adjacent data through several surfaces. When
integrating it, be aware:

- **Federation / sync** operate on remote git repositories. Only add remotes
  you trust — a remote's contents (skills, `remotes.json`) are treated as data,
  but you control which repositories you connect to.
- **Skill IDs** are used to build filesystem paths. skill-tree rejects ids that
  could traverse outside the skills directory, but callers embedding skill-tree
  should still avoid feeding fully-attacker-controlled ids to write operations.
- **The `scraper/` companion tool** (skill-tree-indexer) can spawn Claude Code
  agents to analyze scraped repositories. It is a separate, opt-in tool — see
  its own README and the note in `scraper/README.md` about its permission model
  before pointing it at untrusted repositories.
- **CLI subprocesses** invoke the `skillindexer` binary directly (no shell), so
  arguments are not interpreted by a shell.

The published npm package ships only the compiled `dist/` (`files: ["dist"]`);
source, tests, and the `scraper/` tool are not part of the installable package.
