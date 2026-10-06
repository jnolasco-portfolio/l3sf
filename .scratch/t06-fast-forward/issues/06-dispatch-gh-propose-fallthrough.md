# 06: GH-path Refine Sub-agent + proposeT06FromGhPath wiring (D6)

**What to build:** The Sub-agent half of ticket 03's D6 + ticket 03's W5, W6 (the absent-path tests), W7 (docs). Two changes:

1. **GH-path Refine Sub-agent definition** (`agents/dsf-github-tracker-refine.md` — new). A non-LLM `agent_id` that the dispatch's GH-path Sub-agent branch resolves to. The agent's job is to source spec content for the fall-through path; it returns a `RefineEnvelope` whose `agent: "dsf-github-tracker-refine"` field distinguishes it from the local Refine Sub-agent's `agent: "dsf-refine"`. The agent's body is minimal (mirrors `agents/dsf-refine.md:1-10`'s terseness): `**Role:** Source spec content for the GitHub-path T06 fall-through, hand off to `proposeT06FromGhPath` for the PR-open side effects. **Subgraph:** None (deterministic shell + LLM composite — see ticket body). **Skill:** `skills/dsf-refine/` (reused, same content generation logic) + dispatch calls `proposeT06FromGhPath` from `lib/engine/seams/refine-github-path.ts:225`.

The Sub-agent identity's content-generation step uses the local `dsf-refine` skill: it reads `intent.md` (or the ticket's `**Source:**` field), generates the 18-section spec body, and returns the content as a string. The dispatch then calls `proposeT06FromGhPath({ specFileContent, issueNumber, repo: ghRepo, ticketNumber, ticketSlug, ticketPath, featureSlug, specPath, integrationBranch: "master", shellOut })`. The seam parses the frontmatter, builds the envelope, opens PR-A, posts the audit-anchor comment, and returns the envelope. The dispatch applies T06 with the seam's envelope.

2. **GH-path `runAgent` wiring** in `dispatchUnderLock`. After ticket 05's fast-forward branch returns `"absent"`, the GH path falls through to `runAgent({ role: "refine", agentId: "dsf-github-tracker-refine", ... })` instead of `runAgent({ role: "refine", ... })`. The `agentId` is read from the dispatch's args object (passed via the verb surface, mirroring `ghRepo`). The Sub-agent returns a typed envelope that `proposeT06FromGhPath` shaped; the dispatch applies T06 with that envelope. (Implementation detail: the Sub-agent may call `proposeT06FromGhPath` directly and return its envelope, OR may return content + the dispatch calls `proposeT06FromGhPath` — design choice below.)

**Design choice (D6.b):** The Sub-agent returns spec content only. The dispatch calls `proposeT06FromGhPath` and applies T06 with the seam's return. This keeps the LLM focused on content generation and the seam deterministic.

`shellOut` for `proposeT06FromGhPath` comes from `defaultGhShellOut` in `lib/engine/verbs/answer-gate-github.ts:47-66` (production) or a cassette (tests). The dispatch threads it through `runAgent`'s args or via a closure. Cassette test pattern matches `tests/engine/seams/refine-github-path.test.ts:120-180`.

