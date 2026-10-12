# 02: `dsf_to_tickets` bridge tool

**What to build:** A new module `lib/spec-workflow/to-tickets.ts` exports `runToTickets({ feature, workspace })` that reads `.scratch/<feature>/spec.md`, parses the `## Functional Requirements` and `## User Stories` sections (each FR or story becomes a candidate ticket), and writes one ticket file per item at `.scratch/<feature>/issues/NN-<slug>.md`, numbered from `01`, with `**Status:** needs-triage`, `**Source:** spec.md`, a body excerpt from the parent spec, and `## Audit` empty. The slicing heuristic mirrors the upstream `dsf-to-tickets` shape. `lib/mcp/server.ts` exposes this as the `dsf_to_tickets` MCP tool with a Zod schema `{ feature: string }`, added to `SPEC_WORKFLOW_TOOL_NAMES`. From the user's perspective: after `dsf_refine` has written `spec.md`, the user runs `dsf_to_tickets` in the same opencode session and gets a populated `issues/` directory; a subsequent `dsf run --prompt` against the target repo intakes the tickets via `dsf intake` at T01.

**Source:** /home/jnolasco/.opencode/plan/off-engine-spec-workflow-bridge.md
**Source spec:** .scratch/off-engine-spec-workflow-bridge/spec.md
**Research:** context7=0, web_search=0, anchors=lib/spec-workflow/refine.ts (ticket 01), lib/mcp/server.ts, lib/refine-spec.ts, lib/engine/seams/workspace/local.ts, lib/ticket-file.ts, tests/mcp/server.test.ts
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020
**Blocked by:** 01 (depends on `dsf_refine` having written `spec.md`; the upstream-shape tickets reference the durable `spec.md`)

Status: needs-triage

- [ ] `lib/spec-workflow/to-tickets.ts` (new) exports `runToTickets({ feature, workspace })` that reads `.scratch/<feature>/spec.md`, parses the FR and User Stories sections, and writes one ticket per item.
- [ ] Tickets are numbered from `01`, zero-padded, with stable ordering (FRs first, then User Stories, both in document order).
- [ ] Each ticket has `**Status:** needs-triage` (upstream shape, per `docs/agents/triage-labels.md`).
- [ ] Each ticket has `**Source:** .scratch/off-engine-spec-workflow-bridge/spec.md` (the durable `spec.md`, not the transient `intent.md`, per ADR-0018).
- [ ] Each ticket's body is an excerpt from the parent spec's relevant section, with the AC checklist populated from the FR's bulleted requirements.
- [ ] Each ticket has `## Audit` (empty, anchor for future engine audit entries).
- [ ] `runToTickets` returns a typed `ToTicketsResult` envelope (`{ issue_paths: string[], count: number }`).
- [ ] The `dsf_to_tickets` tool's input schema is `{ feature: string }` (Zod). Missing `feature` is a typed `INVALID_PARAMS`; missing `spec.md` is a typed `SpecNotFoundError` mapped to `INVALID_PARAMS`.
- [ ] The `callTool` switch in `lib/mcp/server.ts` handles the `dsf_to_tickets` case, calling `runToTickets`.
- [ ] Re-running the tool over an existing `issues/` is deterministic: same number of tickets, same numbering, same content. No `01-...` becomes `02-...`; numbering is stable.
- [ ] `tests/spec-workflow/to-tickets.test.ts` (new) covers the happy path (fixture `spec.md` with 2 FRs + 2 stories → 4 ticket files, numbered `01`–`04`, with `**Source:**` pointing at `spec.md`), missing-spec path, idempotent re-run path.
- [ ] `tests/mcp/server.test.ts` adds: `dsf_to_tickets` happy-path test (typed `ToTicketsResult` shape); `dsf_to_tickets` missing-`feature` refusal test; three-set union assertion now covers `dsf_to_tickets` too.
- [ ] Tickets written by `dsf_to_tickets` are parseable by `dsf intake` (re-shaped into DSF Canonical at T01 on the next `dsf run --prompt`).

## Audit
