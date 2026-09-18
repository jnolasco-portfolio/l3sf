# 11: Record intake refusals in `## Audit` (spec gap from review)

**What to build:** The handoff + orchestrator prompt both say "Failure at any sub-step produces an `intake.*` reason in `## Audit` and stops the workflow without a transition" (`agents/dsf-orchestrator.md:30`, `/tmp/dsf-handoff-2026-09-17.md`). The current `lib/orchestrator-intake.ts:intake()` returns the refusal to the caller without appending a `rejection` audit event — surfaced as the worst Spec-axis finding in the two-axis review of the recent-session diff (2026-09-17).

**Blocked by:** None (the design question below needs an answer before implementation, but ticket filing is independent)

**Status:** done

- [x] **Decision recorded: Path C.** Runtime-carrier handles the refusal case; `intake()` stays pure. The runtime attempts `appendAuditEventToTicket` after a refusal and catches any error.
- [x] `lib/orchestrator-intake.ts` — `intakeRefusalEvent` helper added (sibling of `intakeAuditEvent`); `event_type: "rejection"`, empty `transition_id`/`from_state`/`to_state` per ADR-0006
- [x] `lib/intake-runtime.ts` — `runProductionIntake` calls `intake(...)` then attempts `appendAuditEventToTicket(...)` with the rejection event in a try/catch; the refusal is returned to the caller either way
- [x] `agents/dsf-orchestrator.md` step 1 wording updated to match the implemented behaviour: "Failure at any sub-step produces an `intake.*` refusal reason, attempts to record it as a `rejection` audit event in `## Audit` (best-effort: silently skipped when the body lacks a parseable `## Audit` heading), and stops the workflow without a transition"
- [x] `docs/spec.md` §"Audit Log Requirements" updated — documents the empty-state exception for `rejection` events emitted by intake refusals and the best-effort nature (only `intake.already_in_flight` and `intake.audit_heading_missing` are recorded; `intake.not_a_dsf_ticket` is best-effort-skipped)
- [x] `tests/intake-runtime.test.ts` extended:
  - `intake.already_in_flight`: rejection is appended to the existing `## Audit` section (2 events: original transition + rejection)
  - `intake.audit_heading_missing`: rejection is recorded and `## Audit` is initialised; the orphan JSON line moves into the body section (preserved as text)
  - `intake.not_a_dsf_ticket`: file unchanged (best-effort skip; the existing test already asserts this)
- [x] `npm test` — 525 → 527 pass, 0 fail
- [x] `npm run typecheck` — clean

## Out-of-scope follow-up surfaced during implementation

The runtime's `appendAuditEventToTicket` initialises `## Audit` when the body is parseable but missing the heading. This means `intake.audit_heading_missing` is fully recorded (rejection event appended after `## Audit` is materialised). Only `intake.not_a_dsf_ticket` remains a partial deviation — the body has a non-DSF `Status:` value (`claimed`/`resolved`) that `readTicket` rejects, so the runtime catches the error and the refusal is returned without an audit record.

