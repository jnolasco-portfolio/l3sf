# 02: Vendor a DSF-customized `triage` dev skill

**What to build:** Vendor a customized `triage` DSF-dev skill at `.opencode/skills/triage/` (git-tracked, project-scope), a modified fork of matt-pocock's triage skill stripped to triage only: it speaks DSF Canonical ticket states (`ready-to-spec` T02, `needs-info` T01, `wontfix` T03), splits grilling to the Refine flow (the durable versioned refine spec is the DSF agent brief), adopts a durable out-of-scope knowledge base at `.scratch/out-of-scope/` for rejected enhancements, and keeps the maintainer-facing interactive operations (show buckets, quick override with an audit `note` event, resume previous session) adapted to the local-markdown tracker. The runtime bundle `skills/triage/SKILL.md` stays untouched.

**Status:** ready-to-implement

**Spec:** `.scratch/dsf-dev-tooling/spec-vendor-triage-skill.md`

- [ ] `.opencode/skills/triage/SKILL.md` — rewritten, DSF-customized triage dev skill (canonical-state vocabulary only; no grilling step; out-of-scope KB policy section; interactive operations; quick-override audit-note rule; needs-info triage-notes template; provenance note)
- [ ] `.opencode/skills/triage/agents/openai.yaml` — copied verbatim from the global skill
- [ ] "The DSF agent brief is the durable versioned refine spec" stated in the skill; `AGENT-BRIEF.md` not vendored
- [ ] Out-of-scope knowledge base documented in the skill (`.scratch/out-of-scope/<concept>.md`; rejected enhancements only; never already-implemented)
- [ ] A one-line convention entry for `.scratch/out-of-scope/` added to `docs/agents/issue-tracker.md`
- [ ] `tests/triage-dev-skill.test.ts` — content-contract test: proposed states ⊆ `TICKET_STATES`; no `ready-for-agent` / `ready-for-human`; no grilling/domain-modeling skill reference; `.scratch/out-of-scope/` mentioned
- [ ] Uniform skill layout kept (SKILL.md + agent metadata file)
- [ ] `npm test` and `npm run typecheck` pass
- [ ] Restart opencode; `triage` resolves to the project copy (fallback: rename `~/.agents/skills/triage` → `~/.agents/skills/triage.upstream`)