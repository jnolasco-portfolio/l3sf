---
status: proposed
---

# Per-ticket `Policy:` field for auto-merge and auto-approve

The state machine has two `HumanApprover` transitions today: T08 (`spec-awaiting-human` → `ready-to-implement`) and T26 (`awaiting-human-decision` → `ready-to-merge`). For a solo user with many target repos, both gates are friction on low-risk work. This ADR adds a typed `Policy:` line to the ticket front matter (two booleans: `auto_merge`, `auto_approve_spec`) and wires the gates to honor it under named conditions. A new bulk verb `dsf policy apply | remove | show` writes the field across a set of matching tickets in one pass.

## Context

DSF's safety model is built around explicit human approval at every load-bearing transition. That model is correct. It is also expensive when the only committer is the user, the only environment is a laptop, and the work is low-risk (docs fixes, test additions, chore refactors across many repos). The T08 and T26 gates fire on every such ticket.

Two design constraints shape the solution:

- **Typed, not freeform.** A string label the state machine parses is policy without a contract. A typed `Policy:` field is part of the envelope schema; a malformed value is a contract violation the state machine refuses.
- **Per-ticket, not repo-defaulted.** A repo-level defaults file would let one ticket inherit policy from somewhere it cannot inspect. The per-ticket line is the only source of truth; the bulk verb is the only way policy enters a ticket.

## Decision

### 1. `Policy:` front matter

Add a `Policy:` line to the ticket file. Two booleans. Per-ticket only; no inheritance.

```yaml
Status: ready-to-implement
Policy:
  auto_merge: false
  auto_approve_spec: false
```

A missing `Policy:` line is equivalent to `{ auto_merge: false, auto_approve_spec: false }`. The state machine reads the ticket; nothing else.

### 2. Conditional gates

- **T08** skips the human step when `auto_approve_spec: true` AND the Refine self-assessment (see below) is clean. Otherwise T08 behaves as today.
- **T26** skips the human step when `auto_merge: true` AND verify passes. Otherwise T26 behaves as today.
- Auto-fired T08 emits a normal audit event annotated `policy: auto_approve_spec`. Auto-fired T26 emits one annotated `policy: auto_merge`. A future audit can reconstruct every auto-fired transition from the log alone.

### 3. Refine self-assessment

T06's output gains a self-assessment block the Refine Sub-agent emits: scope, AC coverage, ADR references, glossary terms used, risk count. T08 reads the block. The block is also useful to a human reviewer at T08 even when the auto path is not taken; it is a strict upgrade to the Refine output.

### 4. Bulk verb

`dsf policy apply | remove | show` in `lib/engine/verbs/policy.ts`. One repo per invocation (pwd or the configured target). The LLM matches tickets within the current repo against the directive (feature directory, work type, status, urgency, impact, or any combination). Stateful by default: prints the matching set, writes on `y`. `--yes` skips the confirm. Refuses to overwrite an existing `Policy:` without `--force`.

## Considered options

- **Freeform labels** (`auto-merge`, `auto-approval` strings the state machine parses). Rejected. Freeform labels push policy into a parser with no schema. A malformed label is a runtime error, not a contract violation.
- **Repo policy file as defaults** (`auto-policy.json` at the repo root, the state machine reads when a ticket omits `Policy:`). Rejected for v1. Per-ticket only is the user's explicit constraint. The bulk verb covers the "set policy on a set of tickets" use case without a defaults mechanism. When the user has multiple repos with different defaults, lift policy to a file then.
- **`spec` as a new `WORK_TYPES` value**. Rejected. The lifecycle state `ready-to-spec` already carries the meaning; adding `work_type: spec` would split one concept across two fields.
- **N-cycle stability window for spec approval** (the spec must survive N `ready-to-spec` rounds without `needs-info` before auto-approval). Rejected for v1. The window exists to defend against Refine rubber-stamping its own output. For one reviewer, the typed `Policy:` flag plus a clean self-assessment is the gate. Add the window when there is a reviewer whose trust cannot be calibrated directly.
- **Trusted-author check + required-policy list as preconditions for auto-merge**. Rejected for v1. There is one committer across one laptop; the threat model is empty. The typed `auto_merge` boolean makes retrofit a one-line change in the T26 guard when DSF goes multi-user.

## Consequences

- **Audit log grows by one event type** (policy write) and gains `policy:` annotations on auto-fired T08/T26 events. Append-only invariant unchanged.
- **Ticket format gains a section** that is optional (omitting it is equivalent to all-flags-false). Existing tickets parse unchanged; existing ticket readers parse unchanged.
- **The `dsf policy` verb surface grows the engine's CLI** by three subcommands. The verb is the only way to write `Policy:` to a ticket; the orchestrator does not write it.
- **The Refine Sub-agent's output gains the self-assessment block.** Existing Refine consumers that ignore unknown fields are unaffected; consumers that validate strictly need a schema update.
- **No security or safety regression.** The auto-* path is opt-in per ticket. Tickets without `Policy:` (or with both flags false) take the human gate exactly as before. The retrofit path for trusted-author and required-policy is one place in the T26 guard.

## Out of scope for this ADR

- Multi-user safety policy (Q3): trusted-author, required-policy list, CODEOWNERS-style allowlists.
- Spec stability window (N-cycle).
- Per-repo policy file with defaults.
- Cross-repo bulk apply (the verb is one-repo-per-invocation by design).
- Auto-merge for tickets with untrusted diffs (per `agents/dsf-ci.md` G2/G6 gaps; address those first, then revisit auto-merge).

## Design record

The full design (acceptance criteria, file list, deferred retrofit path) is in `/home/jnolasco/.opencode/plan/auto-merge-and-auto-approve.md`. The tickets implementing this ADR live at `.scratch/auto-policy/issues/`.
