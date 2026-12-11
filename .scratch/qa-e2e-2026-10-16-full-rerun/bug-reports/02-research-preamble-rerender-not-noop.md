# Bug: research-preamble re-render is never a no-op and inserts a blank line

**Found during:** qa-e2e-l3sf rerun (Phase C2, live T06 on a bridge-authored ticket), 2026-10-16
**Component:** `lib/ticket-file.ts` (`upsertPreambleResearchLine`, `computeResearchProvenanceUpdate`)
**Severity:** low (cosmetic layout + a spurious audit event)
**Environment:** `/tmp/qa-todo-app`, `l3sf resume 01 --feature=todo-app` (T06 fast-forward), model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

A bridge-authored ticket's preamble is:

```
**Source:** .scratch/todo-app/spec.md
**Research:** context7=1 queries, web_search=0 queries, anchors=3
**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020
```

After T06 it is:

```
**Source:** .scratch/todo-app/spec.md

**Research:** context7=1 queries, web_search=0 queries, anchors=3
**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020
```

The value is identical; only the layout moves. `computeResearchProvenanceUpdate`
also returns `changed: true`, so the dispatch verb appends a redundant
`regenerate-research-…` `note` event to `## Audit`.

## Root cause

`upsertPreambleResearchLine` replaces the existing line with the empty string
(leaving `\n\n` between Source and the next field), then re-inserts the line
after the `**Source:**` match. The anchor regex is

```ts
/^(?:\*\*Source:\*\*|Source:)\s*.+?\s*$/m
```

`\s*` is greedy across newlines, so the match consumes the newline after the
Source value **and** the blank line the removal just created. Insertion then
lands after that blank line, producing the stray blank above `**Research:**`.

The `\n{3,}` → `\n\n` collapse runs on the post-removal string, before the
re-insert, so it cannot repair the result.

## Impact

- Cosmetic only. Every ticket's preamble is rewritten on the first T06 even when
  the value is unchanged, so "changed" is a false positive.
- `lib/spec-workflow/to-tickets.ts:163-168` states the bridge derives the
  research line from the spec precisely so "the first re-render [is] a no-op"
  (QA r3 Bug 05). It is not a no-op; the bridge's stated invariant does not hold.
- The redundant audit note inflates every ticket's `## Audit`.

## Reproduction (deterministic, no LLM)

`.scratch/qa-e2e-2026-10-16-full-rerun/probes/probe-render-defect.mts`:

1. Bridge-write `intent.md` → `spec.md` → ticket (preamble has `**Research:**`
   directly under `**Source:**`).
2. `computeResearchProvenanceUpdate({ specContent: spec, … })`.
3. Output: `changed: true`; `newPreamble` has a blank line between `**Source:**`
   and `**Research:**`, everything else identical.

## Acceptance criteria

- With a preamble whose `**Research:**` value already equals the spec-derived
  provenance, `computeResearchProvenanceUpdate` returns `changed: false` and
  `newPreamble === ticket.preamble`.
- Replacing a `**Research:**` line leaves no blank line where the old line was.
- The Source anchor stops at end-of-line (`\s*$` must not consume the following
  newline).
- No `regenerate-research-…` audit event is emitted when nothing changed.

## Resolution

