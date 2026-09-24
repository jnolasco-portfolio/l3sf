---
status: accepted
---

# Typed envelopes via Output.object (no `<agent_result>` extraction)

The LLM-driven subgraphs no longer emit text on stdout and have the engine
extract an envelope from it. Each workflow subgraph's tool-loop node parses
the model's emission directly through the Vercel AI SDK
`Output.object({ schema: DispatchEnvelopeSchema })`, producing the typed
`DispatchEnvelope` in-process. The text-extraction pipeline
(`lib/engine/envelope_impl/extractor.ts`) and the bounded repair loop
(`lib/engine/langgraph/repair.ts`) are deleted.

## Context

ADR-0008 defined the wire contract as a JSON document wrapped in literal
`<agent_result>...</agent_result>` tags on a worker's stdout, with
extraction + validation at the dispatch boundary. ADR-0011 moved execution
in-process (LangGraph subgraphs), but the subgraphs still *generated text*
whose envelope the emit node extracted — the extractor survived as a
prompt-following compromise: the model was told to wrap its envelope in
`<agent_result>` tags, and `extractEnvelope` located the last block, parsed
it, and repaired common LLM noise (JSON-in-code-fence, scalar-string array
fields, unmatched closers). That pipeline existed to tolerate a text
channel; once the LLM drives the subgraph's *model slot* directly, there is
no text channel to tolerate:

1. **The repair loop institutionalized malformed output.** `repair.ts`
   fed `ZodError.issues` back into the next tool-loop turn (spec US 8-9,
   Decision 9) with a retry budget and a `human_decision_required` refusal
   at exhaustion. In practice that loop hid stochastic emission defects
   instead of surfacing them, and its "give up" envelope was an invented
   status the rest of the engine had to special-case.
2. **Text extraction is a data-loss seam.** Round-tripping the envelope
   through a string and a reparsing step discards type information and
   invites drift between what the model emitted and what the engine
   consumed (ADR-0008's "raw extracted JSON available for diagnostics"
   survived only as an untested convenience).
3. **The SDK already owns parse + validate.** `Output.object` runs the
   model's final emission through `JSON.parse` and the Zod schema in one
   step and throws `NoObjectGeneratedError` on failure. Reimplementing
   that in the engine duplicated SDK behavior.

## Decision

Each LLM-driven subgraph (triage, refine, implement, review, verify) is now
the skeleton `toolLoop → emit` (the plan and repair/give-up nodes are
deleted). The `toolLoop` node constructs `ToolLoopAgent` with
`output: Output.object({ schema: DispatchEnvelopeSchema })` and returns the
parsed, schema-validated `Envelope` into subgraph state; the `emit` node
passes it through (writing the refine spec sidecar from the typed
`refine_analysis`).

- **Structural validation** is entirely `DispatchEnvelopeSchema` — the
  discriminated union is the single parse boundary (unchanged from
  ADR-0008, but now applied by the SDK at the model-output boundary).
- **Cross-field invariants** are enforced after the schema parse, inside
  the toolLoop node:
  - implement — already schema-enforced via `ImplementAnalysisSchema.refine()`
    (commit ⇒ non-null git-SHA `commit_sha` + null `scope_change_reason`;
    scope-change stop ⇒ null `commit_sha` + non-empty reason).
  - review — `validateReviewAnalysis` (approved ⇒ no blocking findings;
    changes_requested ⇒ ≥1 blocking; human_decision_required ⇒ no blocking).
  - verify — `validateVerificationAnalysis` (passed ⇒ every criterion
    passed; failed ⇒ ≥1 failed; blocked ⇒ no failed, ≥1 not_run/blocked).
  - A violation throws a plain `Error` from the toolLoop node.
- **Failure surface.** Parse/schema failures (`NoObjectGeneratedError`),
  post-parse contract violations, and wrong-`kind` envelopes all throw out
  of the toolLoop node; the dispatch verb maps non-`DispatchError` throws to
  `DISPATCH_FAILED`. There is no repair retry: a malformed emission fails
  the dispatch.
