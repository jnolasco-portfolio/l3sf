# 03: /dsf-to-tickets GitHub path — wire probeGhPrA + proposeT06FromGhPath into the dispatch

**What to build:** The GitHub-path T06 dispatch. When a ticket's tracker kind is `github` (per `docs/agents/issue-tracker-github.md` + `loadTrackerKind`), the dispatch should consult `probeGhPrA` for a durable PR-A spec.md before invoking any Sub-agent. On `"durable"`, return a `dsf-spec-probe` envelope (fast-forward; mirrors the local fast-forward at `lib/engine/verbs/dispatch.ts:buildProbeEnvelope`). On `"absent"`, call `proposeT06FromGhPath` to open PR-A and return its standard envelope. The local path is unchanged.

The work splits into three sub-areas. Each is a separate implementation ticket blocked on this scoping ticket; this ticket captures the design questions and blocks the work behind them.

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0020, ADR-0008 (dispatch architecture)
**Blocked by:** 02 (probeGhPrA seam landed in 31636fe). Independent of 01 (local fast-forward) but shares the `SpecProbeResult` shape and the `dsf-spec-probe` audit marker.

Status: needs-triage

## Design questions (need resolution before implementation)

- **D1. Verb surface.** Two options: (a) extend `dsf dispatch` with a `--gh-repo=<owner/repo>` flag (mirrors `dsf answer-gate`); (b) add a new `dsf dispatch-gh` verb. Option (a) keeps the verb surface smaller but mixes local and GH paths inside one handler. Option (b) keeps the paths separate but adds verb-surface area. `dsf answer-gate` already uses (a); the dispatch should follow the same pattern for symmetry.
- **D2. Fast-forward content source.** When `probeGhPrA` returns `"durable"`, the dispatch already has the spec content from the `gh api` call inside the probe — but the current `SpecProbeResult` discards the content (only returns the parsed metadata). Two options: (a) extend `SpecProbeResult` to carry the raw content so the fast-forward can write it locally; (b) re-fetch via a second `gh api` call on the fast-forward path. Option (a) keeps the dispatch's shell-call count to one round; option (b) keeps the seam shape clean. The local fast-forward reads the spec from disk; the GH fast-forward has no local file until something writes it. The dispatch's T06 step-9c guard reads `refine_analysis.spec_path`; the spec must exist on disk for the orchestrator-decide gate to accept the envelope.
- **D3. `currentIter` source.** The local fast-forward computes `currentIter` from `auditEvents.filter(T06).length + 1` (`lib/engine/verbs/dispatch.ts:347-350`). The GH path reads the same audit trail via the ticket's local file, so the formula is identical — but the formula assumes a single audit-log per ticket. Confirm with the GH-path runtime that audit events from the GH-path Issue comments resolve to the same on-disk `## Audit` section as the local file (they should, per the `gh issue comment --body '<T06 announcement>'` audit anchor).
- **D4. PR-A not yet opened (round 1).** On the first T06 of a ticket, no PR-A exists; `probeGhPrA` returns `"absent"`; the dispatch falls through to `proposeT06FromGhPath`. This is the expected behavior and matches the local fast-forward's first-round behavior. No special case.
- **D5. Sub-agent on the GH path.** The local dispatch calls `runAgent(role: "refine", ...)` which routes to the Refine LangGraph subgraph. The GH path's `proposeT06FromGhPath` is NOT a LangGraph subgraph; it is a pure seam function that runs `gh`/`git` shell commands. The dispatch must NOT call the Refine subgraph on the GH path — it should call `proposeT06FromGhPath` directly. This is a meaningful divergence from the local path: the GH-path Sub-agent is a deterministic shell sequence, not an LLM-driven subgraph.

## Work items (each is a separate implementation ticket)

