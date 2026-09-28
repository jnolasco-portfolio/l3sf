# 09: `boot-check` adjustments

`boot-check` is the engine's readiness gate. Under ADR-0001's copy-paste model it refused `missing-scaffold`, `tracker_unconfigured`, and `self-hosting`. Under the harness flow the `missing-scaffold` block is no longer load-bearing (the `## Agent skills` block is documentation, not engine input). The `tracker_unconfigured` check stays because the engine still resolves the tracker kind from `docs/agents/issue-tracker.md`. The `self-hosting` block goes away: the `--repo=<DSF_HOME>` argument pins identity, so dogfooding is legal.

**What to build:** `dsf boot-check` returns `{"kind":"ready"}` against a target that has only the four scaffold files and `docs/agents/issue-tracker.md`. It refuses `tracker_unconfigured` when the tracker file is missing. `dsf boot-check --repo=<DSF_HOME>` is allowed (dogfooding). `missing-scaffold` and `self-hosting` refusal codes are removed from the boot-check union.

**Blocked by:** 08 (`boot-check` is a verb and inherits the `--repo` plumbing)

**Status:** ready-for-agent

- [ ] `missing-scaffold` refusal code is removed from the boot-check types.
- [ ] `self-hosting` refusal code is removed from the boot-check types.
- [ ] `tracker_unconfigured` refusal code is kept and behaves identically to today.
- [ ] `dsf boot-check --repo=<DSF_HOME>` succeeds (dogfooding).
- [ ] `dsf boot-check --repo=<bare-tmp>` (no scaffold) refuses with `tracker_unconfigured`.
- [ ] `dsf boot-check --repo=<scaffolded-tmp>` succeeds with `{"kind":"ready"}`.
- [ ] Tests at the boot-check seam are updated to reflect the reduced refusal-code set.

## Audit
