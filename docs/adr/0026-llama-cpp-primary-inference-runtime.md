---
status: accepted
---

# llama.cpp as the primary inference runtime; flat per-role schemas + two-phase tool loop

The LLM-driven subgraphs (triage, refine, implement, review, verify, research) no longer drive `tools` and `response_format` on the same model request. Every tool-loop turn is split into a **tool phase** and a **parse phase** against the same OpenAI-compatible wire (terminology per ADR-0029):

- **Tool phase.** `ToolLoopAgent` with `tools` and `instructions`; no `output` → `response_format` is never set, so llama.cpp serves tool-call turns.
- **Parse phase.** `generateText({ model, messages: loop.responseMessages, system: instructions, output: Output.object({ schema: <role's flat arm> }) })` with **no `tools`**, so `response_format` is the only structured field on the wire.

The shared helper lives at `lib/engine/langgraph/typed-tool-loop.ts`. Each subgraph's `output:` is a single flat per-role arm (`RoleEnvelopeSchema[role]`), never the union.

## Context

`dsf run --prompt="Add a greeting endpoint..." --feature=hello-world` failed end-to-end against local llama.cpp (Lemonade, `localhost:13305`) because every tool-loop turn sent `tools` + `response_format` together. Probes (probe A/B in `.scratch/qa-e2e-2026-10-09/`):

| Wire shape | Qwen3.6-35B (Lemonade) | Gemma-4-12B (Lemonade) |
| --- | --- | --- |
| tools only | works, correct tool calls | works, correct tool calls |
| tools + `Output.object({ schema: DispatchEnvelopeSchema })` | **400 `failed to parse grammar`** (0.0s) | compiles, but **blocks tool calls**; emits a Frankenstein envelope (`kind: implement` + `triage_analysis` + all-zeros `commit_sha`) → schema reject |
| flat arm schema, **no tools** | **200 compiles + generates** (probe A) | n/a (flat-alone compile proven) |
| flat arm schema + tools | **400 grammar, 0.0s** (probe B) | untested; same class as union+tools |

The grammar failure is the *coexistence* of `tools` + `response_format`, independent of schema size or union vs. arm. Two structural moves are required and neither alone is sufficient:

- **O3a (two-phase loop).** The only way to keep `response_format` off the tool turns is to never co-send them. `prepareStep` cannot strip `response_format` per step (verified in `ai` 7.0.137 dist: read from `output?.responseFormat` on every `doGenerate`).
- **O3b (flat per-role arms).** The union's `oneOf` grammar compiles but Gemma emits incoherent envelopes against it (wrong `kind` and missing arms). A single flat object schema for the role the subgraph actually serves compiles and produces a coherent shape.

ADR-0012 (accepted) rejected per-role schemas, citing the union as a single parse boundary. That decision is preserved as the *union's role* — the union is still the single source of truth for "what an envelope is" and is what downstream consumers (cassette, dispatch, refine/implement github-path) validate against. Per-role arms are *exported* from the same module and *composed into* the union. There is no schema duplication: the arms are the union's inputs.

## Decision

### 1. llama.cpp (Lemonade, OpenAI-compatible wire) is the primary inference runtime

The provider routing is unchanged (`openai/` via `DSF_OPENAI_BASE_URL` at `lib/ai/provider.ts:111`). What changes is the contract every subgraph's wire shape must satisfy:

- One request = `tools` **or** `response_format`, never both.
- Model-facing structured output is always a single flat object schema, never a union.
- Token budget is pinned by ADR-0027 (131072).

### 2. `lib/engine/langgraph/typed-tool-loop.ts`

A shared helper `runTypedToolLoop({ model, tools, instructions, prompt, schema, retry?, correctivePrompt? })`:

