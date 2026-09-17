# 03: Vendor a DSF-customized `triage` dev skill

**What to build:** A project-scope, git-tracked DSF-dev skill at `.opencode/skills/triage/` that a maintainer can invoke in this repo: it proposes only DSF Canonical ticket states (T01 `needs-info`, T02 `ready-to-spec`, T03 `wontfix`), never the legacy `ready-for-agent`/`ready-for-human` labels; it carries no grilling step (refinement is the Refine flow's job and the durable versioned refine spec is the DSF agent brief); it documents the out-of-scope knowledge base policy; and it keeps the maintainer-facing interactive operations adapted to the local-markdown tracker, with a quick override that appends an audit `note` event. The runtime bundle `skills/triage/SKILL.md` stays untouched.

**Blocked by:** None (can start immediately)

**Status:** ready-to-implement

- [ ] `.opencode/skills/triage/SKILL.md` — rewritten DSF-customized triage skill: proposes only `ready-to-spec` / `needs-info` / `wontfix` (T02/T01/T03); `ready-for-agent` and `ready-for-human` appear nowhere as applied labels; classifies with work-type (`feature`/`bug`/`refactor`/`chore`/`docs`/`test`) + urgency + impact
- [ ] Grilling-split section: never invokes the grilling or domain-modeling skills; requests needing fleshing out route to `ready-to-spec`; missing essential context routes to `needs-info` with a triage-notes template; the skill states that the DSF agent brief is the durable versioned refine spec
- [ ] Out-of-scope knowledge-base policy inline: `.scratch/out-of-scope/<concept>.md`, one file per concept, written only for rejected enhancements, never for already-implemented requests; read during gather-context; prior rejections surfaced with a confirm/reconsider/disagree choice
- [ ] Interactive operations kept and adapted to `.scratch/`: show-what-needs-attention (three buckets, oldest first), triage-a-specific-ticket (gather → recommend → wait for direction → apply), resume-a-previous-session; quick override changes `Status:` and appends an audit `note` event; AI-generated disclaimer required on posted comments
- [ ] Provenance note present (modified fork of matt-pocock's triage skill, DSF-customised, one-way fork)
- [ ] `.opencode/skills/triage/agents/openai.yaml` — copied verbatim from the global skill copy
- [ ] `docs/agents/issue-tracker.md` — one-line convention documenting `.scratch/out-of-scope/<concept>.md`
- [ ] No change to `skills/triage/SKILL.md`, the triage-label mapping doc, or its existing consistency test