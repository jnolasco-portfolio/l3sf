# 05: GH-path T06 fast-forward (probeGhPrA + buildGhProbeEnvelope)

**What to build:** The dispatch-side half of ticket 03's D2.a, D3, D4, D5 plus W2, W3, W4. Three changes:

1. **Extend `SpecProbeResult`** (`lib/engine/seams/spec-probe.ts:39-48`) to carry `spec_content: string` on the `"durable"` variant. The probe already has the bytes from the `gh api .../contents/...?ref=<headSha>` call (line 231-234); throwing them away and re-fetching on the fast-forward path is wasted I/O. `probeLocalSpec` mirrors this — it already has the file content; the field becomes a deterministic passthrough. The shape change is to `SpecProbeResult`, not to the public surface of `probeGhPrA`.

2. **Add `buildGhProbeEnvelope`** alongside `buildProbeEnvelope` in `lib/engine/verbs/dispatch.ts:101-136`. Same `RefineEnvelope` shape (`agent: "dsf-spec-probe"`, `output_artifacts: []`, populated `refine_analysis`); the `reason` text names the PR-A URL and head SHA from `probeGhPrA`'s durable result instead of the local `spec_path`. The local helper is unchanged.

4. **Add the GH-path fast-forward branch** in `dispatchUnderLock` (`lib/engine/verbs/dispatch.ts:336-400`). Mirrors the existing local-path branch at lines 345-367: when `role === "refine"` AND `ticket.status === "ready-to-spec"` AND `trackerKind === "github"` AND `ghRepo !== ""`, compute `currentIter` from the audit log (same formula: `auditEvents.filter(T06).length + 1`), call `probeGhPrA({ issueNumber, repo: ghRepo, feature, currentIter, shellOut })`. On `"durable"`, build a `dsf-spec-probe` envelope via `buildGhProbeEnvelope`, write `spec_content` to `.scratch/<feature>/spec.md` (so the post-render `access(specPath)` at line 455 finds the content), and apply T06 with that envelope. On `"absent"`, fall through to ticket 06's `proposeT06FromGhPath` wiring.

The GH-path branch lives BEFORE the local-path branch so the dispatch routes correctly when the same ticket has both a local `spec.md` and a remote PR-A: the GH path wins on trackerKind. The dispatch uses the `shellOut` from `lib/engine/verbs/answer-gate-github.ts:defaultGhShellOut` (production) or a cassette (tests), injected via the `dispatchUnderLock` args object — the verb surface layer (ticket 04) threads `ghRepo` and `shellOut` together.

`currentIter` source (D3): the audit log is the single source on both. PR-A's GH spec.md's `iter` is compared against the dispatch's current iter computed from `auditEvents.filter(T06).length + 1`; the audit log on the local ticket file is the only place `currentIter` is computed.

PR-A not yet opened (D4): first-round T06 → `probeGhPrA` returns `"absent"` → fall through to ticket 06. The "first round" detection is implicit (no PR-A → empty `gh pr list` → `"absent"`).

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md (Future: GitHub probe + fast-forward)
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0020, ADR-0008 (dispatch architecture)
**Blocked by:** 04 (`--gh-repo` flag must be in place so `dispatchUnderLock` can read `ghRepo` from its args object).

Status: needs-triage

## Acceptance criteria (the ticket is done when these pass)

