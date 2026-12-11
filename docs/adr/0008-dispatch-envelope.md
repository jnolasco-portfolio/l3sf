---
status: accepted
---

# Dispatch Envelope contract

A Worker's final result travels to the engine as a typed JSON document on stdout, wrapped in literal `<agent_result>...</agent_result>` tags. The dispatch primitive (ADR-0007) captures stdout, extracts the **last** such block, parses the inner JSON, and validates it against `DispatchEnvelopeSchema` — a Zod discriminated union keyed by `kind`. All other stdout (prose, logs, debug output) is discarded.

## Context

With opencode demoted to a CLI worker (ADR-0007, `opencode run --agent l3sf-<role> --prompt <rendered>`), the engine needs a wire format for a Worker's final result that is **independent of opencode's internal event stream** (spec ID #12): a crash, a log line, or an opencode version change must not corrupt what the engine reads, and the same carrier must work for any future provider (spec IDs #18–#20). The engine also needs to type-check the role-specific analysis block at the parse boundary rather than trust upstream prose (spec ID #13).

## Decision

The Sub-agent emits its final envelope as JSON inside `<agent_result>...</agent_result>` tags on stdout and exits. The dispatch primitive (`lib/engine/envelope.ts:extractEnvelope`) locates the **last** `<agent_result>...</agent_result>` pair — last-block-wins, so a Worker whose turn produced multiple draft blocks resolves to the block it settled on — parses the inner text as JSON, and validates it against `DispatchEnvelopeSchema`. Extraction and validation failures surface as `DispatchError` (`ENVELOPE_EXTRACTION_FAILED`, `ENVELOPE_VALIDATION_FAILED`).

The envelope has a shared **frame** every variant carries: `operation_id`, `ticket_id`, `agent`, `status` (`succeeded | needs_info | blocked | failed | human_decision_required`), `proposed_state`, `current_state_observed`, `reason`, `output_artifacts[]`, `evidence_refs[]`, `warnings[]`, `errors[]`, `created_at`. Each role block is the only field that differs by `kind`. The engine feeds the flattened projection (`FlattenedEnvelope`, via `flattenEnvelope` — the frame fields plus exactly one non-null per-role block) to the 13-step decision procedure in `lib/orchestrator-decide.ts`.

**The seven spec-named variants** key the union (`z.discriminatedUnion("kind", ...)`):

| `kind` | Per-role block | Produced by |
|---|---|---|
| `triage` | `triage_analysis` | Triage Worker (T01/T02/T03) |
| `refine` | `refine_analysis` | Refine Worker — proposes the spec at T06 |
| `implement` | `implement_analysis` | Implement Worker — T11 commit, or T12 scope-change stop |
| `review` | `review_analysis` | Review Worker — T17/T18/T19 verdict |
| `verify` | `verification_analysis` | Verify Worker — T20/T21/T23 |
| `merge` | `merge_analysis` | Merge Worker — T28/T29 |
| `human_gate` | `refine_approval` | `l3sf answer-gate` — a human decision answering one of the four gates (T08–T10, T24–T27) |

**Deviation from the spec (recorded per the "update the ADR if the implementation diverged" rule):** spec decision 9 names the seven variants above and leaves the CI slot null because inline CI was assumed to run through the engine shell (`lib/ci-runner.ts`). In the shipped engine there is an **eighth `kind`: `ci`**, carrying `ci_analysis`, whose audit actor is `l3sf-orchestrator` (an engine-shell concern). It is required by spec decision 23 — the smoke/replay harness drives canned envelopes end-to-end deterministically, without an LLM, a network, or a real opencode — and an engine-shell CI would re-execute the project's real test commands inside the harness, which is neither deterministic nor hermetic. T13 (pass) / T14 (retry) / T16 (human decision) still resolve the same transitions; the CI Worker (`agents/l3sf-ci.md`) is a first-class dispatch role bound to a provider like any worker.

**Per-role auto-injected instruction.** The dispatch primitive appends a one-line envelope instruction to every rendered worker prompt at dispatch time (`lib/engine/envelope.ts:ENVELOPE_INSTRUCTION`): "When done, emit your final agent_result envelope as JSON inside `<agent_result>...</agent_result>` tags and exit." The worker prompt files themselves are unchanged; the envelope contract lives in the engine, and role-specific procedure lives in the prompt.

## Considered options

- *File-on-disk carrier* — the Worker writes its envelope to a result file path passed as an argument; the dispatch primitive reads it after the subprocess exits. Rejected during planning: it couples the wire contract to the engine's filesystem layout; a crashed Worker can leave a half-written or stale result file that must be cleaned up before the next dispatch; and the out-of-band file is a second artifact to correlate and validate alongside the subprocess.
- *`--format json` event-stream capture* — invoke opencode in a structured event-stream output mode and read the final assistant message out of the stream. Rejected during planning: it ties the wire format to opencode's internal event stream (spec ID #12 names this as the thing to avoid), breaks the provider-agnostic seam (ADR-0007) because codex / claude-code would not share that stream shape, and couples the engine to opencode version churn.
- *stdout `<agent_result>` tags, last-block-wins* — chosen: any provider can pass a byte stream through, the engine owns the one-tag extraction rule, retries are handled naturally, and everything non-envelope on stdout is safely ignored.

## Consequences

- The carrier is provider-agnostic: a provider only needs to surface the worker's stdout; adding a second backend (ADR-0007) does not touch the envelope contract.
- `DispatchEnvelopeSchema` is the single source of truth for what each role block may contain. Adding a variant is three edits — one schema record, one union member, one `flattenEnvelope` switch arm — landed in one module (`lib/engine/envelope.ts`).
- A Worker that fills the wrong block (e.g. a Triage envelope carrying an `implement_analysis`, or a `kind`/block mismatch) fails validation at the parse boundary and is recorded as a `rejection` audit event with the ticket state unchanged — never silently flattened.
- Because extraction takes the *last* block, a Worker that prints multiple `<agent_result>` blocks as it reasons settles on its final envelope; the engine records the envelope it actually applied, and the raw extracted JSON is available to the dispatch verb for diagnostics.
- The flattened `Envelope` view became the only shape the retired hand-written `lib/agent-result.ts` validator fed the decision procedure — the cut-over (ticket 06) deleted that validator and its `AgentResult` type, so the Zod schema here is the single validated entry point between a Worker and the state machine (ADR-0007).
- Providers and verb handlers surface extraction/validation failure as a structured `DispatchError` code rather than raw text, keeping the CLI's refusal surface machine-readable.