- **W1. Verb flag.** Add `--gh-repo=<owner/repo>` to `dsf dispatch` (option D1.a). Add `trackerKind` detection at the top of the verb (mirroring `lib/engine/verbs/answer-gate.ts:541`). Refuse the dispatch with a typed error when `--gh-repo` is supplied but tracker kind is not `github`, and when tracker kind is `github` but `--gh-repo` is missing.
- **W2. Fast-forward branch.** Add a `trackerKind === "github" && role === "refine" && ticket.status === "ready-to-spec"` branch that calls `probeGhPrA` (per W3 below) and, on `"durable"`, returns a `dsf-spec-probe` envelope (per W4 below). On `"absent"`, falls through to W5.
- **W3. Spec content on fast-forward.** Decide between D2.a (extend `SpecProbeResult` to carry raw content) and D2.b (re-fetch). Recommended: D2.a. The probe already has the content from the `gh api` call; throwing it away and re-fetching is wasted I/O. Update `probeGhPrA` to carry `spec_content: string` in the durable result; the test fixture needs an additional `spec_content` field on the durable-test assertion.
- **W4. dsf-spec-probe envelope on the GH path.** Add a `buildGhProbeEnvelope(...)` helper alongside `buildProbeEnvelope` in `lib/engine/verbs/dispatch.ts`. The GH variant has the same shape (RefineEnvelope with `agent: "dsf-spec-probe"`, `output_artifacts: []`, populated `refine_analysis`) but the `reason` text names the PR-A URL and head SHA instead of the local `spec_path`. The local helper is unchanged.
- **W5. Sub-agent fallback.** On `trackerKind === "github" && role === "refine"` with `probeGhPrA` returning `"absent"`, call `proposeT06FromGhPath` instead of `runAgent`. The dispatch must construct `proposeT06FromGhPath` options from the ticket's current state (issue number from the tracker config, repo from `--gh-repo`, spec file content from the Refine Sub-agent's output, etc.). The Refine Sub-agent's output on the GH path is a separate design question (the local Sub-agent returns a typed envelope; the GH path may not have an LLM step at all).
- **W6. Tests.** Add a new test file `tests/engine/verbs/dispatch-gh-path.test.ts` covering: (a) `trackerKind === "github"` + `probeGhPrA` returns `"durable"` → fast-forward envelope; (b) `trackerKind === "github"` + `probeGhPrA` returns `"absent"` → `proposeT06FromGhPath` called; (c) `trackerKind === "github"` + `--gh-repo` missing → typed error; (d) `trackerKind !== "github"` + `--gh-repo` supplied → typed error. Use the same cassette pattern `refine-github-path.test.ts` and `repository-gh.test.ts` use.
- **W7. Documentation.** Update `docs/agents/issue-tracker-github.md` to document the `--gh-repo` flag on `dsf dispatch` and the fast-forward behavior. Add the `T06 fast-forward (GH path)` row to the routing table in the dispatch docs (or wherever the routing table lives; check `agents/dsf-dispatch.md` if it exists).

## Acceptance criteria (the ticket is done when these pass)

- [ ] **D1** resolved. Recommendation: option (a) — extend `dsf dispatch` with `--gh-repo=<owner/repo>`. Symmetry with `dsf answer-gate`; smaller verb surface.
- [ ] **D2** resolved. Recommendation: option (a) — extend `SpecProbeResult` to carry raw content. Avoids re-fetch.
- [ ] **D3** confirmed. The audit-log section is the single source of truth for `currentIter` on both paths.
- [ ] **D4** confirmed. First-round T06 on the GH path always falls through to `proposeT06FromGhPath`.
- [ ] **D5** confirmed. The GH path does not call the Refine LangGraph subgraph; it calls `proposeT06FromGhPath` directly.
- [ ] **W1** landed: `--gh-repo` flag, tracker-kind detection, typed-error refusals.
- [ ] **W2** landed: GH-path fast-forward branch.
- [ ] **W3** landed: `probeGhPrA` returns `spec_content` on `"durable"`.
- [ ] **W4** landed: `buildGhProbeEnvelope` helper.
- [ ] **W5** landed: `proposeT06FromGhPath` invocation on the GH-path fallthrough.
- [ ] **W6** landed: 4 new test cases in `tests/engine/verbs/dispatch-gh-path.test.ts`.
- [ ] **W7** landed: `docs/agents/issue-tracker-github.md` updated; routing table updated.
- [ ] Given a GH-path ticket with PR-A already open and a durable spec at iter matching the dispatch's current iter, when `dsf dispatch <NN> --gh-repo=owner/repo` runs, then the dispatch returns a `dsf-spec-probe` envelope (fast-forward), `proposeT06FromGhPath` is NOT called, and the audit log records `agent: "dsf-spec-probe"`.
- [ ] Given a GH-path ticket with no PR-A yet, when `dsf dispatch <NN> --gh-repo=owner/repo` runs, then the dispatch calls `proposeT06FromGhPath` (Sub-agent fast-forward falls through), and the audit log records `agent: "dsf-github-tracker-refine"`.
- [ ] Given `dsf dispatch <NN>` is run on a GH-path ticket without `--gh-repo`, when the verb executes, then it refuses with a typed error (`--gh-repo=<owner/repo> required for github tracker`) and exits 1 without writing the audit log.

## Audit
