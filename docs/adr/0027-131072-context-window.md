---
status: accepted
---

# 131072-token context window for local llama.cpp inference

The local llama.cpp server runs with `--ctx-size 131072`, and L3SF budgets prompt + schema + tool-loop history within 131072 tokens.

## Context

ADR-0005, ADR-0016, and ADR-0018 all reference "128k" as the local LLM context window the workflow targets. The reference is loose: 128k is the marketing number, the actual `llama.cpp` server parameter is `131072` (2^17). The probe work in `.scratch/qa-e2e-2026-10-09/` shows the existing system runs the server without an explicit `--ctx-size`, falling back to the build default, which truncates long tool-loop histories mid-run and corrupts the conversation window the agent sees.

Two scopes are covered:

- **Server scope.** The runtime L3SF runs against (`lemonade-server` or the user's local llama.cpp fork) must be started with `--ctx-size 131072`. Anything smaller is below the budget ADR-0016/ADR-0018 assume; anything larger is not supported by the 4-bit quantized GGUF builds L3SF uses today.
- **L3SF scope.** The agentic subgraphs (triage, refine, implement, review, verify, research) must budget their prompt, schema, and tool-loop history within 131072 tokens. Overage is the only failure mode the test harness cannot reach: it would surface as a silent truncation (the server drops the oldest context) and a degraded envelope.

## Decision

### 1. Server: `--ctx-size 131072`

`lemonade-server` is launched with `--ctx-size 131072` (or the equivalent `LLAMA_ARG_CTX_SIZE` env var if the launcher is wrapped). The number is the actual byte/token budget, not the marketing "128k". This is a deployment contract, not a code change in L3SF.

### 2. L3SF budgets prompt + schema + tool-loop history within 131072

The two-phase loop (ADR-0026, "tool phase" / "parse phase" per ADR-0029) emits two requests per subgraph run:

- **Tool phase.** A `ToolLoopAgent` with `instructions` (the role's system prompt + ticket context) and `prompt` (the role's `TOOL_LOOP_PROMPT`), driving one or more tool-call turns.
- **Parse phase.** A `generateText` with `system: instructions` + `messages: [...responseMessages, { role: "user", content: <finalize> }]` + `output: Output.object({ schema: <flat arm> })`.

The per-turn budget is `(system + schema + history) ≤ 131072`. The two largest inputs are:

- `instructions` and `prompt` (ticket context). ADR-0016 and ADR-0018 already bound these for the 128k reference. The pin to 131072 is a 0.024% headroom correction, not a new constraint.
- Tool-loop history (`responseMessages`). The research subgraph is the only path that can fan out beyond a small number of turns (one per `context7_query` call), and ADR-0017 caps that fan-out at 5 results per library.

A hard guard (token-count assertion, request rejection above 131072) is **not** added in this ADR. The pin is operational: the server enforces it; L3SF relies on the cap, and out-of-budget runs surface as the server's existing truncation behavior. The cost of a hard guard in L3SF (a tiktoken call on every prompt) does not pay back at v0 traffic; a future ADR can lift it when multi-user traffic makes silent truncation a real risk.

### 3. Reference correction

The "128k" references in ADR-0005, ADR-0016, and ADR-0018 are kept as-is — they are still correct as marketing numbers, and the prose they sit in (model fluency assumptions, inlining economics) is unaffected. This ADR is the pin point: 128k = 131072.

## Consequences

- **Deployment precondition.** Local L3SF runs against llama.cpp require `--ctx-size 131072` or larger. Smaller ctx produces silent truncation; the operator must observe the server's `ctx_size` log line to confirm.
- **No code change in L3SF.** The agentic subgraphs already stay well within 131072 (the ticket context, the role prompt, and the per-tool-result payload are small; the 18-section spec sidecar is read by file, not inlined). The two-phase loop (ADR-0026) does not regress this — the parse phase's `responseMessages` is at most the tool-phase conversation, which is bounded by `ToolLoopAgent`'s default `isStepCount(20)` stop.
- **No ADR-0005/0016/0018 edits.** The "128k" wording is the contract for prose readers; this ADR is the contract for operators.
- **A future "context-budget" gate is straightforward to add** when traffic warrants: a tiktoken-based size assertion before the `generateText` call in `typed-tool-loop.ts`, with an explicit `ContextBudgetExceededError` and a T07/T08 dispatch exit.

## Out of scope

- Multi-model budget (a future ADR may pin different `ctx-size` per model family).
- Streaming/partial-output token accounting.
- Per-role caps on tool-loop step count (today: `ToolLoopAgent`'s default 20 steps; never reached in practice).

## Design record

The two-phase loop is `lib/engine/langgraph/typed-tool-loop.ts` (ADR-0026 §2). The empirical probes that surface the truncation risk are in `.scratch/qa-e2e-2026-10-09/`.
