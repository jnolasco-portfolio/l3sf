# 01: Stop writing trailing-comment lines to .gitignore in `l3sf setup`

**What to build:** Fix the two `.gitignore` writers in `lib/engine/verbs/setup.ts` so the lines they append actually match. Git does not support trailing `#` comments in `.gitignore`: the entire line, including the whitespace and `#...` suffix, becomes the pattern, so the entry never ignores the file it names.

- `appendEnvGitignoreEntry` (`lib/engine/verbs/setup.ts:110`): emits `/.env  # Local secrets; copy .env.example and fill in` (L119).
- `appendPerTargetGitignoreEntry` (`lib/engine/verbs/setup.ts:404`): emits `/.opencode/opencode.json  # L3SF runtime artifact; machine-specific path` (`PER_TARGET_GITIGNORE_LINE`, L408-409).

Move each comment onto its own line above the pattern (or drop it), e.g.

```
# L3SF runtime artifact; machine-specific path
/.opencode/opencode.json
```

**Why:** The generated entry never ignores the file it names. A target repo therefore accumulates an untracked `.opencode/opencode.json` whose content bakes in an absolute `$L3SF_HOME` path — exactly the machine-specific leakage the entry exists to prevent — and `.env` is not actually ignored, so `cp .env.example .env` risks committing secrets. The idempotency guards (`startsWith("/.env")`, `startsWith("/.opencode/opencode.json")`) stay correct with the comment on its own line.

**Source:** Found during the ADR-0029 vocabulary sweep (commit `891bcdd` session). L3SF's own root `.gitignore` carried the same three broken lines; fixed in the commit that filed this ticket.

**Blocked by:** None

**Status:** done

## Changes

- `lib/engine/verbs/setup.ts`
  - `appendEnvGitignoreEntry`: write `# Local secrets; copy .env.example and fill in` on its own line, then `/.env`.
  - `appendPerTargetGitignoreEntry`: change `PER_TARGET_GITIGNORE_LINE` (or the emitted block) so the comment is a separate line and the pattern line is the bare path.
- `tests/setup.test.ts`
  - L1609 asserts `/\/\.opencode\/opencode\.json\s+# L3SF runtime artifact; machine-specific path/`; L1658 counts occurrences with the same regex. Update both to the new two-line shape.
  - Strengthen at least one assertion so the emitted entry is proven effective rather than merely present: assert the pattern line equals the bare path with no trailing `#`, or shell out to `git check-ignore --no-index .opencode/opencode.json`.

**Out of scope:** L3SF's own root `.gitignore` (fixed); `.opencode/.gitignore` (no inline comments).

## Acceptance

- `l3sf setup` writes `/.opencode/opencode.json` and `/.env` as bare patterns, comments on their own lines.
- In a scaffolded target, `git check-ignore --no-index .opencode/opencode.json` and `.env` both report a matching rule.
- `tests/setup.test.ts` passes with the updated expectations.
- `npx tsc --noEmit` clean; full suite green.
- No behavior change beyond the emitted `.gitignore` text.

## Comments
> *Filed from the ADR-0029 sweep session. Heavy scope (`lib/`) — routed through the upstream five-role state machine.*
> *Implemented: both writers now emit the comment on its own line above the bare pattern. Assertions in `tests/setup.test.ts` strengthened to require the bare `/.env` and `/.opencode/opencode.json` lines. Verified with `git check-ignore --no-index` on a scaffolded repo: the new shape matches, the old shape did not.*

## Audit

### Reconcile (2026-10-29)

Implemented. `lib/engine/verbs/setup.ts` writes each `.gitignore` comment on its own line, since `.gitignore` has no trailing-comment syntax.
