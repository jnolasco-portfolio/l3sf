# `body_quote` is checked after the dispatch, so a quoting slip costs a whole retry

**Status:** ready-for-agent

**Source:** `.scratch/qa-corridor-2026-10-22/REPORT.md` defect 21; ADR-0030 §3

**Blocked by:** None

**What to build:** Move the `body_quote` verbatim check to the point where the envelope is produced. On the opencode carrier that point is `submit_envelope`: the bridge reads the ticket, checks the quote against the same narrative region the engine checks, and rejects a non-verbatim quote inside the model's own loop. The engine's check stays as the authority.

**Why.** Triage must return a verbatim substring of the ticket. The schema only checks `min(16)`; the substring check runs after the dispatch, and a miss costs a full corrective re-dispatch (7–16 steps, 60–120 s on the carrier). Measured on the corridor: the model fails this check by wrapping a real sentence in quote characters the ticket does not contain, which the whitespace-normalizing check correctly rejects. Both carriers pay the same penalty. The check is right; the placement is expensive.

**Acceptance criteria:**

1. `lib/triage-quote.ts` owns the check: `ticketNarrativeText`, `normalizeQuoteText`, `isVerbatimQuote`. `lib/orchestrator-decide.ts` imports them instead of keeping a private copy, so the bridge and the engine cannot drift.
2. When `DSF_DISPATCH_ROLE=triage` and `DSF_TICKET_PATH` are both set, `submit_envelope` rejects an envelope whose `triage_analysis.body_quote` is not a verbatim substring of the ticket's narrative region. The result is an `isError` whose text names `triage_analysis.body_quote`, the normalized quote length, and says to copy one sentence exactly without adding quotation marks.
3. A verbatim quote passes and is written to `DSF_ENVELOPE_OUT` unchanged.
4. Without `DSF_TICKET_PATH`, or with a ticket that cannot be read or parsed, the check is skipped and the engine's own check remains the authority. A bridge that cannot read the ticket must not block a dispatch.
5. The carrier passes the dispatch's ticket path to the bridge as `DSF_TICKET_PATH`.
6. Tests cover: the wrapping-quotes failure, a verbatim quote, whitespace normalization, the no-ticket-path skip, and the carrier config carrying the path.
7. Corridor: triage on the opencode carrier reaches T02 in one dispatch where the previous run needed two, with the corrected quote visible in the trace as a rejected `submit_envelope` followed by an accepted one. Report steps, tokens and wall for the run.
8. Gates green: `npx tsc --noEmit` zero errors; `npm test` zero failures.

**Out of scope:** the corrective re-dispatch machinery for the native path (it stays), and any other envelope content check.

## Outcome

Landed as `lib/triage-quote.ts` (shared check), the triage branch in `submit_envelope`, and
`DSF_TICKET_PATH` through the carrier's MCP environment. `orchestrator-decide.ts` imports the same
helpers, so the bridge and the engine cannot drift.

Corridor evidence (AC 7): three carrier runs on fresh rebuilds of the same ticket. Run 3 rejected a
63-character wrapped quote at step 9 with `BodyQuoteNotVerbatim`, the model re-quoted the same
sentence without the wrapping marks, and the next `submit_envelope` was accepted — T02 on
`evt-dispatch-0001`, one dispatch, 11 steps, 120.2 s. The previous behaviour needed two dispatches
(16 + 8 steps, 180.4 s). Runs 1 and 2 quoted correctly on the first call (8 and 18 steps), which is
the residual cost this ticket does not address. Numbers in
`.scratch/qa-corridor-2026-10-22/REPORT.md` § "Run 7b".
