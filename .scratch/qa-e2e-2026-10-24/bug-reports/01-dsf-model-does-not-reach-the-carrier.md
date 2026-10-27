# Bug: `DSF_MODEL` does not reach the opencode carrier, so a dispatch silently runs on a different provider

**Found during:** qa-e2e-2026-10-24 (Phase C1, first live dispatch), 2026-10-24
**Component:** `lib/engine/opencode-carrier-executor.ts:40`, `lib/engine/opencode-carrier.ts` (`buildOpencodeConfig`)
**Severity:** high
**Environment:** engine dispatch (`dsf dispatch 01 --feature=todo-app`) on `/tmp/qa-todo-app`, `DSF_MODEL=Ornith-1.5-35B-A3B-GGUF-Q4_K_M`, `DSF_OPENAI_BASE_URL=http://lemonade:13305/v1`

## Symptom

The first live dispatch of the sweep failed with a credit error that names a provider DSF was never configured to use:

```
dsf dispatch 01 --feature=todo-app
{"kind":"refused","refusalCode":"DISPATCH_FAILED","message":"dispatch failed: ENVELOPE_NOT_SUBMITTED — dispatch(triage): ENVELOPE_NOT_SUBMITTED — the triage run ended without submit_envelope (exit 1, 0 steps, 0 tool calls, errors: This request requires more credits, or fewer max_tokens. You requested up to 256000 tokens, but can only afford 251876. To increase, visit https://openrouter.ai/settings/credits and add more credits)"}
```

The error names `openrouter.ai`. The sweep was configured for a local lemonade gateway with a 131072-token context window. `dsf route` reports the route it believes it is running:

```
model:            Ornith-1.5-35B-A3B-GGUF-Q4_K_M
provider:         openai
base_url:         http://lemonade:13305/v1
max_output_tokens:16384
context_window:   131072
```

The request never went to lemonade, and the 131072 context window was never in play.

## Root cause

`DSF_MODEL` and the opencode harness read the model from two disconnected variable namespaces, and the carrier only reads one of them.

**The carrier omits `--model` unless a separate variable is set.** `lib/engine/opencode-carrier-executor.ts:40`:

```ts
const model = (process.env.DSF_OPENCODE_MODEL ?? "").trim();
```

and the flag is passed only when that string is non-empty:

```ts
...(model.length > 0 ? ["--model", model] : []),
```

`DSF_OPENCODE_MODEL` is a **different variable** from `DSF_MODEL`. `DSF_MODEL` is the one documented in `docs/guide.md` (§3.4 Layer 1), the one the `.env` template at the repo root sets, and the one `lib/ai/provider.ts:resolveModelId` reads. Nothing bridges the two. An operator who follows the documented configuration sets `DSF_MODEL` and gets **no `--model` flag at all**.

**With no `--model`, opencode resolves its own default.** The per-dispatch config that DSF writes (`buildOpencodeConfig`, `lib/engine/opencode-carrier.ts`) contains **only** an `mcp` block — no `provider`, no `model`:

```ts
return {
  $schema: "https://opencode.ai/config.json",
  mcp: { [MCP_SERVER_NAME]: { type: "local", command: bridgeCommand(args.dsfHome), cwd: args.workspaceRoot, environment: {...} } },
};
```

`OPENCODE_CONFIG` points the private `opencode serve` at that file, and `opencode run --server` resolves the model in the **server's** context, which loads the user's global `~/.config/opencode/opencode.jsonc`. That file declares a `Lemonade (hserver)` provider, but it also declares an `openrouter` provider, and the ambient environment carries `OPENROUTER_API_KEY` plus `ANTHROPIC_BASE_URL=https://openrouter.ai/api`. With no `--model` to constrain the choice, opencode selected its own default.

**The model that was actually called.** From opencode's own SQLite store (`~/.local/share/opencode/opencode.db`, table `session_message`), the failing session's assistant message:

```json
{"model":{"id":"moonshotai/kimi-k3.1-pro","providerID":"openrouter"},"finish":"error"}
```

Not `Ornith-1.5-35B-A3B-GGUF-Q4_K_M` on lemonade — `moonshotai/kimi-k3.1-pro` on OpenRouter. The `session_v2` row for the same session records `tokens_input: 0`, confirming the request died at OpenRouter's quota gate before any prompt was billed. No model was ever reached, so no sweep transition was exercised by a live agent.

**Where 256000 comes from.** It is OpenRouter's output-token ceiling for the model opencode picked, not DSF's context window and not the model's context window. The models.dev catalog cached in opencode's DB (`kv.models-dev:catalog`) lists:

```
('openrouter', 'moonshotai/kimi-k3.1-pro', {'context': 1048576, 'output': 943718})
```