- Tool phase: `new ToolLoopAgent({ model, tools, instructions })` → `agent.generate({ prompt })`. No `output`. `response_format` is absent.
- Parse phase: `generateText({ model, system: instructions, messages: [...loop.responseMessages, { role: "user", content: <finalize-instruction> }], output: Output.object({ schema }) })`. No `tools`. `response_format` is the only structured field.
- `responseMessages` from the tool loop contains only assistant/tool messages (it does not include the original user prompt or system). The parse phase re-attaches `system: instructions` and appends a finalizing user message so the model can resolve the schema.
- Parse failure (`NoObjectGeneratedError.isInstance`) in the parse phase → optional `correctivePrompt?` re-runs the parse phase once with the corrective message appended; without it, the error propagates and the dispatch refuses. The corrective round is a parse-phase-only retry (matches the existing refine corrective semantics: re-prompt, re-parse, no tool re-run).
- `withTransientRetry` wraps each phase independently (transient TIMEOUT/RATE_LIMITED, exponential backoff, `retryDelayMs` configurable).

### 3. Flat per-role arms

`lib/engine/envelope_impl/schemas.ts` exports the arms that compose the union:

- `export const RoleEnvelopeSchema: Record<EnvelopeKind, ZodType>` keyed by `triage | refine | implement | ci | review | verify | merge | human_gate`.
- The 8 arm consts (`TriageEnvelopeSchema` … `HumanGateEnvelopeSchema`) become exports. The union (`DispatchEnvelopeSchema`) is unchanged; it is composed from the same exported arms.

The union stays authoritative at `bin/dsf-cassette.ts:158/200`, `lib/engine/seams/refine-github-path.ts:429`, `lib/engine/seams/implement-github-path.ts:410`, and `lib/engine/envelope.ts:13` (the public barrel re-exports both schemas and transformers). Per-subgraph state types keep `envelope: DispatchEnvelopeSchema.nullable()` — a flat arm `z.infer<RoleEnvelopeSchema[role]>` is assignable to the union, so no state shape change is required downstream.

### 4. Six subgraphs in scope

`triage`, `refine`, `implement`, `review`, `verify`, `research` all switch to the shared helper. Each subgraph:

