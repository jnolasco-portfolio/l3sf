# Bug 01: LLM grammar compatibility with llama.cpp backends

## Metadata

| Field | Value |
|---|---|
| **ID** | 01 |
| **Title** | LLM grammar compatibility with llama.cpp backends |
| **Severity** | Medium |
| **Found** | 2026-10-10 |
| **Sweep** | `.scratch/qa-e2e-2026-10-10/` |
| **Status** | Closed (already fixed in fb1d630) |

## Description

When using an OpenAI-compatible backend that does not support grammar-guided generation (e.g., llama.cpp via lemonade), L3SF dispatch fails with:

```
DISPATCH_FAILED — Failed to initialize samplers: failed to parse grammar
```

The root cause is that `@ai-sdk/openai` v7 defaults to the OpenAI Responses API (`POST /responses`) for models that support tool calling. The Responses API attempts to extract a CFG grammar from the Zod schema and pass it to the backend. llama.cpp backends do not implement grammar sampling, so initialization fails.

## Reproduction

```bash
export L3SF_MODEL="openai/Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS"
export L3SF_OPENAI_BASE_URL="http://localhost:13305/v1"
export L3SF_OPENAI_API_KEY="dummy"

cd /tmp/qa-todo-app
l3sf dispatch 01 --feature=todo-app --format=json
# → {"kind":"refused","refusalCode":"DISPATCH_FAILED","message":"...failed to parse grammar"}
```

## Workaround

Use `openai/chat()` instead of the default provider. The Chat Completions API (`POST /chat/completions`) sends `response_format: { type: "json_schema", ... }` which llama.cpp backends support via their JSON mode.

```typescript
// In lib/ai/provider.ts, change:
return openaiProvider(modelId);
// to:
return openaiProvider.chat(modelId);
```

## Impact

- Blocks live LLM-driven QA sweeps on any non-OpenAI backend
- Does NOT affect the deterministic replay path (all 26 transitions pass via `L3SF_REPLAY_ENVELOPE`)
- Does NOT indicate a state machine or transition contract defect

## Fix Option

Add a `L3SF_OPENAI_USE_CHAT_API` environment variable to `lib/ai/provider.ts`:

```typescript
if (process.env.L3SF_OPENAI_USE_CHAT_API === "true") {
  return factory.chat(modelId);
}
return factory(modelId);
```

Default to `chat()` for better compatibility, or keep the current behavior and document the requirement for grammar-supporting backends.

## Verification

After fix, confirm:
1. `l3sf dispatch` works with `L3SF_MODEL=openai/<llama-model>` against a llama.cpp backend
2. `npm run qa-sweep` still passes
3. Existing tests in `tests/engine/langgraph/` still pass

## Resolution

Closed as already fixed. `lib/ai/provider.ts:111` already routes `openai/`
model ids through `openaiProvider.chat(modelId)` (Chat Completions API) —
fixed in commit `fb1d630` ("fix(ai): route openai/ models through Chat
Completions API", 2026-09-26) for the same reason this report gives.

- The root-cause paragraph above describes the pre-`fb1d630` code. The
  `Fix Option` snippet is not applicable as written: it defaults to
  `factory(modelId)` (Responses API) and only uses `chat()` behind
  `L3SF_OPENAI_USE_CHAT_API`. That would regress the default back to the
  Responses API. No change made.
- Routing is pinned by `tests/ai/provider.test.ts`, which asserts
  `model.provider === "openai.chat"`.
- Residual failure on llama.cpp: even with `.chat()`, the AI SDK sends
  `response_format: { type: "json_schema", ... }` alongside `tools` when
  `Output.object` is used, and llama.cpp fails to parse that grammar. This
  is the server-side limitation documented in the 2026-09-26 sweep
  (`.scratch/qa-e2e-2026-09-26/bug-reports/02-local-model-integration-failure.md`),
  not a L3SF defect.
