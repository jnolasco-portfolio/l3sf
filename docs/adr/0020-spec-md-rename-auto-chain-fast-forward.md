---
status: accepted
---

# spec.md rename, l3sf-to-spec auto-chain, T06 fast-forward

Three coupled changes that together end the "interview draft and durable spec share a path" era.

1. **`l3sf-to-spec` writes `intent.md`** (was `spec.md`). The user's voice — the interview draft — lives at `.scratch/<feature>/intent.md`.
2. **`l3sf-to-spec` auto-invokes `l3sf-refine`** after writing `intent.md`. Refine reads `intent.md`, runs the research phase, and writes the durable `.scratch/<feature>/spec.md`. The user-facing command always produces a refined spec.
3. **T06 fast-forwards** when `spec.md` is already durable. The Orchestrator's T06 dispatch probes the file before invoking the Refine Sub-agent; if `iter` matches and the file parses cleanly, T06 applies directly with a `l3sf-spec-probe` envelope and the Sub-agent is skipped. `regenerateAcceptanceChecklist` still fires.

The `**Source:**` field on `l3sf-to-tickets`-origin tickets points at `.scratch/<feature>/spec.md` (the durable version) — not at `intent.md`. The durable spec is the single source of truth triage and refine read; `intent.md` is the intermediate the auto-chain consumes.

## Context

Before this ADR, the l3sf-to-spec chain had two architectural weaknesses that compounded.

**Interview draft and durable spec share a path.** `l3sf-to-spec` wrote `.scratch/<feature>/spec.md`. `l3sf-refine` overwrote the same path. ADR-0019 documented this as the "source==destination convergence" and treated it as a normal read-modify-write. But the two artifacts play distinct roles: the interview draft is the user's voice; the durable spec is the system's augmentation (research + repo grounding + AC markers). Conflating them under one path means the Source pointer can only name one thing, and triage or ticket-refine reading that source gets the wrong artifact for the wrong reason.

**`/l3sf-to-spec` and `/l3sf-refine` are two user-initiated steps.** The user ran `/l3sf-to-spec` to produce the interview draft, then `/l3sf-refine` (on a ticket) to produce the durable spec. The common case is "turn a conversation into a refined spec," not "produce a draft" or "refine a ticket." Two commands for one outcome invites the user to skip the second.

**T06 always invokes the Refine Sub-agent.** When the durable spec was already written (auto-chain or a prior T09 round), the Sub-agent re-read the file, ran lift + research + write, and emitted the same content. Latency without value.

The three fixes are interdependent: the rename makes `intent.md` and `spec.md` distinct files, the auto-chain produces `spec.md` from `intent.md` without a separate user step, and the fast-forward recognises the durable `spec.md` and skips the Sub-agent. Each one reinforces the other; landing them together is the only order that leaves every commit self-consistent.

## Decision

### Rename: l3sf-to-spec writes intent.md

`l3sf-to-spec` writes `.scratch/<feature>/intent.md`. The file has the same shape it had under `spec.md`: frontmatter (`spec_version`, `acceptance_criteria_version`), a `# <title>` narrative, and the 18 sections per ADR-0016.

`l3sf-refine` reads `intent.md` (auto-chained context) or the ticket's `**Source:**` (ticket context) and writes `.scratch/<feature>/spec.md`. Write target unchanged.

The two files coexist under the same feature directory:

- `intent.md` — the user's interview draft, written by `l3sf-to-spec`.
- `spec.md` — the durable, research-augmented, repo-grounded version, written by `l3sf-refine`.

### Auto-chain: l3sf-to-spec invokes l3sf-refine

`l3sf-to-spec` adds a second step: after writing `intent.md`, it auto-invokes `l3sf-refine` via `skill_run('l3sf-refine', { source_path: 'intent.md', feature, spec_path: 'spec.md' })`. Refine reads `intent.md`, runs the research phase, writes `spec.md`, and returns a `RefineAnalysis` envelope.

`l3sf-to-spec` propagates refine's envelope. The two relevant fields it forwards are `spec_path` and `spec_version`; both land in `l3sf-to-spec`'s envelope so downstream consumers can locate the durable spec without re-discovering it.

Failure handling: if refine returns T07 (`needs-info`), `l3sf-to-spec` propagates that to its own envelope with a reason naming the missing context. The user sees a single command that ends in either a durable `spec.md` or a `needs-info` state.

There is no standalone `/l3sf-to-spec` mode that returns only `intent.md`. The user-facing command always produces a refined, durable `spec.md`.

### T06 fast-forward

The Orchestrator's T06 dispatch in `lib/engine/verbs/dispatch.ts` checks the durable `spec.md` before invoking the Refine Sub-agent.

1. **Probe.** A new seam, `lib/engine/seams/spec-probe.ts`, exposes `probeLocalSpec(feature, cwd)` and (later) `probeGhPrA(issueNumber, repo, shellOut)`. The local probe reads `.scratch/<feature>/spec.md`, parses its frontmatter, and checks the file's `iter` against the dispatch's current `iter`.
2. **Guard.** The probe returns `"durable"` only when the file parses cleanly AND `iter` matches. Parse failure or `iter` mismatch returns `"absent"`, falling through to the Sub-agent. The guard is conservative: a stale `iter` is treated as absent so a fast-forward never lands on a spec from a different dispatch.
3. **Fast-forward.** When the probe returns `"durable"`, the dispatch builds a `l3sf-spec-probe` envelope from the file's content, applies T06, and skips the Sub-agent. `regenerateAcceptanceChecklist` still fires.
4. **Audit.** The fast-forward envelope carries `agent: "l3sf-spec-probe"` to distinguish it from `agent: "l3sf-refine"` (the Sub-agent) in `grep` against the audit log.

