# GH-path Refine (dsf-github-tracker-refine)

**Role:** GitHub-path counterpart of `dsf-refine`. Sourced spec content for the T06 fallthrough path when PR-A is absent on a GitHub-path ticket. Hands off to `proposeT06FromGhPath` (the GH-side seam at `lib/engine/seams/refine-github-path.ts:225`) for the PR-A open + audit-anchor comment. Returns the seam's `RefineEnvelope` to the dispatch (the dispatch applies T06 with the seam's `propose_state: "spec-awaiting-human"`, `agent: "dsf-github-tracker-refine"`).

**Subgraph:** None — deterministic composite. The Sub-agent generates spec content via the existing `dsf-refine` skill (read `intent.md` or ticket `**Source:**`, generate the 18-section spec body, return the content); the dispatch then calls `proposeT06FromGhPath({ specFileContent, issueNumber, repo: ghRepo, ... })` to open PR-A. Refining `proposeT06FromGhPath` to own the LLM step would couple the seam to LangGraph and break its "pure types + Zod" contract (per `lib/engine/seams/refine-github-path.ts:29-32`).

**Skill:** `skills/dsf-refine/` (reused — same content-generation logic; the GH path only adds the PR-A open side effect).

**Key behaviors:**
- Called from `lib/engine/verbs/dispatch.ts` when `trackerKind === "github"` + `role === "refine"` + `ticket.status === "ready-to-spec"` + `probeGhPrA` returns `"absent"`.
- Spec content path: `cwd/.scratch/<feature>/spec.md` (mirroring the local path).
- Reads `issueNumber` from the ticket's local NN (the `ghRepo` Answer Letter maps local NN → GH issue NN via `/dsf-to-tickets` intake).
- Calls `proposeT06FromGhPath` with `shellOut: defaultGhShellOut` from `lib/engine/verbs/answer-gate-github.ts:47-66` (production) or a cassette (tests).
- Envelope `agent: "dsf-github-tracker-refine"` distinguishes the GH-path fallthrough envelopes from local `dsf-refine` Sub-agent envelopes (mirroring `dsf-spec-probe` distinguishing fast-forwards from Sub-agent envelopes).
- Soft-fail on `gh issue comment`: `proposeT06FromGhPath` records a warning but the envelope is still returned (PR exists by that point).

**Ticket history:** ticket 06 (`.scratch/t06-fast-forward/issues/06-dispatch-gh-propose-fallthrough.md`) of the `t06-fast-forward` feature. Blocked on ticket 04 (`--gh-repo` flag) + ticket 05 (GH-path fast-forward branch).