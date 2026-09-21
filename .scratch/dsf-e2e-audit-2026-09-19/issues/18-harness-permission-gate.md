# 18: Re-surface worker tools via flat permissions + a gate plugin

Every role that relies on a partially-allowed tool is broken on opencode
v1.18.31: a `"*": "deny"` entry anywhere in a tool's `permission` object hides
the tool entirely, so the allow-listed commands (implement's `bash`, refine's
`write`, verify/merge/ci's `bash`) were unreachable. The E2E hit this at Phase
D ticket 01: the implement worker wrote files but the `bash` tool was
"unavailable in this runtime environment", so it could never commit.

**Found during E2E on 2026-09-20.** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/18-harness-permission-objects-hide-tools.md`.

**What to build:**

1. `lib/engine/harness-permissions.ts`: `OPENCODE_CONFIG_CONTENT` now ships
   **flat** per-tool visibility (`allow` iff the role's block can allow
   anything for that tool) plus the gate plugin pointer and `DSF_ROLE` on the
   spawn env. Add a real `VERIFY_BLOCK` (verify was wrongly mapped to the
   read-only block).
2. `lib/engine/harness-gate.ts`: pure per-command evaluator over the role
   blocks — bash segments normalized (bin prefixes, `&&`/`;` chaining), first
   specific match wins, `*` catch-all is the deny fallback, `*` in path
   patterns does not cross `/`, the write surface restricted to
   `.scratch/<feature>/spec.md` for refine.
3. `.opencode/plugins/dsf-gate.ts`: `tool.execute.before` gate that throws
   `DSF gate: <reason>` when a tool call violates the role's policy.
4. `agents/dsf-*.md`: flatten the permission frontmatter to the same surface
   (agent-level permission overrides injected config merges, so both must
   agree).
5. Tests: `tests/engine/harness-gate.test.ts` (new), `tests/engine/dispatch-harness.test.ts`
   (new env shape + `DSF_ROLE`), `tests/agent-frontmatter-audit.test.ts`
   (flat-surface contract + gate parity).

**Blocked by:** None.

**Status:** done

- [x] Flat visibility surface in `OPENCODE_CONFIG_CONTENT` + `DSF_ROLE` + plugin pointer.
- [x] `VERIFY_BLOCK` replaces read-only mapping for verify.
- [x] Pure gate policy (`harness-gate.ts`) with unit tests.
- [x] Gate plugin live in workers (probe: git executes, `rm` refused).
- [x] Agent frontmatter flattened and audit rewritten.
- [x] Full suite green (753/753).