- **Prompt contract.** Prompts say "return your final typed envelope
  object" — no `<agent_result>`; `ENVELOPE_INSTRUCTION` stays exported as a
  deprecated constant but is no longer appended by `renderPrompt`.
- **Deterministic roles unchanged.** merge/ci never consult the model;
  `ENVELOPE_EXTRACTION_FAILED` is retained as a `DispatchErrorCode` solely
  for the deterministic replay path where a cassette holds malformed JSON.
- **`DispatchErrorCode` pruned.** `ENVELOPE_VALIDATION_FAILED` and
  `RATE_LIMITED` have no producers anymore (the extractor was their last
  source; ADR-0011 had already removed `TIMEOUT`). Rate limiting is handled
  by `withTransientRetry` at the model-call site
  (`lib/engine/langgraph/transient-retry.ts`), which still wraps each
  toolLoop `generate` (ADR-0010's backoff, 3 attempts).
- **Replay.** Cassette models return the canned envelope as raw JSON (no
  `<agent_result>` wrapper), fed through the subgraph's model slot and
  parsed by `Output.object` — the replay path exercises the same parse
  boundary as production.

## Considered options

- *Keep extraction, harden the repair loop* — rejected: no prompt-following
  contract can be as reliable as a typed parse boundary, and the repair
  loop's "give up" envelope complicated downstream states for a defect
  class the parse boundary eliminates.
- *`Output.object` per-role schemas* — rejected: the single
  `DispatchEnvelopeSchema` union is already the canonical vocabulary
  (ADR-0008); per-role schemas would duplicate it and re-introduce
  kind/block mismatch bugs.
- *Schema `.refine()` for the review/verify contracts* — rejected: the
  shared `validateReviewAnalysis`/`validateVerificationAnalysis` helpers are
  consumed by envelope-formatting and CLI paths that expect the looser
  schema shape; enforcing the contract in the subgraph keeps one behavior
  for all consumers while still refusing contract-violating emissions.

## Consequences

- The envelope reaches the engine as a typed object from the SDK's parse
  boundary; the emit nodes and decision procedure never see a raw string.
- A malformed or contract-violating emission is a hard dispatch failure
  (`DISPATCH_FAILED` at the verb) — visible in the audit trail, not masked
  by a silent repair turn.
- Diagnostic value is preserved: `NoObjectGeneratedError` carries the
  offending text and the SDK parse diagnostics on `cause`.
- The engine's delete-list shrinks by two modules and ~800 lines
  (`extractor.ts` 779 lines, `repair.ts` 81 lines plus its unit test), and
  the rebuild drop/`skill-registry`/scaffold story (ADR-0011) no longer
  needs to ship either.
- ADR-0010's classification of "no-envelope vs malformed" is obsolete for
  LLM-driven roles; the deterministic replay path keeps
  `ENVELOPE_EXTRACTION_FAILED` for malformed cassettes.
- Cross-field contracts for review/verify now live in the subgraph toolLoop
  nodes — they must be ported alongside any future role subgraph rather
  than living in `schemas.ts`.

## Cross-references

- **ADR-0008** — the `DispatchEnvelopeSchema` union, frame fields, and
  flattened projection are unchanged; the `<agent_result>` stdout wire
  contract and `extractEnvelope` are superseded by this ADR.
- **ADR-0010** — its extraction-layer classes are obsolete; the transient
  retry backoff survives unchanged at the model-call site
  (`withTransientRetry`).
- **ADR-0011** — this ADR is the completion of the in-process migration:
  the last text-carrier step (envelope extraction) is replaced by the SDK's
  typed parse boundary. Its claim that extraction/validation still happen
  via `ENVELOPE_VALIDATION_FAILED` is superseded here.