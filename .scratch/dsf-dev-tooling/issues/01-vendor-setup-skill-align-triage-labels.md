# 01: Vendor setup-matt-pocock-skills + Align Triage Labels to DSF States

**What to build:** Bring the `setup-matt-pocock-skills` dev skill into this repo at `.opencode/skills/setup-matt-pocock-skills/` (customizable, git-tracked, loaded by opencode), and rework `triage-labels.md` so the five matt-pocock triage roles map onto DSF canonical states (`ready-for-agent` → `ready-to-implement`, `ready-for-human` → `awaiting-human-decision`), keeping the one-string-per-role contract the `triage` dev skill expects. Update the vendored template, `docs/agents/triage-labels.md`, the `AGENTS.md` summary line, and add a `Triage role` glossary entry to `CONTEXT.md`. Add one consistency test.

**Status:** ready-to-implement

**Spec:** `.scratch/dsf-dev-tooling/spec.md`

- [ ] Seven source files copied from `~/.agents/skills/setup-matt-pocock-skills/` into `.opencode/skills/setup-matt-pocock-skills/`
- [ ] `triage-labels.md` (template + `docs/agents/triage-labels.md`) carries the five-role → DSF-state mapping (`needs-triage`, `needs-info`, `ready-to-implement`, `awaiting-human-decision`, `wontfix`)
- [ ] 13-state reference block present, labeled "reference, not role translations"
- [ ] `SKILL.md` Section B no longer claims label==name defaults; provenance note present
- [ ] `AGENTS.md` summary line refreshed to mapped vocabulary
- [ ] `CONTEXT.md` gains a `Triage role` entry
- [ ] `tests/triage-labels.test.ts`: exact five roles, values ⊆ `TICKET_STATES`, non-identity mapping, template == consumed doc
- [ ] `npm test` and `npm run typecheck` pass
- [ ] Restart opencode; `/setup-matt-pocock-skills` resolves to the project copy