A future ticket could close this last gap by either (a) accepting the partial deviation as documented scope, or (b) introducing a `writeTicketContentAtomically`-style helper that materialises a DSF `Status:` line before appending the rejection (Path B's full materialisation, scoped to the runtime carrier).

**Resolved 2026-09-17 by reclassification (not (a) or (b)).** The recorded/skipped boundary is now guaranteed by `classifyIntake` instead of by accident: `intake.audit_heading_missing` and `intake.already_in_flight` are emitted only for bodies `parseTicketContent` accepts, and every audit-bearing body that fails that check — a wayfinder `Status: claimed` body carrying `## Audit`, a bare multi-line audit-event JSON object, or an event line that is loose-shaped but not fully valid — refuses with `intake.not_a_dsf_ticket`. The runtime's catch is therefore provably skip-only-on-`not_a_dsf_ticket`, matching `docs/spec.md` §"Audit Log Requirements" and `CONTEXT.md`. The orphan-detection protection from `247db2c` is unchanged: those bodies are still refused, never re-intaken as fresh tickets.

## The gap

`intake()` (lines 179–220 of `lib/orchestrator-intake.ts`):

```typescript
export async function intake(opts: IntakeOptions): Promise<IntakeOutcome> {
  const { body, sourceIdentity } = await opts.fetch();
  const classification = classifyIntake(body);
  if (classification.kind === "refusal") {
    return { kind: "refusal", reason: classification.reason };  // <-- no audit write
  }
  // ... writeMirror + appendAudit for the ready case ...
}
```

Three refusal reasons from `classifyIntake` (`lib/orchestrator-intake.ts:76–109`):
- `intake.already_in_flight` — `## Audit` heading present, ≥1 audit-shaped event line. The body is a DSF ticket mid-workflow.
- `intake.audit_heading_missing` — `## Audit` heading absent, but the body contains an audit-shaped JSON line. The body has lost its heading; this catches the anomaly.
- `intake.not_a_dsf_ticket` — `## Audit` heading absent, body matches the wayfinder signature (not a DSF ticket). The body is from a different workflow.

## The design question

`appendAuditEventToTicket` (`lib/ticket-file.ts:223–239`) calls `readTicket` → `parseTicketContent`, which throws `TicketParseError` if:
- no `Status:` line near the top
- unknown `Status:` value (not in `lib/state-machine.ts:TICKET_STATES`)
- malformed `## Audit` section

Concretely:

| Refusal | Body shape | `appendAuditEventToTicket` outcome |
|---|---|---|
| `intake.already_in_flight` | `## Audit` exists, has events | works (the file is parseable) |
| `intake.audit_heading_missing` | `## Audit` absent (heading was stripped); body has audit-shaped JSON | **throws** on `parseAuditLog` — the `## Audit` section is "malformed" from `parseTicketContent`'s perspective because the pattern (`/^##\s+Audit\s*$/m`) doesn't match |
| `intake.not_a_dsf_ticket` | wayfinder body (`Status: claimed\|resolved`, `Type:`, `Blocked by:`); may not have a DSF `Status:` line, no `## Audit` | **throws** on missing `Status:` or unknown state |

So a clean `await opts.appendAudit(mirrorPath, refusalEvent)` in `intake()` works for one of three refusal cases.

## Routing options

Three implementation paths; each gates different design questions. Pick one before implementing:

### Path A — best-effort, log-and-swallow

In `intake()`, on refusal, attempt `opts.appendAudit(...)` and swallow any error. Return the refusal to the caller either way.

```typescript
if (classification.kind === "refusal") {
  try {
    await opts.appendAudit(opts.identity, refusalEvent(opts, classification.reason));
  } catch {
    // Body lacks parseable ## Audit; spec deviation acknowledged but unrecoverable
  }
  return { kind: "refusal", reason: classification.reason };
}
```

Pros: simple, no new APIs. Records the only case where it can (`already_in_flight`).
Cons: silent failure for two of three refusal cases; the spec says "produces an `intake.*` reason in `## Audit`" without exception. This is a documented partial deviation.

### Path B — materialise `## Audit` before recording

For refusal cases where `## Audit` is missing or the body is not a DSF ticket, initialise the ticket shape first (Status + body + empty `## Audit`), then append the rejection.

Pros: spec fully satisfied; the ticket always carries the refusal event in `## Audit`.
Cons: substantial new code in `lib/ticket-file.ts` (a `writeTicketContentAtomically` call from inside the refusal branch), and the body for `not_a_dsf_ticket` may not have a DSF `Status:` value — we'd have to inject one (e.g. `Status: needs-triage` regardless of the wayfinder `Status: claimed|resolved` it carries). This *re-writes* a non-DSF body into a DSF-shape just to record the refusal, which may not be what the user wants.

### Path C — runtime-carrier concern, not intake concern

Keep `intake()` pure (returns refusal without writing); in `runProductionIntake` (`lib/intake-runtime.ts`), handle the refusal case explicitly:

```typescript
const outcome = await intake({...});
if (outcome.kind === "refusal") {
  try {
    await appendAuditEventToTicket(mirrorPath, refusalEvent(opts, outcome.reason));
  } catch {
    // best-effort
  }
}
return outcome;
```

Pros: `intake()` stays pure (per its existing contract — see the JSDoc-style comment "delegates to the pure composition"). Runtime-carrier side handles the disk-side concern.
Cons: still best-effort; same partial deviation as Path A. But the placement is cleaner: `intake()` tests don't have to deal with disk-side refusal recording.

## Recommendation

Path C. It keeps `intake()`'s pure-composition contract intact, surfaces the best-effort nature in the place that owns disk I/O, and matches the existing layering (intake-runtime.ts already owns `withTicketLock` concerns via `writeTicketContentAtomically` and `appendAuditEventToTicket`). The remaining spec deviation (refusal recorded only when body is parseable) is documented as a known limitation, with a Phase 2 follow-up if Path B's full materialisation is wanted.

## Acceptance criteria

- [ ] Decision recorded: Path A / B / C (recommendation: C)
- [ ] `lib/orchestrator-intake.ts` or `lib/intake-runtime.ts` modified per the chosen path
- [ ] `intakeRefusalEvent` helper added to `lib/orchestrator-intake.ts` (sibling of `intakeAuditEvent`); empty `transition_id`/`from_state`/`to_state` per ADR-0006
- [ ] `tests/orchestrator-intake.test.ts` extended: a test that asserts a `intake.already_in_flight` refusal produces a `rejection` event with the right shape (Path A/C only)
- [ ] `tests/intake-runtime.test.ts` extended: a test that asserts the refusal case writes the rejection to disk (Path C only) or swallows the error (Path A/C)
- [ ] `agents/dsf-orchestrator.md` step 1 wording updated to match the implemented behaviour ("produces an `intake.*` reason in `## Audit`" or "best-effort; returns the refusal to the caller if the body is unparseable")
- [ ] `docs/spec.md` §"Audit Log Requirements" updated if Path A/C is chosen to document the best-effort nature
- [ ] `npm test` and `npm run typecheck` — unchanged exit codes

## How to verify (after implementation)

1. `grep -n "intakeRefusalEvent" lib/orchestrator-intake.ts` — helper exists.
2. `npm test` — 525 → 526+ tests (the new refusal-recording test); all green.
3. `npm run typecheck` — clean.
4. `git diff agents/dsf-orchestrator.md docs/spec.md` — wording matches the chosen path.

## Out of scope

- Phase 2 work to materialise `## Audit` for unparseable bodies (Path B) is tracked separately if a future ticket demands it.
- The runtime carrier's `lib/intake-runtime.ts` already has the deps (`writeTicketContentAtomically`, `appendAuditEventToTicket`) — no new wiring needed.
- ADR-0006's "intake is pre-state-machine" rationale is unchanged; refusals are still pre-state-machine events.