OpenRouter's quota check rejects the request because it would need to afford a 256000-token output. Neither `131072` (DSF's configured `context_window`) nor `262144` (lemonade's `max_context_window`) appears in the request.

**This is a regression against the governing ADR.** ADR-0030 (`docs/adr/0030-opencode-agent-runtime-for-role-loops.md:24,27`) states that "the role's model comes from the route in `.env`" and shows the spawn as `opencode run --agent dsf-<role> --model <provider/model> --format json`. The `--model` flag is unconditional in the ADR. The implementation made it conditional on a variable the ADR never names.

**Evidence that the carrier works when `--model` is passed.** Every successful dispatch in `~/.local/share/opencode/log/opencode.log` carries the flag, and the flag is always the lemonade provider id from the global opencode config:

```
export DSF_OPENCODE_MODEL="Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M" DSF_TRACE_CARRIER=1 && ... dsf.ts dispatch 01 --feature=todo-app --role=review
```

and the resulting `opencode run` invocation carries `--model "Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M"`. The failing sweep's invocations carry no `--model` at all:

```
args="[\"run\",\"--server\",\"http://127.0.0.1:43313\",\"--agent\",\"dsf-triage\",\"--format\",\"json\",\"--\",...]"
```

## Impact

- **A documented configuration produces an undocumented provider.** An operator who sets `DSF_MODEL` per `docs/guide.md` and `dsf route` gets a dispatch on a completely different model at a completely different provider. The failure is silent until it is not: the sweep burned ~5 dispatches against OpenRouter's credit pool before the error surfaced.
- **A silent fallback to a hosted provider is the worst failure mode available.** The local gateway costs nothing; a hosted provider bills real money, and DSF's own `DSF_OPENAI_API_KEY` (`sk-dummy`) gives no protection because opencode authenticates with its own ambient credentials.
- **The whole Phase-1 transition surface is unreachable live.** Triage, refine, implement, review and verify all run on the carrier, so no agent-driven transition can be exercised.
- **No test pins the `--model` contract.** `tests/engine/opencode-carrier.test.ts` pins the config shape, the compaction policy and the replay behaviour, but nothing asserts that a dispatch names the model the route resolved.

## Fix

**One home: the carrier resolves the model and always passes it.**

1. The carrier derives the opencode model id from DSF's own route — `DSF_MODEL` (and the `dsf.config.json` `model` field, per the existing `resolveModelId` precedence) — rather than from a parallel variable. `DSF_OPENCODE_MODEL` remains as an explicit override for operators who want to name an opencode-native provider id directly (the `provider/model` form opencode expects, e.g. `Lemonade (hserver)/Ornith-1.5-35B-A3B-GGUF-Q4_K_M`).
2. Because DSF's `provider/model` vocabulary and opencode's differ, the carrier also writes a `provider` block into the per-dispatch `opencode.json`, derived from `DSF_OPENAI_BASE_URL` / `DSF_OPENAI_API_KEY` / the resolved context window. The per-dispatch config then fully determines the route, and the dispatch no longer depends on the operator's global opencode config or on ambient credentials such as `OPENROUTER_API_KEY`.
3. The `--model` flag is **unconditional**. A dispatch that cannot resolve a model refuses with a typed error naming the missing configuration; it never falls through to a default.
4. The context window travels with the route: the `provider` block's model entry carries `limit.context` and `limit.output` from DSF's `context_window` and `max_output_tokens` settings, so the number `dsf route` reports is the number the harness enforces.

## Acceptance criteria

1. Given `DSF_MODEL` and `DSF_OPENAI_BASE_URL` in the environment and no `DSF_OPENCODE_MODEL`, a dispatch passes `--model` naming the resolved route. The flag is never omitted.
2. Given no `DSF_MODEL` and no `dsf.config.json` `model`, a dispatch refuses with a typed error naming the missing configuration. It never spawns against a default provider.
3. Given `DSF_OPENCODE_MODEL`, that value is used verbatim as the opencode model id, and the per-dispatch `provider` block is derived from the DSF OpenAI-compatible settings.
4. The per-dispatch config's model entry carries the configured context window and output limit, so the enforced limit matches the value `dsf route` reports.
5. A dispatch under an ambient `OPENROUTER_API_KEY` and `ANTHROPIC_BASE_URL` still reaches the DSF-configured endpoint. The per-dispatch config fully determines the route.
6. A regression test asserts that the `opencode run` argv always carries `--model`, and that the argv's model id matches the resolved route.
7. Gates green: `npx tsc --noEmit` reports zero errors; `npm test` reports zero failures.

## Links

- `lib/engine/opencode-carrier-executor.ts:40,66-68`
- `lib/engine/opencode-carrier.ts` (`buildOpencodeConfig`, `buildAgentMarkdown`)
- `lib/ai/provider.ts:87,183,239` (`resolveOpenAIConfig`, `getOpenAIContextWindow`)
- `docs/adr/0030-opencode-agent-runtime-for-role-loops.md:24,27`
- `docs/guide.md:216,583,592`
- `tests/engine/opencode-carrier.test.ts`

## Notes

- The `dsf-qa-e2e` skill's placeholder table documents `DSF_MODEL` and `DSF_OPENAI_BASE_URL` but not `DSF_OPENCODE_MODEL`. That documentation gap is what made this failure invisible to the sweep operator. The skill should be updated as part of the fix's documentation pass.
- The upstream toolchain's own `.env` template at the repo root has the same gap: it sets `DSF_MODEL` and the `DSF_OPENAI_*` vars, and no `DSF_OPENCODE_MODEL`.
