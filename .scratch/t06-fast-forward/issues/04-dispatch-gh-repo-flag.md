# 04: `dsf dispatch --gh-repo` flag + tracker-kind detection

**What to build:** The verb-surface half of ticket 03's D1.a. Add `--gh-repo=<owner/repo>` flag parsing to `lib/engine/verbs/dispatch.ts:handle` and apply the same tracker-kind detection + refusal pattern that `lib/engine/verbs/answer-gate.ts:530-560` already uses. When `trackerKind === "github"` and `--gh-repo` is missing, refuse with `GH_REPO_REQUIRED`. When `trackerKind !== "github"` and `--gh-repo` is supplied, refuse with `GH_REPO_NOT_APPLICABLE`. Both refusals exit 1 without acquiring the per-ticket lock, without invoking any probe, and without writing any audit event — the same pattern the answer-gate verb uses (refusal is a user-input issue, not a ticket-state issue).

The flag is parsed early (before `findTicketByNN` so the validation runs before any disk lookup), but the `trackerKind` detection requires a disk read of `docs/agents/issue-tracker.md`; the answer-gate verb does it after the lookup. Keep this placement in the dispatch verb too (a missing ticket file shouldn't abort before the user sees the tracker-kind refusal). The flag is also threaded through `dispatchUnderLock` (no behavior change there yet — that lands in ticket 05) so the fast-forward branch can read it without re-parsing.

`loadTrackerKind` already exists in `lib/engine/verbs/answer-gate-github.ts:101-107`. Reuse it via a new import in `dispatch.ts`. The seam has no behavior on its own; the verb is the gate.

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md (Future: GitHub probe)
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0020, ADR-0008 (dispatch architecture)
**Blocked by:** None (first child of ticket 03; can land independently of 05 and 06).

Status: needs-triage

## Acceptance criteria (the ticket is done when these pass)

- [ ] **AC-1.** Given `trackerKind === "github"` and `--gh-repo=<owner/repo>` is supplied, when `dsf dispatch <NN> --gh-repo=owner/repo` runs, then the dispatch proceeds (no refusal) and threads `ghRepo` through `dispatchUnderLock` so ticket 05's fast-forward branch can read it.
- [ ] **AC-2.** Given `trackerKind === "github"` and `--gh-repo` is missing, when `dsf dispatch <NN>` runs (no flag), then the verb refuses with `GH_REPO_REQUIRED` (typed error, exit 1), no ticket lookup, no audit write, no probe invocation.
- [ ] **AC-3.** Given `trackerKind !== "github"` (e.g., `"local"`) and `--gh-repo` is supplied, when `dsf dispatch <NN> --gh-repo=owner/repo` runs, then the verb refuses with `GH_REPO_NOT_APPLICABLE` (typed error, exit 1), no audit write, no probe invocation.
- [ ] **AC-4.** Given `trackerKind !== "github"` and `--gh-repo` is missing, when `dsf dispatch <NN>` runs, then the dispatch proceeds unchanged (the local-path fast-forward probe runs as today). This is the regression guard against accidentally gating the local path on the new flag.
- [ ] **AC-5.** Given the dispatch verb is invoked, when the tracker-kind detection reads `docs/agents/issue-tracker.md`, then it goes through `loadTrackerKind` from `lib/engine/verbs/answer-gate-github.ts:101-107` (no duplication).
- [ ] **AC-6.** Given the dispatch verb refuses with `GH_REPO_REQUIRED` or `GH_REPO_NOT_APPLICABLE`, when the refusal writes to stderr, then it goes through `writeRefusal` from `lib/engine/ticket-index.ts` with the same shape the answer-gate verb uses.
- [ ] **AC-7.** Given a test calls `dispatchUnderLock` directly (not via the CLI), when the GH-path fast-forward branch in ticket 05 needs `ghRepo`, then it reads it from the args object, not from `args.flags["gh-repo"]` (the args object is the dispatch-under-lock input, not the verb-surface input — flag parsing happens once at the verb surface).
- [ ] **AC-8.** `tests/engine/verbs/dispatch-gh-path.test.ts` (new test file) covers AC-1 through AC-4. The same cassette pattern `tests/engine/verbs/dispatch.test.ts` uses is reused; the new file is the GH-path home for tickets 04, 05, and 06's tests, and is built up incrementally.

## Acceptance tests (mirror AC numbers)

- [ ] AC-1 test: spawn `bin/dsf.ts dispatch <NN> --gh-repo=owner/repo` against a GH-tracker repo fixture; assert exit 0 (or a downstream dispatch refusal, not the `GH_REPO_REQUIRED` / `GH_REPO_NOT_APPLICABLE` codes).
- [ ] AC-2 test: spawn `bin/dsf.ts dispatch <NN>` (no flag) against a GH-tracker repo fixture; assert exit 1, stderr matches `/GH_REPO_REQUIRED/`, no `## Audit` JSONL line was written.
- [ ] AC-3 test: spawn `bin/dsf.ts dispatch <NN> --gh-repo=owner/repo` against a local-tracker repo fixture; assert exit 1, stderr matches `/GH_REPO_NOT_APPLICABLE/`, no audit write.
- [ ] AC-4 test: spawn `bin/dsf.ts dispatch <NN>` (no flag) against a local-tracker repo fixture; assert exit 0 on the local-path probe's fast-forward (mirroring `tests/engine/verbs/dispatch.test.ts:1-50` regression coverage).
- [ ] AC-5 test: assert the dispatch verb's tracker-kind detection imports `loadTrackerKind` from `lib/engine/verbs/answer-gate-github.ts` (typecheck assertion, not a runtime test).
- [ ] AC-6 test: assert the refusal messages match the answer-gate verb's strings verbatim (no message drift between the two verbs).
- [ ] AC-7 test: a direct `dispatchUnderLock` call passes `ghRepo` through the args object; the fast-forward branch in ticket 05 reads it via destructuring (covered when ticket 05 lands, asserted here for the public surface).
- [ ] AC-8 test: `tests/engine/verbs/dispatch-gh-path.test.ts` exists and contains 4 test cases minimum (AC-1 through AC-4); ticket 05 and 06 add cases on top.

## Audit