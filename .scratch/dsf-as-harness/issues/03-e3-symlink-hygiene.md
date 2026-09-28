# 03: E3 — `DSF_HOME` symlink hygiene via `realpathSync`

`DSF_HOME` is computed once at engine startup from the path to `bin/dsf.ts` resolved through `import.meta.url`, then `realpathSync`'d so symlinked installs (e.g. a shared `~/.dsf` pointing at one checkout, or `npm link`-style setups) resolve cleanly under env-var paths and paths used internally by the dispatch primitive.

**What to build:** A probe that runs the E1/E2/E4 logic through a `DSF_HOME` that is a symlink (created via `fs.symlinkSync` to a sibling canonical install), and asserts that role-prompt lookup, env-var construction, and skill/agent discovery all resolve to the same paths as they do for the canonical install. Catches the case where an implementation walks the *unresolved* symlink path and the opencode subprocess sees a different `DSF_HOME` than the engine's resolver.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The probe creates a symlinked `DSF_HOME` via `fs.symlinkSync` to a canonical install.
- [ ] Re-runs the role-prompt lookup code path against the symlink.
- [ ] Re-runs the E1 / E2 probes with the symlink as `DSF_HOME`.
- [ ] Asserts canonical-path and symlinked-path produce identical role prompts, env var contents, and per-role permission resolution.
- [ ] On failure, prints the path-mismatch error so the migration to symlink-tolerant lookups is unambiguous.

## Audit
