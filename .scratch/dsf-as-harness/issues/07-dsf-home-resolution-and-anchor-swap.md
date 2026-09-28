# 07: `DSF_HOME` resolution + role-prompt anchor swap

The engine's role-prompt lookup, `package.json` config lookup, and any path tied to the engine's own install must not depend on `process.cwd()`. The single resolved anchor is `DSF_HOME`, computed once at engine startup as the directory containing `bin/dsf.ts` (from `import.meta.url`), run through `realpathSync` so symlinked installs resolve cleanly.

**What to build:** The engine resolves `DSF_HOME` at the top of `bin/dsf.ts` before any verb is dispatched, caches it for the lifetime of the process, and exposes it to the dispatch primitive and the opencode provider. Path lookups that previously walked `process.cwd()` (most notably role-prompt lookup) now walk from `DSF_HOME`. `process.cwd()` retains no role in engine internals; it survives only as the default value of `--repo` for verbs that accept it.

**Blocked by:** 06 (the dispatch primitive changes consume `DSF_HOME`)

**Status:** ready-for-agent

- [ ] `DSF_HOME` is computed once at engine startup from `bin/dsf.ts`'s `import.meta.url` and `realpathSync`.
- [ ] Role-prompt lookup in the dispatch primitive walks from `DSF_HOME` instead of `process.cwd()`.
- [ ] The provider's binary-resolution fallback (the `dsf.opencodeBin` lookup, if retained) walks from `DSF_HOME` instead of `process.cwd()`.
- [ ] Symlinked `DSF_HOME` resolves to the same paths as a canonical install under the E3 probe.
- [ ] Engine logs (or per-spawn log line) include the resolved `DSF_HOME` for human inspection.
- [ ] No engine path lookup walks `process.cwd()` anymore; the only remaining use of cwd is as the default target for `--repo`.

## Audit
