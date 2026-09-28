# 04: E4 — No cwd-relative opencode state (fail closed)

The harness promises "no DSF implementation files in the target repo". A worker run by the dispatch primitive has the target as its cwd; if opencode writes session state, snapshots, or any internal data cwd-relative, those files leak into the target. ADR-0009 acceptance condition E4 is the fail-closed gate that proves the promise holds before the rest of the rollout merges.

**What to build:** A probe that runs `opencode run --dir=<empty-tmp> --prompt "noop"` (and the same with `opencode tui --dir=<empty-tmp>` exited cleanly) and asserts `find <empty-tmp> -newer <marker>` returns nothing new after the run. The test fails closed with an explicit mitigation instruction if any new file appears in the target.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The probe creates a fresh empty tmp directory as a marker.
- [ ] Runs `opencode run --dir=<tmp>` (and `opencode tui --dir=<tmp>` exited cleanly) against it.
- [ ] Asserts `find <tmp> -newer <marker>` returns no entries after the run.
- [ ] On any new file, the test fails closed with the explicit message: "E4: opencode wrote cwd-relative state to the target repo; the harness leaks DSF implementation files. Mitigation is required before T06 lands. Candidate mitigations: drive opencode via `OPENCODE_DATA_DIR` (or equivalent) to a global data dir, or refuse non-tmp working trees."
- [ ] T06 cannot land while this test fails; the gate is explicit in T06's blocker list.

## Audit
