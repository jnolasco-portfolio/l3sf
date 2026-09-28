# 14: ADR-0009 + ADR-0001 supersession

ADR-0001 ("Distribution: per-project copy-paste") is the current distribution decision and the one this work supersedes. ADR-0009 records the new decision: single-install harness, per-target scaffold, the four opencode-integration acceptance conditions (E1–E4), and the consequences (drift evaporates for `agents/` / `skills/` / `bin/` / `lib/`; one-place upgrade; per-target scaffold refresh is plain text). `ADR-0001` is updated to `superseded by ADR-0009` mirroring the existing `ADR-0002` → `ADR-0007` precedent.

**What to build:** `docs/adr/0009-single-install-harness.md` exists with the standard ADR sections (Context, Decision, Consequences). `docs/adr/0001-distribution-copy-paste.md` carries a `superseded by ADR-0009` status header. Both ship in the same PR.

**Blocked by:** 11, 12 (final behaviours confirmed before ADR records them)

**Status:** ready-for-agent

- [ ] `docs/adr/0009-single-install-harness.md` exists with the Context, Decision, and Consequences sections.
- [ ] The four opencode-integration acceptance conditions (E1, E2, E3, E4) are recorded in the Consequences section.
- [ ] `docs/adr/0001-distribution-copy-paste.md` status header is updated to `superseded by ADR-0009`.
- [ ] `docs/adr/` numbering continues from 0009 (no collisions).
- [ ] No other ADRs are changed.

## Audit
