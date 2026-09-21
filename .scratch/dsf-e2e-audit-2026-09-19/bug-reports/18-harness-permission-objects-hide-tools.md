# Bug report: harness permission objects hide every tool from workers

## Summary

The DSF per-role permission blocks ship as opencode `permission` objects that
end in a `"*": "deny"` catch-all. In opencode v1.18.31 a `"*": "deny"` entry
**anywhere** in a tool's permission object makes opencode hide that tool from
the agent entirely — the specific `allow` entries never run. The RoleSub-agent
arguments surface this as "the `bash` tool is unavailable in this runtime
environment".

Every role that depends on a partially-allowed tool is broken:

- Implement (first bash user in the E2E): `bash` invisible → cannot run the
  test/typecheck scripts or `git commit`, so the T11 dispatch can never land.
- Refine: `write` invisible outside the strict allow-list → any spec write
  fails (masked earlier by ticket 17's engine-side hydration).
- Verify / Merge / CI: their `bash` allow-lists were equally unreachable from
  the start (never exercised yet in the audit loop).

Observed in the 2026-09-20 E2E, Phase D ticket 01 implement dispatch:
the worker wrote every file but reported "the bash tool is unavailable …
preventing execution of git commit"; its 4 output artifacts also failed
schema validation.

## Expected behavior

A role's allow-listed commands must actually be reachable (tool visible), and
everything outside the allow-list must still be denied. The old design had the
*safe but broken* semantics: only the catch-all `deny` was observed.

## Root cause

- `lib/engine/harness-permissions.ts`: `OPENCODE_CONFIG_CONTENT` shipped the
  per-role object tables verbatim (each ending in `"*": "deny"`).
- The seven `agents/dsf-*.md` frontmatter blocks mirrored the same objects.
- Probe matrix on opencode v1.18.31 `opencode run` proved the tool-hiding
  behavior is governable: flat `bash: allow` keeps the tool visible (and lets
  everything through); an object with `"*": "deny"` anywhere hides it (allows
  never run); removing the catch-all makes unmatched commands **allow** by
  default (unsafe). So least-privilege cannot be expressed in the permission
  object alone.

## Fix (ticket 18)

Two-layer harness:

- **Visibility (config + frontmatter):** `buildHarnessSpawnEnv` ships *flat*
  per-tool `allow`/`deny` strings — a tool is `allow` iff the role's block can
  allow anything for it. The seven `agents/dsf-*.md` frontmatter files mirror
  the flat surface (agent-level permission overrides config merges). A new
  `VERIFY_BLOCK` replaces verify's mistaken `READ_ONLY_BLOCK` mapping.
- **Gate (plugin):** `.opencode/plugins/dsf-gate.ts` loads via
  `OPENCODE_CONFIG_CONTENT.plugin` on every worker and enforces the real
  per-command tables from `DSF_ROLE`, evaluated by the pure module
  `lib/engine/harness-gate.ts`. Denies throw `DSF gate: …` so the command
  never executes.

Live probe (implement role, harness env): `git --version` executes; `rm -rf`
refused with `DSF gate: implement role may not run bash on ...`.

## Source location

- `lib/engine/harness-permissions.ts` (flat visibility + `DSF_ROLE` + plugin)
- `lib/engine/harness-gate.ts` (pure policy evaluator)
- `.opencode/plugins/dsf-gate.ts`
- `agents/dsf-*.md` (flat frontmatter visibility)
- `tests/engine/harness-gate.test.ts`, updated `tests/engine/dispatch-harness.test.ts`,
  rewritten `tests/agent-frontmatter-audit.test.ts`