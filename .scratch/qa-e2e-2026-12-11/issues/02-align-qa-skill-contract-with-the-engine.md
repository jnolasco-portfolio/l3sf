# 02: Align the qa-e2e skill's contract with the engine

**What to build:** `~/.agents/skills/l3sf-qa-e2e/SKILL.md` states four things the engine no longer matches: a benchmark directory that does not exist, a T07 reason string that no code emits, an expectation that `l3sf intake` leaves a ticket at `needs-triage`, and a Phase B that prescribes two host-side skills as if they were CLI verbs. Correct all four so the next sweep starts from the engine as it is. See `.scratch/qa-e2e-2026-12-11/bug-reports/02-qa-skill-contract-drift.md`.

**Where:** `~/.agents/skills/l3sf-qa-e2e/SKILL.md`. The file lives outside this repository, so the change is not covered by the repository's test suite or review surface; apply it as its own change.

**Source:** `.scratch/qa-e2e-2026-12-11/bug-reports/02-qa-skill-contract-drift.md`

**Blocked by:** None (can start immediately).

**Status:** needs-triage

- [ ] The benchmark reference names a directory that exists in `<L3SF_HOME>`, and the sweep's Phase H comparison command runs as written.
- [ ] The T07 expectation states the reason the engine actually emits, or states that no fixed reason string is asserted; the sweep does not assert a string that no code produces.
- [ ] G6 asserts what `l3sf intake` actually does: the identity is mirrored into the feature directory and triage runs inline, so the ticket lands in a canonical state rather than at `needs-triage`.
- [ ] Phase B points at the surface that produces the artifacts — the off-engine MCP bridge (`l3sf_refine` then `l3sf_to_tickets`) — and states that the fork skills are host-side skills that refuse to run outside `l3sf run` / `l3sf tui`.
- [ ] The skill's command examples are commands that exist: every `l3sf <verb>` it shows appears in `l3sf --help`.
- [ ] A note in the skill records that the T07 source-absent trigger is prompt-level today, so a live sweep that does not see T07 records a gap rather than a bug in the state machine.

## Audit
