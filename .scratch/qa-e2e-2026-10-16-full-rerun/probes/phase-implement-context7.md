# Probe: implement-phase context7 usage as intended (ADR-0017 library grounding)

**Sweep:** `qa-e2e-2026-10-16-full-rerun` · **Date:** 2026-10-17 · **Ticket:** 12 (FR-7), `/tmp/qa-todo-app`

## Intended contract (from `lib/engine/langgraph/prompts/l3sf-implement.md`)

1. Refine's research phase (ADR-0017) resolves external dependencies via
   context7 and renders them into the ticket preamble as
   `**Resolved Libraries:** name@version (context7_id)` plus a
   `**Research:** context7=N queries, web_search=N queries, anchors=N` stamp.
2. Implement consumes the preamble **read-only**: for each resolved library,
   verify the installed surface exposes the AC's symbol (fallback: read
   `node_modules/<name>/` types when `surface` is null). Implement never calls
   context7 itself; the binding that matters lives in spec.md
   `## External Dependencies`.

## Observed (live)

| Surface | Art | Result |
|---|---|---|
| Spec stamp | `.scratch/todo-app/spec.md` line 7 | `**Research:** context7=1 queries, web_search=0 queries, anchors=3` — research phase ran one live context7 query |
| Changelog provenance | spec `## Changelog` + audit `regenerate-research` note (evt at 16:17:53Z) | `provenance=context7=1 queries, web_search=0 queries, anchors=3` re-rendered from spec changelog at T06 |
| Implementer envelope (T11, first attempt) | audit evt-dispatch-0004 reason | *"Library grounding: spec External Dependencies is empty (Node built-ins only), no external packages to pin"* |
| Implementer envelope (T12, second attempt) | audit evt-dispatch-0009 reason | same grounding statement, restated verbatim |

## Verdict

**PASS — as intended.** The spec carries zero external packages (Node built-ins
only), so the correct implement-time context7 posture is a documented no-op,
and both implement dispatches emitted exactly that: the agent read the
grounding precondition, found `External Dependencies` empty, and recorded
"no external packages to pin" instead of inventing pins. The one context7
query that must run (refine research) ran and was stamped with provenance.
Node built-ins correctly produce no `**Resolved Libraries:**` line (contract:
"when present").

## Notes for the report

* No defect in the grounding chain. The T11/T12 process defects from this
  session are bugs 06–08 (commit-evidence integrity), independent of grounding.
