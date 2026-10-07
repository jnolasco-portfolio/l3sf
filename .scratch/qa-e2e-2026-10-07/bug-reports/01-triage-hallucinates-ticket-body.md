# Bug 01 — Triage hallucinates ticket body; duplicate detection + already-shipped both fail

**Date:** 2026-10-07
**Severity:** high (blocks T03 coverage; duplicate detection is a core Triage contract)
**Phase:** C1 (Triage outcomes T01/T02/T03)
**Status:** open

## Symptom

Triage Sub-agent does not read the ticket body. It invents content that is not in the ticket.

Two failures in one intake run:

### Ticket 03 (duplicate of 01)
- **Body:** identical to `01-cli-todo-app.md` (same raw.md source)
- **Expected:** T03 → `wontfix` with `duplicate_analysis.is_duplicate: true`, `candidate_ticket_ids: ["01-cli-todo-app.md"]`
- **Actual:** T02 → `ready-to-spec`. Audit reason: "Duplicate analysis shows no overlapping functionality with existing tickets."
- **Evidence:** `/tmp/qa-todo-app/.scratch/todo-app/issues/03-cli-todo-app.md` line 26

### Ticket 04 (already-shipped feature)
- **Body:** "Add a `--help` flag to the existing CLI todo app. The scaffold already provides this feature."
- **Expected:** T03 → `wontfix` (out of scope / already provided)
- **Actual:** T02 → `ready-to-spec`. Audit reason: "It specifies concrete CLI commands (add, list, complete, delete) using a JSON file for persistence."
- **Evidence:** `/tmp/qa-todo-app/.scratch/todo-app/issues/04-cli-todo-app.md` line 26

The Triage agent described ticket 04 as having "concrete CLI commands (add, list, complete, delete)" — none of which appear in the body. It also claimed "No duplicates found" for an identical ticket.

## Root cause hypothesis

The Triage prompt (`lib/engine/langgraph/prompts/dsf-triage.md` § Procedure step 1) says "Read the ticket and read the body — the user's submission is the only thing you need to classify." The `toolLoopNode` in `lib/engine/langgraph/subgraphs/triage.ts` passes `state.prompt` as instructions and `TOOL_LOOP_USER_PROMPT` as the user message. The model is not being given the ticket body in the prompt — it is being told to read it via tools, but the `read` tool may not be returning the body, or the model is skipping the tool call and hallucinating.

## Reproduce

```sh
cd /tmp/qa-todo-app
# 01 already exists
dsf intake --feature=todo-app --identity=raw.md --repo=$PWD   # identical copy -> expect T03
dsf intake --feature=todo-app --identity=raw2.md --repo=$PWD  # "scaffold already provides" -> expect T03
```

## Impact

- T03 (wontfix) cannot be exercised through the normal intake path
- Duplicate detection — a core Triage contract — is non-functional
- Already-shipped / out-of-scope detection is non-functional
- Both are documented in `docs/spec.md` § Triage Agent and `lib/triage-analysis.ts`