`docs/agents/issue-tracker-github.md` (or the closest equivalent — see AGENTS.md's "Domain boundaries") is updated to document the GH-path T06 flow: `dsf dispatch <NN> --gh-repo=owner/repo` runs the probe, then either fast-forwards with a `dsf-spec-probe` envelope (durable PR-A) or falls through to `proposeT06FromGhPath` (no PR-A yet). Routing table update: the `agents/dsf-refine.md` and any dispatch-routing documents get a row for the GH-path fast-forward.

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md (Future: GitHub probe + Sub-agent wiring)
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0020, ADR-0008 (dispatch architecture), ADR-0019 (source-pointer convergence — superseded by 0020 but referenced for the source-pointer lift)
**Blocked by:** 04 (`--gh-repo` flag), 05 (fast-forward branch — the absent-path fall-through lands here, on top of the existing fall-through to `runAgent`).

Status: needs-triage

## Acceptance criteria (the ticket is done when these pass)

- [ ] **AC-1.** `agents/dsf-github-tracker-refine.md` exists with `**Role:**`, `**Subgraph:**` (none / deterministic composite), `**Skill:**` (`skills/dsf-refine/`), `**Key behaviors:**` (sources from intent.md or ticket Source pointer, returns spec content, dispatch calls `proposeT06FromGhPath`). Mirrors `agents/dsf-refine.md:1-10`'s shape.
- [ ] **AC-2.** Given `trackerKind === "github"`, `ghRepo` is set, `role === "refine"`, `ticket.status === "ready-to-spec"`, `probeGhPrA` returns `"absent"`, when `dispatchUnderLock` runs, then it calls `runAgent({ role: "refine", agentId: "dsf-github-tracker-refine", ... })`; the Sub-agent generates spec content; the dispatch calls `proposeT06FromGhPath({ specFileContent, ... })`; PR-A is opened; the audit log records `agent: "dsf-github-tracker-refine"`; T06 is applied.
- [ ] **AC-3.** Given the GH-path fall-through path fires, when `proposeT06FromGhPath` opens PR-A and posts the audit-anchor comment, then the seam's `shellOut` is `defaultGhShellOut` from `lib/engine/verbs/answer-gate-github.ts:47-66` (production) — no duplication.
- [ ] **AC-4.** Given the GH-path fall-through path fires, when `proposeT06FromGhPath` returns `kind: "refused"`, then the dispatch refuses with `kind: "refused"`, `refusalCode: "DISPATCH_REJECTED"`, the seam's refusal reason in the message; no audit write outside the rejection event.
- [ ] **AC-5.** Given `trackerKind !== "github"` (local path), `ghRepo` is unset, when `dispatchUnderLock` runs, then the dispatch falls through to `runAgent({ role: "refine" })` without the GH-path agentId (regression guard).
- [ ] **AC-6.** `docs/agents/issue-tracker-github.md` (or the equivalent GH-path runtime doc per AGENTS.md's "Domain boundaries") is updated to document:
  - The `--gh-repo` flag on `dsf dispatch` (mirroring `dsf answer-gate`)
  - The fast-forward path (durable PR-A → `dsf-spec-probe` envelope)
  - The fall-through path (absent PR-A → `proposeT06FromGhPath` opens PR-A → `dsf-github-tracker-refine` envelope)
  - The audit-log greppability (`grep "dsf-spec-probe"` for fast-forwards; `grep "dsf-github-tracker-refine"` for Sub-agent fall-throughs)
- [ ] **AC-7.** The `agents/dsf-refine.md` or dispatch-routing table gets a row documenting the GH-path T06 fast-forward (where it lives: `agents/dsf-orchestrator.md` if it exists, otherwise the existing dispatch-routing comment in `lib/engine/verbs/dispatch.ts:1-26`).

## Acceptance tests (mirror AC numbers)

- [ ] AC-1 test: a typecheck assertion that `agents/dsf-github-tracker-refine.md` exists and contains the four required fields (manual check, not a runtime test).
- [ ] AC-2 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — GH-path + `probeGhPrA` returns `"absent"` + `proposeT06FromGhPath` returns `kind: "applied"` → T06 applied; audit log records `agent: "dsf-github-tracker-refine"`.
- [ ] AC-3 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — assert `shellOut` is `defaultGhShellOut` in production wiring (verified by inspecting the dispatch-under-lock call site, not a runtime test).
- [ ] AC-4 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — `proposeT06FromGhPath` returns `kind: "refused"` → dispatch refuses with `DISPATCH_REJECTED`; cassette captures the refusal.
- [ ] AC-5 test: same file — local-path branch unchanged; assert `runAgent` was called with `agentId: undefined` (or absent).
- [ ] AC-6 test: a markdown lint assertion that the doc file exists with the four sections above (manual check).
- [ ] AC-7 test: a markdown lint assertion that the routing table row exists (manual check).

## Audit