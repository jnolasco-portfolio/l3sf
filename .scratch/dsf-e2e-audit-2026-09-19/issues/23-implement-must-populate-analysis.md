# 23: Implement worker emitted empty `implement_analysis` → T11 refused

Phase D ticket 01 implement on run16 (2026-09-21 09:43Z) returned an
envelope that extracted cleanly but had **no `implement_analysis`** block
— neither `commits: [...]` nor `scope_change: { ... }`. The dispatch gate
refused:

```
DISPATCH_REJECTED — transition T11 requires a populated
agent_result.implement_analysis (Implement must describe the commit it
made or the scope change that stopped it)
```

Ticket 20's blank-slate git re-init resolved the *git-history* half of
the implement stall (a worker that *can* commit), but it cannot force the
worker to actually commit something or to emit a `scope_change` block on
no-op. run16's LLM decided "no changes needed" for ticket 01 (Express
skeleton + `/healthz`) and returned an empty envelope.

**Found during E2E 2026-09-21 (run16).** Bug report:
`.scratch/dsf-e2e-audit-2026-09-19/bug-reports/23-implement-empty-analysis-block.md`.

**What to change:**

- `agents/dsf-implement.md` — Hard rule: every implement envelope must
  populate exactly one of `commits` (one entry, the SHA from
  `git rev-parse HEAD`) or `scope_change: { true, scope_change_reason }`.
  An honest "no changes" answer is `scope_change`, not an empty block.
- Generalize the discipline to `agents/dsf-refine.md`,
  `agents/dsf-review.md`, `agents/dsf-verify.md` for their respective
  analysis blocks.
- `tests/agent-frontmatter-audit.test.ts` — assert every DSF role agent's
  emit step carries an "always populate <role>_analysis" sentence.
- The dispatch engine already refuses empty `implement_analysis` for T11;
  no engine change.

**Blocked by:** None. (Depends on ticket 22 — refine must pass before
implement runs.)

**Status:** done

- [x] Hard rule in `agents/dsf-implement.md` (and generalize to refine / review / verify).
- [x] Audit test asserts the discipline sentence in every emit step.
- [x] tsc clean; full suite green.