- `output: Output.object({ schema: RoleEnvelopeSchema[role] })` (the flat arm).
- The bespoke `toolLoopNode` is deleted; the helper is called with the role's flat arm schema, instructions, prompt, and tools.
- The role-specific `TOOL_LOOP_PROMPT` stays in the subgraph (it is the role's own user prompt for the tool phase) and is passed through.
- Post-parse port (cross-field invariants, missing-analysis fallbacks, status auto-correct) is **unchanged** for review/verify — only the wire shape changed. Implement keeps the live `evidence_refs` fallback (current behavior); the dead kind/commit_sha auto-fixes (rejected at parse by the flat schema) are deleted alongside this rewrite.

### 5. Subgraph-specific deletions

Dead under the flat-arm schema (the kind literal / git-SHA refine now rejects at parse):

- `verify.ts` — kind auto-correct (70–73), missing `verification_analysis` fallback (88–99).
- `review.ts` — kind auto-correct (68–71), missing `review_analysis` fallback (89–97).
- `refine.ts` — emit-side kind auto-correct + injected `refine_analysis` (182–193), bespoke corrective agent (142–149) → generalized as `correctivePrompt?` on the helper.
- `implement.ts` — dead kind/commit_sha auto-fixes (49–58). Live `evidence_refs` fallback kept.

Status auto-corrects (verify:78–83, review:78–84) stay as small post-checks after the envelope parse.

### 6. Empirical gate (ADR-0024, ADR-0010 pattern)

The change is verified end-to-end against local llama.cpp before sign-off:

- Lemonade Gemma-4-12B: the tool phase emits a real tool call; the parse phase compiles and parses a clean flat envelope.
- Lemonade Qwen3.6-35B: both phases compile (probe A already proves the parse-phase wire = 200); the tool phase must now show tool calls instead of the 400 grammar failure.
- A `dsf run --feature=hello-world --prompt=...` smoke reaches the parse phase on at least one of the two models without grammar 400.

## Consequences

- **Union remains the single parse boundary** for downstream consumers. The per-role arms are inputs to that union, not a parallel definition.
- **Two model calls per subgraph run** (one in the tool phase, one in the parse phase) instead of one. Net: ≈2× model-call cost per role, accepted in exchange for local-inference compatibility.
- **`research.ts`** is in scope. The handoff's plan omitted it; it is the first step `dsf-refine` runs via `skill_run('dsf-research', ...)`, so without it the end-to-end `dsf run` flow is still broken on Lemonade.
- **Test re-sequencing.** Queue models go from one entry to two phases. The existing single-entry queue still works (the stub repeats the last entry), but `calls.length` assertions move from 1 → 2, and `makeSpecWritingModel` (refine) moves from 2 → 3. Wrong-kind envelopes (verify:310, review:285, refine:638) become parse-rejection assertions against the flat arm (the kind literal is "verify"/"review"/"refine"; a triage-kind JSON fails the arm's `kind` literal at parse).
- **No union duplication.** The arms are exported from `envelope_impl/schemas.ts` once and reused; the union is composed from those same arms.
- **No changes** to cassette, replay, dispatch wiring, or any consumer that reads the envelope as a union. The `envelope.ts` barrel re-exports both the union and the per-role arms.

## Out of scope (deferred to a future ADR)

- **O3c — ticket body in the prompt.** Needed to make freellmapi `auto` route (`dots-studio/dots-3-note-preview:free`) stop hallucinating `body_quote`. O3a+O3b does not fix that route.
  - **Resolved 2026-10-10.** O3c was deliberately not adopted. The hallucination was addressed in place by (a) a read-first precondition + verbatim rule in the role prompt (`lib/engine/langgraph/prompts/dsf-triage.md`, `lib/engine/langgraph/agents/triage-agent.ts`, `lib/engine/langgraph/subgraphs/triage.ts` `TOOL_LOOP_USER_PROMPT`), and (b) turning the orchestrator's body_quote guard into a recoverable `retry_with_corrective` decision variant (`lib/orchestrator-decide.ts` step 9a → `kind: "retry_with_corrective"`, dispatched via `lib/engine/verbs/dispatch.ts`). The `read_file` tool stays the source of truth for the body content. A hallucinated `body_quote` triggers a corrective re-dispatch instead of a terminal refusal; that corrective prompt inlines the body (≤4096 chars) so a weak route can quote without a tool call. O3c (inline body in the *initial* prompt) remains unnecessary.
  - **`requireToolCall` is not enabled on triage.** The `requireToolCall` option exists in `lib/engine/langgraph/typed-tool-loop.ts` (with a `NoToolCallError`), but forcing it on triage caused terminal refusals on weak routes; it stays opt-in and is currently off. The safety net is the corrective retry, not a hard precondition failure.
  - **Model-route compatibility (2026-10-10).** With the 8 KB triage role prompt and the four-tool set (`read_file`, `search_files`, `search_content`, `write_todo`), structured `tool_calls` are emitted reliably by `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` via Lemonade, and by Anthropic/OpenAI routes. The `Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS` quantization degrades to text-form tool invocations on the same prompt. Library updates (`@ai-sdk/openai` 4.0.91, `@ai-sdk/anthropic` 4.0.78, `@langchain/langgraph` 1.4.21) did not change this; the constraint is the model route, not the AI SDK. Triage's tool surface is the full four; weak routes are served by the corrective retry.
- **Schema-enforcing free routes.** `gemini-2.5-flash` on freellmapi makes tool calls and verbatim quotes but the gateway does not enforce schema, so it emits partial envelopes. Different fix; not part of this ADR.
- **Folding `research.ts` into typed-tool-loop** is a code-shape change, not a contract change, and is in scope here. The "research" role is not a new kind — it produces a `ResearchArtifact` that refine embeds; it does not produce a `DispatchEnvelope`.

## Design record

The implementation brief (acceptance criteria, file list, per-test changes) is in `/home/jnolasco/.opencode/plan/dsf-o3a-o3b-two-phase-tool-loop.md`. The empirical probes are in `.scratch/qa-e2e-2026-10-09/`. The compatibility bug report is `.scratch/qa-e2e-2026-10-10/bug-reports/01-llm-grammar-compatibility.md` (closed; the constraint is server-side, not a DSF defect).
