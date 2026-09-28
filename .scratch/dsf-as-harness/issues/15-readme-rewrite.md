# 15: README rewrite to the harness flow

The README is the adopter-facing guide. ADR-0001's copy-paste flow produced a four-step adopter install; the harness flow collapses it to a one-time-per-machine + per-target flow (`dsf init`, `dsf tui --scaffold`, `dsf run --prompt`). The README rewrite brings the doc in line with what the engine actually does.

**What to build:** README sections 1 (prerequisite skills), 2 (init factory), 3 (run factory), and 4 (human interaction) collapse to a one-time-per-machine setup and a per-target two-command flow. The bundle-copy section disappears. A migration hint for existing copy-paste adopters points them at the cleanup paths. The "DSF's own repo refuses to run the factory on itself" note is removed.

**Blocked by:** 11, 12, 13, 14 (final UX, glossary terms, ADRs all in place)

**Status:** ready-for-agent

- [ ] Sections 1 and 2 collapse to the one-time-per-machine install (`git clone`, `npm install`, `dsf init`, plus a one-line about exposing `dsf` on `PATH`).
- [ ] Section 3 collapses to the per-target flow (`dsf tui --scaffold`, `dsf run --prompt`).
- [ ] Section 4 (human interaction / gates) is unchanged in shape.
- [ ] The bundle-copy step is removed.
- [ ] A migration hint for existing ADR-0001 adopters points at the cleanup paths (delete `bin/`, `lib/`, the `package.json` edits, and `.opencode/{agents,skills}/dsf-*`).
- [ ] The "DSF refuses self-hosting" note is removed.
- [ ] All code-block commands in the README match the actually-shipped verbs (`dsf tui`, `dsf run --prompt`, etc.).

## Audit
