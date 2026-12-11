# Changelog

## 2026-12-11 — QA end-to-end sweep: 26 of 26 drivable transitions

A full sweep against a dummy todo CLI, driven by the `l3sf-qa-e2e` skill: 14
transitions live against a local model (triage's three outcomes, refine and both
human gates, implement → CI → review → verify → merge), the 12 forced paths
through the deterministic matrix, all 7 read verbs clean, and all 8 off-engine
bridge scenarios green. Two findings were filed, neither an engine defect:
refine applies T06 to a ticket with no lift surface instead of T07, and the
sweep skill's contract has drifted from the engine in four places. Report,
evidence and recording: `.scratch/qa-e2e-2026-12-11/`.

## 2026-12-11 — Renamed to Local LLM Software Factory (L3SF)

The project was previously called Dark Software Factory. "Dark" implies
an unattended, lights-out factory, which is the opposite of this design: two
mandatory human gates. The new name says what it is.

The rename is complete: CLI (`l3sf`), environment variables (`L3SF_*`), skill
prefix (`l3sf-*`), MCP tools (`l3sf_refine`, `l3sf_to_tickets`), config file
(`l3sf.config.json`), and every document. `openai/agnes-2.5-flash` remains the
default model route.

## 2026-10-24 — Corridor complete: carrier-only path

All five model-loop roles (triage, refine, implement, review, verify;
research nested inside refine) now run
on the opencode carrier. The native LangGraph loop, guard stack, corrective
re-parse, and context-compaction policy were deleted. A fresh corridor target
was driven end-to-end `T02 → T06 → T08 → T11 → T13 → T18 → T20 → T26 → T28` in
115 steps across five dispatches, with zero `Unknown tool` lines. All corridor
tickets are closed. `npm test` and `tsc --noEmit` are clean.

## 2026-10-24 — Bridge readiness gate

The first tool call of every dispatch failed with `Unknown tool` because the MCP
bridge had not finished connecting when the prompt was sent. The carrier now
starts a private `opencode serve --port 0`, polls `GET /api/mcp` until the
bridge reports `connected`, then sends the prompt with `run --server`.

## 2026-10-14 — QA end-to-end sweep: implement and verify fixes

The implement role now lands `T11` reliably (`ready-to-implement` →
`ready-for-ci`). The verify dispatch consistently emits envelopes where
`result: "passed"` matches every criterion status, enforced by
`validateVerificationAnalysis` in `lib/verify-analysis.ts`.

## 2026-09-28 — Envelope as tool input

The envelope is a tool input (`submit_envelope`) validated against the role's
zod schema at call time, not parsed from text at the end of a turn. Malformed
envelopes are rejected in the tool result so the model corrects in its own
loop. Prompts no longer carry `<agent_result>` wrapping instructions. See
ADR-0012.

## 2026-09-27 — Off-engine spec-workflow bridge

A third MCP tool set (`SPEC_WORKFLOW_TOOL_NAMES`) ships alongside the read-only
and state-mutating sets. `l3sf_refine` and `l3sf_to_tickets` write
`.scratch/<feature>/spec.md` and per-ticket files off-engine; the bridge does
not transition state and does not relax the precondition guard. See ADR-0028.
