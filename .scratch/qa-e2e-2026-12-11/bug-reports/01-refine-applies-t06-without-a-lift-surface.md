# Bug: refine applies T06 to a ticket with no lift surface instead of T07

**Found during:** qa-e2e-l3sf sweep (Phase D, T07 source-absent trigger), 2026-12-11
**Component:** `lib/engine/langgraph/prompts/l3sf-refine.md` (Procedure, step 2 — "Resolve the lift path"), enforced nowhere in code
**Severity:** medium (the human gate still reviews the spec, but the acceptance criteria are invented relative to the request)
**Environment:** `/tmp/qa-todo-app`, feature `rm-only`, ticket `01-add-rm-subcommand.md`, model `Ornith-1.5-35B-A3B-GGUF-Q4_K_M`

## Symptom

A ticket at `ready-to-spec` whose body carries neither a `## Spec` block nor a
`**Source:**` pointer reached `spec-awaiting-human` through T06. The refine role
wrote a full 18-section spec and ten acceptance criteria for a request that
contained one sentence and no criteria at all.

The ticket body after intake (and before refine) was:

```
# Add rm subcommand

Add `todo rm <id>` to remove the todo with that id from `./.todo.json`.
```

The spec's ten acceptance criteria were written after the fact. Three of them
were not derivable from the request or from the target repo: the stdout contract
`^removed <id>$`, the exit-code behavior for a nonexistent id, and the `nextId`
post-removal semantics.

The transition that fired:

```
{"transition_id":"T06","from_state":"ready-to-spec","to_state":"spec-awaiting-human",
 "actor_type":"agent","actor_id":"l3sf-refine","operation_id":"refine-rm-only",
 "reason":"Spec v1 covers all 18 template elements for `todo rm <id>`: ..."}
```

The checklist render that followed records the invention in the ticket body:

```
regenerate-ac-…: acceptance-criteria checklist replaced from spec.md
(spec_version=v1, acceptance_criteria_version=v1, active=10, dropped=0)
```

## Expected

`lib/engine/langgraph/prompts/l3sf-refine.md`, Procedure step 2:

> **Resolve the lift path (ADR-0018).** Two paths exist:
> - `body-lift` — the ticket body has a `## Spec` block with the 18 sections inline.
> - `source-pointer-lift` — the ticket body has a `**Source:** <path>` field instead of an inline `## Spec` block.
> If neither surface is present, propose `needs-info` (T07) naming the missing surface.

The role ignored its own procedure step and wrote the spec anyway.

## Why it matters

T07 exists as the engine's answer to "the request does not carry enough to
specify". With the guard living only in prompt prose, the live path never
reaches it: the role composes a plausible spec from the request text and the
surrounding repo, and the fabricated criteria enter the audit trail as if they
had been asked for. The human gate sees a well-formed spec with no signal that
the request was never specified.

Nothing in the engine rejects the outcome. `lib/orchestrator-decide.ts` accepts
T06 from `ready-to-spec` whenever the refine envelope carries a populated
`refine_analysis`; there is no check that a lift surface existed.

## Reproduction

```sh
cd /tmp/qa-todo-app
printf '# Add rm subcommand\n\nAdd `todo rm <id>` to remove the todo with that id from `./.todo.json`.\n' > raw/05-rm.md
l3sf intake --feature=rm-only --identity=raw/05-rm.md --repo=/tmp/qa-todo-app
l3sf resume 01 --feature=rm-only --repo=/tmp/qa-todo-app
# observed: T06 → spec-awaiting-human, 10 acceptance criteria
# expected: T07 → needs-info, reason naming the missing lift surface
```

Evidence from this sweep: `../logs/d-01-t07.log` (the resume), and the ticket's
`## Audit` chain at `/tmp/qa-todo-app/.scratch/rm-only/issues/01-add-rm-subcommand.md`.

## Scope note

This sweep also drove the same path through the deterministic matrix
(`npm run qa-sweep`), where a stubbed refine envelope proposes `needs-info` and
T07 applies. The transition exists and the decision layer accepts it. The gap is
in the live role's behavior, not in the state machine.
