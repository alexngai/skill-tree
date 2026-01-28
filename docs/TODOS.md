# skill-tree TODOs

Tracking remaining features and improvements for the skill-tree library.

## Completed ✅

- [x] **Core Types** - Skill, Trajectory, Extraction, Storage interfaces
- [x] **Session Adapters** - Claude Code JSONL parser, extensible registry
- [x] **Manual Extraction** - User-guided extraction with quality gates
- [x] **Automatic Extraction** - LLM-powered skill identification
- [x] **Quality Gates** - Reusability, non-trivial, specific triggers, verified
- [x] **Memory Storage** - In-memory adapter for testing
- [x] **Filesystem Storage** - OpenSkills-compatible (YAML frontmatter + Markdown)
- [x] **Semantic Versioning** - Parse, compare, bump, range satisfaction
- [x] **Lineage Tracking** - Version history, fork, merge, rollback
- [x] **SkillBank Orchestrator** - Unified API, events, CRUD, import/export
- [x] **Test Suite** - 352 tests across all modules
- [x] **Semantic Matching** - Embedding providers, similarity search, context matching, caching
- [x] **Batch Processing** - Multi-session extraction, deduplication, parallel processing, progress reporting
- [x] **Skill Composer** - Compound skills, dependency graph, composition suggestions, conflict detection
- [x] **Additional Session Adapters** - OpenAI, Anthropic, Generic JSON with configurable field mapping
- [x] **Skill Merging Improvements** - SkillMerger with conflict detection, preview, multiple strategies, merge suggestions
- [x] **Hooks & Activation System** - HookRegistry, ActivationManager, built-in hooks, auto-trigger extraction
- [x] **CLI Tool** - Management CLI with list, show, search, stats, versions, diff, rollback, fork, deprecate, activate, delete, export, import

---

## High Priority

(All high priority items completed!)

---

## Medium Priority

(All medium priority items completed!)

---

## Low Priority

### Database Storage Adapters
- [ ] SQLite adapter for local persistence
- [ ] PostgreSQL adapter for team/production use
- [ ] Migration support between storage backends
- [ ] Full-text search integration

**Why**: Filesystem works well for individual use; DB needed for larger deployments.

### Metrics & Analytics
- [ ] Track skill usage over time
- [ ] Update success rates based on feedback
- [ ] Skill popularity rankings
- [ ] Decay/freshness scoring
- [ ] Usage reports and dashboards

**Why**: Helps identify which skills are valuable and which need improvement.

### Skill Validation
- [ ] Runtime verification that skills still work
- [ ] Periodic re-testing of skill solutions
- [ ] Deprecation suggestions for failing skills
- [ ] Version compatibility checking

**Why**: Skills can become stale as codebases/tools evolve.

### AGENTS.md Integration
- [ ] Generate AGENTS.md from skill bank (like OpenSkills)
- [ ] Sync skills to/from AGENTS.md
- [ ] XML format for skill descriptions
- [ ] Selective skill exposure

**Why**: Integration with Claude Code's native skill loading.

---

## Ideas / Future Exploration

- [ ] **Tiered Skill Loading** - Skills can have links to other skills for progressive discovery/loading for large skill libraries
- [ ] **Skill Templates** - Predefined templates for common skill types
- [ ] **Skill Marketplace** - Share skills between users/teams
- [ ] **A/B Testing** - Compare skill versions in practice
- [ ] **Auto-improvement** - Use feedback to refine skills automatically
- [ ] **Cross-language Support** - Skills that work across programming languages
- [ ] **Skill Dependencies** - Declare when one skill requires another
- [ ] **Context Injection** - Automatically inject relevant skills into agent context
- [ ] **Skill Clustering** - Group similar skills automatically

---

## References

- [arXiv:2512.17102](https://arxiv.org/abs/2512.17102) - Skill Libraries via RL
- [Claudeception](https://github.com/blader/Claudeception) - Quality gates, extraction hooks
- [OpenSkills](https://github.com/numman-ali/openskills) - Skill format, discovery mechanism