The GitHub probe (`probeGhPrA`) ships as a follow-up ticket, not with the local probe. The local probe is the model; the GitHub probe is a parallel implementation gated on a separate ticket (`/l3sf-to-tickets` GitHub path, also a follow-up).

## Considered alternatives

### Rename

- *Rename `spec.md` to `intent.md` for the l3sf-to-spec output* — chosen. The two roles want different names; one path for two artifacts loses information.
- *Keep `spec.md` as the only file, with version metadata* — rejected. Metadata alone doesn't communicate the role difference; the user's voice and the system's augmentation are semantically distinct.
- *Write `intent.md`, then rename to `spec.md` at the start of refine* — rejected. Adds a rename step with no information gain; the two-file model is cleaner.

### Auto-chain

- *Auto-chain `l3sf-to-spec` → `l3sf-refine`* — chosen. The user wanted a single command for the common case.
- *Keep `l3sf-to-spec` and `l3sf-refine` as separate user-initiated steps* — rejected. The common case is "turn a conversation into a refined spec," not "produce a draft." Two commands for one outcome invite skipping.
- *Auto-chain with a `--no-refine` opt-out* — rejected. The opt-out reintroduces the two-step flow the auto-chain removes. There is no opt-out.

### T06 fast-forward

- *Probe before Sub-agent, fast-forward on durable* — chosen. The Sub-agent's work is redundant when the durable spec is already written; skipping it saves latency without changing output.
- *Always invoke the Sub-agent* — rejected. Latency without value when the durable spec is already present.
- *Sub-agent checks for durable and skips itself* — rejected. The fast-forward logic belongs in the Orchestrator's dispatch, not in the Sub-agent's reasoning. The dispatch is the gate; the Sub-agent is the worker.

## Consequences

- `l3sf-to-spec`'s output file changes from `spec.md` to `intent.md`. Existing target repos with `spec.md` files from before this ADR are not migrated; new flows use the new naming.
- `l3sf-to-spec`'s user-visible runtime lengthens. The user sees a multi-step interview + refine, not just the interview.
- There is no standalone interview mode. `/l3sf-to-spec` always refines.
- The Orchestrator's T06 dispatch gains a fast-forward path. The state machine is unchanged; the dispatch is the gate.
- The fast-forward envelope's `agent: "l3sf-spec-probe"` is a new audit value. `grep "l3sf-spec-probe"` against the audit log finds fast-forwards; `grep "l3sf-refine"` finds Sub-agent envelopes.
- `regenerateAcceptanceChecklist` runs on both Sub-agent and fast-forward paths. The function must work without Sub-agent context; the heavy-scope ticket includes a test asserting independence. If the test fails, the fast-forward path is blocked until the function is fixed.
- The `**Source:**` field on `l3sf-to-tickets`-origin tickets points at `.scratch/<feature>/spec.md` (the durable version), not at `intent.md`. Triage reads the durable spec to inform classification; ticket-refine reads it for source-pointer-lift.

## Future

- **GitHub probe.** `probeGhPrA(issueNumber, repo, shellOut)` in `lib/engine/seams/spec-probe.ts`. Reads PR-A from the issue's closing PR via the GitHub API; checks `iter` against the dispatch's current `iter`. Ships with the `/l3sf-to-tickets` GitHub path ticket.
- **Standalone interview mode (deferred).** A `--no-refine` opt-out was considered and rejected; the user may revisit. If it returns, it should be a separate ADR, not a flag.
- **`regenerateAcceptanceChecklist` audit.** The fast-forward path runs the function without Sub-agent context. If a future change reintroduces a Sub-agent-context dependency, the heavy-scope ticket's independence test catches it.

## Supersedes

- **ADR-0019** — l3sf-refine source-pointer-destination convergence. The "source path may equal destination" decision no longer holds in the renamed flow: `l3sf-to-spec` writes `intent.md`, `l3sf-refine` writes `spec.md`, and the Source pointer (post-auto-chain) points at `spec.md`. Source ≠ destination for the l3sf-to-spec chain. The post-auto-chain Source pointer does name the same path as refine's write target, but that is a different convergence (durable-path = destination) than the one ADR-0019 documented, and it is a property of the Source pointer convention, not of the l3sf-to-spec chain.

## References

- ADR-0006 — intake happens before needs-triage; audit-empty-fields exception. `intent.md` creation is in the same exception category (pre-state-machine, no ticket audit event).
- ADR-0015 — versioned changelog; `spec.md` `## Changelog` is the audit surface for `spec.md`.
- ADR-0016 — 18-section spec template.
- ADR-0017 — research phase sub-skill.
- ADR-0018 — thin-ticket + source-pointer model. `**Source:**` field is the durable path (`spec.md` post-auto-chain), not the intent (`intent.md`).
- ADR-0019 — l3sf-refine source-pointer-destination convergence. **Superseded by this ADR.**
- `skills/l3sf-to-spec/SKILL.md` — writes `intent.md`, auto-invokes `l3sf-refine`.
- `skills/l3sf-refine/SKILL.md` — reads `intent.md` (auto-chained) or `**Source:**` (ticket); writes `spec.md`.
- `skills/l3sf-to-tickets/SKILL.md` — reads `spec.md`; tickets carry `**Source:** spec.md`.
- `lib/engine/seams/spec-probe.ts` — new seam for the fast-forward probe (heavy-scope follow-up).
- `lib/engine/verbs/dispatch.ts` — T06 dispatch wires the probe (heavy-scope follow-up).
- `lib/ticket-file.ts:regenerateAcceptanceChecklist` — runs on T06 fast-forward and Sub-agent paths; heavy-scope ticket tests independence.
- `lib/engine/envelope_impl/schemas.ts:RefineEnvelopeSchema` — envelope shape; both fast-forward and Sub-agent paths emit it.
