# Skill Quality Checklist

Use this checklist to validate a skill before and after deployment.

---

## Before Starting

- [ ] Identified 2-3 concrete use cases with triggers, steps, and expected results
- [ ] Determined skill category (Document/Asset Creation, Workflow Automation, MCP Enhancement)
- [ ] Identified required tools (built-in capabilities or MCP servers)
- [ ] Planned folder structure (references/, scripts/, assets/ as needed)
- [ ] Reviewed example skills for inspiration

## File Structure

- [ ] Folder named in kebab-case (no spaces, underscores, or capitals)
- [ ] `SKILL.md` file exists with exact spelling (case-sensitive)
- [ ] No `README.md` inside the skill folder
- [ ] Scripts are executable and tested independently
- [ ] References are markdown, well-organized

## YAML Frontmatter

- [ ] Wrapped in `---` delimiters (both opening and closing)
- [ ] `name` field: kebab-case, matches folder name
- [ ] `name` does not use "claude" or "anthropic" prefix
- [ ] `description` field present and under 1024 characters
- [ ] Description includes WHAT the skill does
- [ ] Description includes WHEN to use it (trigger phrases)
- [ ] Description mentions relevant file types (if applicable)
- [ ] No XML angle brackets (`<` or `>`) anywhere in frontmatter
- [ ] No unclosed quotes in YAML values
- [ ] Optional fields (license, compatibility, metadata) properly formatted

## Instructions Body

- [ ] Written in imperative/infinitive form (not second person)
- [ ] Instructions are specific and actionable (not vague)
- [ ] Exact commands, parameters, and expected outputs included
- [ ] Critical instructions appear at the top
- [ ] Uses headings, bullet points, and numbered lists for scanability
- [ ] Error handling included for common failure modes
- [ ] Examples provided for primary use cases
- [ ] References to bundled files use correct relative paths
- [ ] SKILL.md is under 5,000 words
- [ ] Detailed documentation moved to `references/`

## Triggering

- [ ] Triggers on obvious task descriptions
- [ ] Triggers on paraphrased requests
- [ ] Triggers on domain-specific terminology
- [ ] Does NOT trigger on unrelated topics
- [ ] Does NOT conflict with other skills' trigger domains
- [ ] Negative triggers included if overtriggering is a risk

## Functional Quality

- [ ] Primary use cases produce correct outputs
- [ ] API/MCP calls succeed without errors
- [ ] Error handling produces helpful guidance
- [ ] Edge cases are addressed or documented
- [ ] Consistent results across multiple runs of the same request
- [ ] Works without user needing to redirect or clarify

## Performance

- [ ] Completes workflows in a reasonable number of tool calls
- [ ] No unnecessary back-and-forth with the user
- [ ] Token usage is reasonable (compare with vs. without skill)
- [ ] Response quality is not degraded by large context

## Distribution (if sharing)

- [ ] Skill folder compresses cleanly as .zip
- [ ] Installation instructions are clear
- [ ] Dependencies documented in `compatibility` field
- [ ] License specified if open-source
- [ ] Version tracked in `metadata.version`

---

## Common Issues and Fixes

| Symptom | Likely Cause | Fix |
|---------|-------------|-----|
| Skill never triggers | Description too vague or missing trigger phrases | Add specific user phrases and keywords |
| Skill triggers too often | Description too broad | Add negative triggers, narrow scope |
| Claude ignores instructions | Instructions too verbose or buried | Move critical instructions to top, use headers |
| Inconsistent results | Ambiguous language | Replace vague prose with specific commands |
| Slow responses | SKILL.md too large | Move content to references/, stay under 5K words |
| Upload fails | Naming or formatting error | Check SKILL.md spelling, YAML delimiters, kebab-case |

## Debugging Trigger Issues

Ask Claude: "When would you use the [skill-name] skill?"

Claude will quote the description back. Compare against expected triggers and adjust the description accordingly.

For skills that should NOT trigger on certain queries, add explicit exclusions:

```yaml
description: Advanced data analysis for CSV files. Use for
  statistical modeling, regression, clustering. Do NOT use for
  simple data exploration (use data-viz skill instead).
```

## Iteration Signals

**Undertriggering** (skill doesn't load when it should):
- Add more trigger phrases, synonyms, and technical terms
- Include common misspellings or alternative phrasings

**Overtriggering** (skill loads for irrelevant queries):
- Add "Do NOT use for..." clauses
- Narrow the domain with more specific language
- Differentiate from adjacent skills explicitly

**Execution failures** (skill loads but produces poor results):
- Add validation gates before critical operations
- Include rollback instructions
- Bundle validation scripts for deterministic checks
