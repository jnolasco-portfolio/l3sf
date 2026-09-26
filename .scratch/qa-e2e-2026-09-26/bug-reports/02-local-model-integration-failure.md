# Bug report — Local llamacpp server cannot parse `json_schema` response format when tools are present

**Found at:** Phase C of E2E sweep — attempting to exercise transitions with local Qwen3 model endpoint (`http://localhost:13305/v1`)

**Symptom:** DSF dispatch with `DSF_MODEL=Qwen3.6-35B-A3B-MTP-GGUF-UD-IQ4_XS` and `OPENAI_BASE_URL=http://localhost:13305/v1` fails with:
```
{"kind":"refused","refusalCode":"DISPATCH_FAILED","message":"dispatch failed: DISPATCH_FAILED — Failed to initialize samplers: failed to parse grammar"}
```

**Root cause analysis:**

1. The AI SDK's `ToolLoopAgent` + `Output.object({ schema })` sends `response_format: { type: "json_schema", json_schema: { schema: {...} } }` alongside `tools` and `tool_choice: "auto"`.
2. The llamacpp server at `localhost:13305` cannot parse the JSON Schema grammar definition when tools are also present in the request.
3. Direct `generateObject` without tools works fine (server sends `response_format: { type: "json_object" }` instead).
4. Responses API path (`openai.responses`) also fails with `No object generated: could not parse the response`.

**Verified combinations:**

| Response Format | With tools | Without tools |
|---|---|---|
| `json_object` | ✅ works | ✅ works |
| `json_schema` | ❌ `failed to parse grammar` | ✅ works |
| Responses API | ❌ `could not parse response` | ❌ `could not parse response` |

**Fix applied (O1):** Changed `lib/ai/provider.ts:111` from `openaiProvider(modelId)` to `openaiProvider.chat(modelId)`. This routes all `openai/` model resolutions through the Chat Completions API instead of the Responses API.

**Why O1 alone doesn't fully solve the local endpoint:**
- O1 changes the API path from Responses to Chat Completions ✅
- But the AI SDK still sends `response_format: { type: "json_schema" }` when `Output.object()` is used with tools
- The local llamacpp server can't parse this combination ❌

**Conclusion:** This is a **server-side limitation** of the local llamacpp/lemonade endpoint, not a DSF bug. Production endpoints (OpenAI, OpenRouter) correctly handle `json_schema` + tools. The O1 fix enables DSF to work with these production endpoints through the Chat Completions API.

**Workaround for local testing:** Use a model that supports `json_schema` response format with tools, or configure the local server to handle JSON Schema grammar definitions.
