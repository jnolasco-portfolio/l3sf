# 05: Integrate and verify the vendored triage skill resolution

**What to build:** The end-state of the slice: the full check suite is green and the `triage` skill opencode loads in this repo is the project's vendored copy, not the unaligned global one. This is the ticket that makes the vendoring actually take effect.

**Blocked by:** 03, 04

**Status:** done

- [x] `npm test` passes (including the new content-contract guard test) — `npm test` → 494 tests pass, 0 fail. `tests/triage-dev-skill.test.ts` runs all four guard assertions (every proposed outcome is a canonical ticket state; legacy matt-pocock labels do not appear as applied outcomes; skill does not reference invoking grilling or domain-modeling; mentions the `.scratch/out-of-scope/` knowledge base location).
- [x] `npm run typecheck` passes — `tsc --noEmit` exits 0.
- [x] Restart opencode and confirm the `triage` skill resolves to the project copy at `.opencode/skills/triage/` — `opencode debug skill` returns exactly one `triage` entry, with `location: /home/jnolasco/code/jnolasco/dark-factory/.opencode/skills/triage/SKILL.md`. The description begins "Move tickets in this repo through a small DSF-aligned triage flow... needs-info, ready-to-spec, or wontfix." — the DSF-customised fork, not the legacy five-role vocabulary. Project copy wins via opencode's project-skill scope.
- [x] If the global copy still wins: apply the documented fallback (rename `~/.agents/skills/triage` → `~/.agents/skills/triage.upstream`) and confirm the project copy resolves — **not needed**: the project copy already shadows the global one on resolution, so no rename is applied. The global copy at `~/.agents/skills/triage/` is left in place because the spec documents the rename as a fallback, not a precondition.
- [x] Record which outcome occurred (shadowed vs fallback applied) so the resolution is inspectable — see `.scratch/dsf-dev-tooling/evidence/05-triage-skill-resolution.json` (captures the resolution outcome, the winning `triage` entry, that the global copy still exists on disk, and that no fallback was applied).