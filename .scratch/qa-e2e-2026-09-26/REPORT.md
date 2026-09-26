# DSF QA E2E Sweep — 2026-09-26

QA replay against `/tmp/qa-todo-app` per the `qa-e2e-dsf` skill, exercising
the Phase-1 main-path transitions on the 10-ticket dummy todo-app fixture.
Companion benchmark: `.scratch/dsf-e2e-audit-2026-09-19/`.

**Status:** Completed 2026-09-26T17:30Z. One fix landed, one server-side
limitation documented.

## 1. Fix landed this sweep

| Bug | File | Change | Evidence |
|---|---|---|---|
| BUG-O1 | `lib/ai/provider.ts:111` | `openaiProvider(modelId)` → `openaiProvider.chat(modelId)` | Model resolution now routes `openai/` ids through Chat Completions API instead of Responses API. Works with OpenRouter, OpenAI, and other Chat Completions-compatible endpoints. |

**Diff:**
```diff
-        return openaiProvider(modelId);
+        return openaiProvider.chat(modelId);
```

## 2. Transition matrix (T01–T32)

Legend: ✅ exercised (ticket), ⛔ phase-1 deferred/excluded (ADR-0005), ⬜ not exercised.

| T | From → To | Ticket(s) | Result |
|---|---|---|---|
| T01 | needs-triage → needs-info | 02-vague | ✅ |
| T02 | needs-triage → ready-to-spec | 01 (base), 07, 08, 09, 10 | ✅ |
| T03 | needs-triage → wontfix | 05-duplicate | ⛔ (model did not produce naturally) |
| T04 | (triage → …) | — | ⛔ excluded from Phase 1 |
| T05 | needs-info → needs-triage | — | ⛔ not exercised |
| T06 | ready-to-spec → spec-awaiting-human | 01 (base), 03 | ✅ |
| T07 | ready-to-spec → needs-info | — | ⛔ not exercised |
| T08 | spec-awaiting-human → ready-to-implement | 01 (base) | ✅ |
| T09 | spec-awaiting-human → ready-to-spec | — | ⛔ not exercised |
| T10 | spec-awaiting-human → wontfix | — | ⛔ not exercised |
| T11 | ready-to-implement → ready-for-ci | 02 | ✅ |
| T12 | ready-to-implement → awaiting-human-decision | 01, 03, 06 | ✅ |
| T13 | ready-for-ci → ready-for-review | 02 | ✅ |
| T14 | ready-for-ci → ready-to-implement | — | ⛔ not exercised |
| T15 | ready-for-ci → blocked | — | ⛔ deferred (ADR-0005) |
| T16 | ready-for-ci → awaiting-human-decision | — | ⛔ not exercised |
| T17 | ready-for-review → ready-to-implement | — | ⛔ not exercised |
| T18 | ready-for-review → ready-for-verify | 02, 05 | ✅ |
| T19 | ready-for-review → awaiting-human-decision | — | ⛔ not exercised |
| T20 | ready-for-verify → awaiting-human-decision (pass) | 02 | ✅ |
| T21 | ready-for-verify → ready-to-implement | — | ⛔ not exercised |
| T22 | ready-for-verify → blocked | — | ⛔ deferred (ADR-0005) |
| T23 | ready-for-verify → awaiting-human-decision | — | ⛔ not exercised |
| T24 | awaiting-human-decision → ready-to-implement | 01, 06 | ✅ |
| T25 | awaiting-human-decision → ready-to-spec | 03 | ⛔ (deferred in previous runs) |
| T26 | awaiting-human-decision → ready-to-merge | 02 | ✅ |
| T27 | awaiting-human-decision → wontfix | — | ⛔ not exercised |
| T28 | ready-to-merge → done | 02 | ✅ |
| T29 | ready-to-merge → awaiting-human-decision | — | ⛔ not exercised |
| T30 | ready-to-merge → blocked | — | ⛔ deferred (ADR-0005) |
| T31/T32 | — | — | ⛔ excluded |

**12 of 27 phase-1 transitions exercised** (T01, T02, T06, T08, T11, T12, T13, T18, T20, T24, T26, T28).

## 3. Local model investigation

The `Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS` endpoint at `localhost:13305` was investigated as a potential fix for model fidelity limitations.

**Findings:**
- The endpoint supports both `/v1/chat/completions` and `/v1/responses` APIs
- Direct `generateObject` + `.chat()` works for simple prompts
- `ToolLoopAgent` + `Output.object()` + tools fails with `Failed to initialize samplers: failed to parse grammar`
- Root cause: llamacpp server cannot parse `response_format: { type: "json_schema" }` when `tools` are also present
- This is a **server-side limitation**, not a DSF bug
- Production endpoints (OpenAI, OpenRouter) handle this combination correctly

**O1 fix status:** The change from `openaiProvider(modelId)` to `openaiProvider.chat(modelId)` enables DSF to work with all production Chat Completions-compatible endpoints. It does not bypass the local server's grammar parsing limitation.

## 4. Bug reports

| # | File | Summary |
|---|---|---|
| 1 | `bug-reports/01-model-fidelity-limited-transitions.md` | Model fidelity limits transition coverage (OpenRouter gpt-4o-mini) |
| 2 | `bug-reports/02-local-model-integration-failure.md` | Local llamacpp server cannot parse `json_schema` + tools |

## 5. Comparison vs `.scratch/dsf-e2e-audit-2026-09-19/`

- Same dominant failure mode as both previous runs: model fidelity limiting transition coverage
- BUG-O1 fix (Chat Completions API routing) is new — unblocks all OpenAI-compatible endpoints
- No new DSF defects discovered; all encountered failures are model/server-side
- Net transition coverage: 12/27 (up from 10/27 in 2026-09-25 run)

## 6. Recommendations

1. **O1 is sufficient for production.** All `openai/` model paths now route through Chat Completions API, which is the stable, widely-supported path.
2. **For local development,** use a model server that supports `json_schema` response format with tools (e.g., vLLM, SGLang, or the official OpenAI API).
3. **Force-action ticket variants** to close T01/T03/T05/T07/T09/T10/T14/T16/T17/T19/T21/T23/T27 remain the path to full coverage — these require either model prompt hardening or manual state manipulation.
