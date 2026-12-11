---
name: eval-model
display_name: Evaluate Model
description: Evaluate a model route (any OpenAI-compatible endpoint) against the Local LLM Software Factory role probe matrix — triage, refine, implement, review, verify — plus L3SF-compliance prerequisite checks. Runs the exact wire payloads the L3SF runtime sends (ADR-0026 two-phase tool loop): structured tool calls, argument-schema validity, loop stalls, parse-phase envelope parsing, the triage body_quote guard, and latency. Use when choosing or vetting a `L3SF_MODEL`, after swapping inference runtimes or quantizations, or when triage/refine/implement stops landing transitions. Bundled with L3SF for operator convenience — it is NOT a L3SF-runtime skill and the orchestrator never invokes it.
disable-model-invocation: true
---

# Evaluate Model

**Provenance:** L3SF-authored. Bundled with L3SF for operator convenience only: this tool is **not** part of the L3SF runtime contract. It is not registered in `lib/engine/seams/skill-registry.ts`, exposes no `Skill<I, O>`, ships no LM/tool binding, and never runs inside the orchestrator. It reads L3SF as a library — the five `RoleTooling` contracts, the bundled role prompts, the canonical tool schemas, and the typed envelope schemas — so its probe matrix cannot drift from what production binds.

## What this is

A standalone CLI (`skills/eval-model/`) that answers one question: **can this model route serve the L3SF roles?** It speaks to the endpoint at the wire level (chat completions with `tools`, `tool_choice`, and `response_format`) and reports a per-role verdict plus a global one. It exists because model-route verdicts are quantization-specific and route-specific, not family-wide: a family that tops a leaderboard can still fail `read_file` → envelope on a 4 GB-VRAM CPU-bound box.

It is deliberately **not** a benchmark. It does not score quality, it checks compliance: can the route emit structured tool calls, keep its arguments schema-valid, terminate a driven loop, and emit the flat per-role envelope the runtime parses (ADR-0026)?

## When to run it

- Before setting a new `L3SF_MODEL` default, or after changing inference runtime / quantization.
- When `l3sf intake` or a pipeline role stops landing transitions (false-negative triage, hung loops, hallucinated `body_quote`).
- To compare two quantizations of the same family on the same endpoint.

## Usage

```bash
# Default scope (triage + implement), reading model/base-url from .env
npm run eval-model -- --model=openai/Ornith-1.5-35B-A3B-GGUF-Q4_K_M \
  --base-url=http://localhost:13305/v1

# All five LLM-bound roles, JSON for CI, and a real `l3sf intake` E2E for triage
npm run eval-model -- --all --format=json --e2e=triage

# Point at a specific ticket body and raise the latency budget
npm run eval-model -- --roles=triage --ticket=.scratch/x/issues/01-y.md \
  --max-phase1-latency-ms=60000
```

`--model` and `--base-url` default to `$L3SF_MODEL` and `$L3SF_OPENAI_BASE_URL`; `--api-key` defaults to `$L3SF_OPENAI_API_KEY` then `sk-no-key`. Run `npm run eval-model -- --help` for the full flag list.

Exit codes: `0` pass · `1` conditional · `2` fail · `3` usage error.

## The probe matrix

Per role (all five LLM-bound roles: `triage`, `refine`, `implement`, `review`, `verify`):

| Probe | What it checks | Fail ⇒ |
| --- | --- | --- |
| `R_chat` | Bare round-trip: auth + model id resolve | role **fail** |
| `R_grammar` | Full role prompt + role tools, `tool_choice` forced to `read_file` ⇒ structured `tool_calls` (not text-form) | role **conditional** |
| `R_auto` | Same payload, `tool_choice: auto` ⇒ first call is a tool in the role's set, args parse | role **fail** if it and `R_grammar` both fail |
| `R_args_schema` | Every emitted call's arguments validate against the tool's canonical Zod input schema | role **fail** |
| `R_loop` | Driven multi-turn tool phase (stub tool results) until a terminal; detects stalls (identical `(tool, args)` repeated `--max-d-stall-repeats`) | role **fail** (stall or run-away) |
| `R_terminal` | Parse phase: envelope JSON parses against the role's typed envelope schema (no tools on the wire) | role **conditional** |
| `R_quote` | `triage` only: `body_quote` is ≥16 chars and a verbatim substring of the `read_file` output | role **conditional** |
| `R_latency` | N repeats of the tool-phase payload ⇒ mean/min/max + `read_file` rate | role **conditional** if over budget |

