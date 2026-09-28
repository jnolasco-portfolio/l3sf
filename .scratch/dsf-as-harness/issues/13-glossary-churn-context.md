# 13: Glossary churn in `CONTEXT.md`

`CONTEXT.md` records the project glossary. ADR-0009 introduces four new terms — *Harness*, *Target repo*, *DSF_HOME*, *Scaffold* — and reframes the existing *Factory* entry from "per-project copy-pasted bundle" to "the harness pointed at a target repo". These are domain-meaningful terms, not implementation details, and they belong in the glossary so all ADRs and specs after this one can use them consistently.

**What to build:** The glossary changes ship in the same PR as the engine changes but land as a documentation-only commit. Every ADR, spec, and ticket written after this point references the new terms in their locked vocabulary.

**Blocked by:** 08, 10, 11, 12 (terms match the verbs that exist after this PR)

**Status:** ready-for-agent

- [ ] `CONTEXT.md` adds an entry for *Harness* (the single-machine DSF install: `DSF_HOME` + `bin/` + `lib/` + `.opencode/agents/` + `.opencode/skills/`).
- [ ] `CONTEXT.md` adds an entry for *Target repo* (the repository the harness works against; the `--repo=<path>` argument).
- [ ] `CONTEXT.md` adds an entry for *DSF_HOME* (the resolved install root, derived from `bin/dsf.ts`'s `import.meta.url` after `realpathSync`).
- [ ] `CONTEXT.md` adds an entry for *Scaffold* (the per-target docs surface that `dsf scaffold` writes).
- [ ] The existing *Factory* glossary entry is rewritten from "per-project copy-pasted bundle" to "the harness pointed at a target repo".
- [ ] No other glossary entries are changed by this ticket (mass-edit out of scope per the spec).

## Audit