- [ ] **AC-1.** Given `trackerKind === "github"`, `ghRepo` is set, `role === "refine"`, `ticket.status === "ready-to-spec"`, and `probeGhPrA` returns `"durable"` with `spec_content` populated, when `dispatchUnderLock` runs, then it writes `spec_content` to `cwd/.scratch/<feature>/spec.md`, builds a `dsf-spec-probe` envelope via `buildGhProbeEnvelope`, applies T06 directly without invoking `runAgent`, and the audit log records `agent: "dsf-spec-probe"`.
- [ ] **AC-2.** Given `trackerKind === "github"`, `ghRepo` is set, `role === "refine"`, `ticket.status === "ready-to-spec"`, and `probeGhPrA` returns `"absent"`, when `dispatchUnderLock` runs, then it falls through to the Sub-agent path (or, after ticket 06 lands, to `proposeT06FromGhPath`). On the ticket-05 standalone path, the fall-through is to `runAgent(role: "refine")` exactly as the local path does today.
- [ ] **AC-3.** Given `trackerKind !== "github"` (local path), `ghRepo` is unset, `role === "refine"`, `ticket.status === "ready-to-spec"`, when `dispatchUnderLock` runs, then the local fast-forward branch at `lib/engine/verbs/dispatch.ts:345-367` runs unchanged (regression guard).
- [ ] **AC-4.** `SpecProbeResult.durable` carries `spec_content: string`. The shape is mirrored on both `probeLocalSpec` and `probeGhPrA`. `probeLocalSpec` populates `spec_content` from the file it reads (line 71); `probeGhPrA` populates it from the decoded base64 payload (line 231-234). Test fixtures in `tests/engine/seams/spec-probe.test.ts` add a `spec_content` field assertion to the durable-test cases (both local and GH).
- [ ] **AC-5.** `buildGhProbeEnvelope({ probe, ticket, ticketNN, feature, currentIter, prUrl, headSha, operationId, timestamp })` returns a `RefineEnvelope` with `agent: "dsf-spec-probe"`, `output_artifacts: []`, populated `refine_analysis` (`spec_path: ".scratch/<feature>/spec.md"`, `spec_version`, `acceptance_criteria_version`, `iter`, `elements`), `reason` text names the PR-A URL and head SHA, and passes the canonical `DispatchEnvelopeSchema.safeParse` validation.
- [ ] **AC-6.** The GH-path fast-forward branch is positioned BEFORE the local-path branch in `dispatchUnderLock` so a ticket with both a local `spec.md` and a remote PR-A routes to the GH path on `trackerKind === "github"`.
- [ ] **AC-7.** `currentIter` computation in the GH-path branch is identical to the local-path branch's formula (`auditEvents.filter(T06).length + 1`); no separate counter, no separate audit anchor.
- [ ] **AC-8.** The dispatch's post-render `hydrateSpecArtifacts` (line 235-269) reads the fast-forward-written `cwd/.scratch/<feature>/spec.md` successfully because the branch wrote `spec_content` to that path before `decide()` runs.
- [ ] **AC-9.** The dispatch's post-render `regenerateAcceptanceChecklist` (line 442-504) runs on the GH-path fast-forward exactly the same way it runs on the local fast-forward; the spec_probe envelope's `output_artifacts: []` does not abort the post-render (verified by the existing `tests/engine/ticket-file-regenerate-ac.test.ts` independence test, which now also covers the GH-path envelope shape).

## Acceptance tests (mirror AC numbers)

- [ ] AC-1 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — GH-path + `probeGhPrA` returns `"durable"` → fast-forward envelope; assert file written, T06 applied, audit log records `agent: "dsf-spec-probe"`.
- [ ] AC-2 test: same file — GH-path + `probeGhPrA` returns `"absent"` → falls through to `runAgent(role: "refine")` (until ticket 06 lands); after ticket 06 lands, falls through to `proposeT06FromGhPath`.
- [ ] AC-3 test: same file — local-path branch unchanged; assert `probeGhPrA` was NOT called.
- [ ] AC-4 test: `tests/engine/seams/spec-probe.test.ts` — durable-test cases (both local and GH) assert `spec_content` is present and matches the file's `payload` / decoded base64.
- [ ] AC-5 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — direct `buildGhProbeEnvelope` invocation with a fixture; assert envelope shape via `DispatchEnvelopeSchema.safeParse`.
- [ ] AC-6 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — GH-tracker repo + local `spec.md` durable + PR-A present → GH fast-forward wins.
- [ ] AC-7 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — dispatch with prior T06 audit events → `currentIter` reflects `filter(T06).length + 1`; verify by feeding `probeGhPrA` a known `currentIter`.
- [ ] AC-8 test: `tests/engine/verbs/dispatch-gh-path.test.ts` — post-render reads `cwd/.scratch/<feature>/spec.md` written by the GH-path branch; assert `specContent !== null`.
- [ ] AC-9 test: `tests/engine/ticket-file-regenerate-ac.test.ts` — independence assertion is extended to cover a `RefineEnvelope` with `agent: "dsf-spec-probe"` (mirroring the local fast-forward's `agent: "dsf-spec-probe"` envelope shape).

## Audit