Cross-cutting prerequisites (run once per eval, reported in the prerequisites block):

| Probe | What it checks |
| --- | --- |
| `P_cache` | A repeated request reports cached prompt tokens (informational) |
| `P_size_fit` | Model size (`/v1/models`) vs `$L3SF_EVAL_VRAM_GB` (informational) |
| `P_concurrent` | N=3 parallel requests survive (`--concurrent`) |
| 5xx rate | Share of all requests answering 5xx; > 20% forces a global **fail** (measurements are not trustworthy) |

## Verdict semantics

- **pass** — first-pass reliable: every applicable probe passes.
- **conditional** — usable through the runtime's corrective-retry safety net (inline-body prompt for `body_quote`; a second parse-phase attempt for a parse failure; severity-tolerant remote prompts), but first-pass reliability is not there. Re-run with `--verbose` before adopting.
- **fail** — the route cannot serve the role: chat fails, there is no structured tool calling, arguments break the tool schemas, or the loop stalls / never terminates.
- **global** — fail if any in-scope role fails; conditional if any is conditional; pass otherwise.

## Boundaries

- **Reports only.** It never writes `.env`, `.env.example`, or `l3sf.config.json`. Adopting a route is a human edit.
- **Read-only against L3SF.** It imports `RoleTooling` from each `skills/l3sf-<role>/schemas.ts`, the prompts under `lib/engine/langgraph/prompts/`, tool schemas from `lib/engine/seams/tools.ts`, and envelope schemas from `lib/engine/envelope_impl/schemas.ts`. It does not modify `lib/`, `bin/`, the runtime skills, or `docs/agents/`.
- **Not a runtime skill.** Do not register it, wrap it in `makeSkill`, or add it to the skill registry.
- **E2E is opt-in.** `--e2e=triage` drives the real `l3sf intake` against a throwaway git repo; only triage is wired (write-role E2E needs a ticket driven to the role's entry state). The HTTP probes carry the verdict by default.

## Operating notes

- The probes are HTTP-level. They require a reachable OpenAI-compatible endpoint and a warm model; a cold load inflates `R_latency` and can trip the 5xx rate.
- Default per-request timeout is 900 s (`$L3SF_EVAL_REQUEST_TIMEOUT_MS`); E2E verb timeout is 600 s (`$L3SF_EVAL_E2E_TIMEOUT_MS`). The probes send no `max_tokens`, matching production (`Output.object`/`ToolLoopAgent` set none), so a reasoning model may spend a long chain of thought before emitting; the timeout, not a token cap, is what bounds a run. Large models on CPU-bound hosts routinely exceed 30 s per request — raise `--max-phase1-latency-ms` for those, or read the latency numbers directly and judge.
- The test suite (`tests/skills/eval-model/`) stubs the HTTP layer, so `npm test` never touches a live model.

## Layout

```
skills/eval-model/
  SKILL.md      this file (Provenance block above)
  index.ts      CLI entry: arg parse, orchestration, exit codes
  schemas.ts    local Zod contracts (EvalInput/EvalOutput, probe results)
  roles.ts      role metadata (tooling, prompt file, envelope schema, quote slot)
  probe.ts      injectable-HTTP probe runner (per-role + cross-cutting)
  report.ts     verdict logic + text/json/markdown renderers
  stall.ts      wire-shape, stall, verbatim-quote, and arg-validation helpers
  e2e.ts        opt-in real-verb run (triage/intake)
tests/skills/eval-model/   stub-fetch tests (no live model)
```
