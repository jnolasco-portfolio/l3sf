# 05: Integrate and verify the vendored triage skill resolution

**What to build:** The end-state of the slice: the full check suite is green and the `triage` skill opencode loads in this repo is the project's vendored copy, not the unaligned global one. This is the ticket that makes the vendoring actually take effect.

**Blocked by:** 03, 04

**Status:** ready-to-implement

- [ ] `npm test` passes (including the new content-contract guard test)
- [ ] `npm run typecheck` passes
- [ ] Restart opencode and confirm the `triage` skill resolves to the project copy at `.opencode/skills/triage/`
- [ ] If the global copy still wins: apply the documented fallback (rename `~/.agents/skills/triage` → `~/.agents/skills/triage.upstream`) and confirm the project copy resolves
- [ ] Record which outcome occurred (shadowed vs fallback applied) so the resolution is inspectable