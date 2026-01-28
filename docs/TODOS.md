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
- [x] **Test Suite** - 149 tests across all modules

---

## High Priority

### Semantic Matching
- [ ] Embedding-based skill discovery
- [ ] Find relevant skills for a given context/problem
- [ ] Configurable embedding providers (OpenAI, local models)
- [ ] Similarity threshold configuration
- [ ] Caching for embeddings

**Why**: Core to making the skill library useful - without semantic matching, users must manually search for skills.

### Batch Processing
- [ ] Process multiple sessions at once
- [ ] Aggregate and deduplicate skill candidates across sessions
- [ ] Parallel extraction support
- [ ] Progress reporting for large batches
- [ ] Configurable concurrency limits

**Why**: Essential for bootstrapping a skill library from existing session logs.

---

## Medium Priority

### Skill Composer
- [ ] Combine atomic skills into compound skills
- [ ] Dependency graph for skill composition
- [ ] Automatic composition suggestions based on usage patterns
- [ ] Conflict detection when composing skills

**Why**: From the arXiv paper - enables building complex behaviors from simple skills.

### Additional Session Adapters
- [ ] OpenAI Chat Completions format
- [ ] Langchain trace format
- [ ] Generic JSON/JSONL with configurable field mapping
- [ ] Anthropic Messages API format
- [ ] Custom adapter documentation/guide

**Why**: Broader compatibility with different agent frameworks.

### Hooks & Activation System
- [ ] Claudeception-style activation hooks
- [ ] Auto-trigger extraction on session end
- [ ] Quality gate evaluation hooks
- [ ] Pre/post extraction hooks
- [ ] Integration with Claude Code hooks system

**Why**: Enables automatic skill extraction without manual intervention.

### Skill Merging Improvements
- [ ] Smarter merge strategies for conflicting content
- [ ] Interactive merge conflict resolution
- [ ] Merge preview/dry-run
- [ ] Automatic merge suggestions for similar skills

**Why**: Current merge is basic - needs refinement for real-world use.

---

## Low Priority

### CLI Tool
- [ ] `skill-tree init` - Initialize skill bank
- [ ] `skill-tree extract <session>` - Extract from session
- [ ] `skill-tree list` - List skills with filters
- [ ] `skill-tree search <query>` - Search skills
- [ ] `skill-tree show <id>` - Display skill details
- [ ] `skill-tree version <id> --bump <type>` - Create new version
- [ ] `skill-tree fork <id> <new-id>` - Fork a skill
- [ ] `skill-tree export` / `skill-tree import` - Backup/restore
- [ ] Interactive mode with prompts

**Why**: Nice to have for manual skill management, but library API covers core use cases.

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
