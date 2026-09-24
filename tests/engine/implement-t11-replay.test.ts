// T11 implement component-harness (ticket 24 verification).
//
// Pins the engine's behavior on the *actual run17 implement envelope body*
// (`.scratch/todo-app/.dsf-debug/implement-2026-09-21T15-39-12-464Z.stdout`,
//  the body the engine refused with `output_artifacts.0: Invalid input`).
//
// Why this exists:
//   Tickets 22 / 23 / 24 are worker-discipline fixes that pre-existed in
//   the tree when run18 launched. The run17 envelope body is the
//   canonical "what the worker actually emitted" fixture for ticket 24's
//   `commit-<sha>` auto-derive claim. If we synthesised the body, we'd
//   be testing the engine against itself.
//
// What this does (Phase 2: the raw-stdout `extractEnvelope` pipeline was
// retired — the tool loop returns a typed envelope via `Output.object` —
// so the harness pins the schema-level guarantees the run17 shape relied on):
//   1. Asserts the run17 output_artifacts[0] (which had no `artifact_id`)
//      parses through the schema and the preprocess fills
//      `artifact_id = "commit-<sha>"`. This is the ticket-24 fix pinned
//      against the real shape.
//   2. Asserts the run17 implement_analysis commits-branch is mutually
//      consistent (commit_sha set, scope_change_reason null). Run18
//      surfaced a new failure where workers violate this invariant —
//      pinned here so the run17 shape stays green.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DispatchEnvelopeSchema } from "../../lib/engine/envelope.ts";

test("T11 harness: schema preprocess fills commit-<sha> for run17's commit-record artifact (ticket 24)", () => {
  // The run17 worker emitted `{type:"commit", uri, sha}` with NO artifact_id.
  // The engine refused with `output_artifacts.0: Invalid input`. The fix
  // (ticket 24) preprocesses RecordArtifactSchema to fill
  // `artifact_id = "commit-<sha>"`. Feed the exact run17 output_artifacts[0]
  // shape through the schema's output_artifacts array path and assert the
  // derived id.
  const parsedEnvelope = {
    operation_id: "dispatch-implement-01",
    ticket_id: "/tmp/capstone-todo/.scratch/todo-app/issues/01.md",
    agent: "dsf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: "ok",
    output_artifacts: [
      {
        type: "commit",
        uri: "file:///tmp/capstone-todo/.git/HEAD",
        sha: "1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
      },
    ],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-09-21T15:36:00Z",
    kind: "implement",
    triage_analysis: null,
    refine_analysis: null,
    refine_approval: null,
    implement_analysis: {
      commit_sha: "1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      files_changed: [],
      tests_added: [],
      known_limitations: [],
      scope_change: false,
      scope_change_reason: null,
    },
    review_analysis: null,
    verification_analysis: null,
    merge_analysis: null,
    ci_analysis: null,
  };
  const parsed = DispatchEnvelopeSchema.safeParse(parsedEnvelope);
  assert.equal(parsed.success, true, `DispatchEnvelopeSchema refused: ${JSON.stringify(parsed, null, 2).slice(0, 600)}`);
  if (parsed.success) {
    const artifacts = (parsed.data as unknown as { output_artifacts: Array<Record<string, unknown>> })
      .output_artifacts;
    assert.equal(artifacts.length, 1);
    assert.equal(
      artifacts[0]!.artifact_id,
      "commit-1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
      "ticket 24 auto-derive fix must fill commit-<sha>",
    );
    assert.equal(artifacts[0]!.type, "commit");
    assert.equal(artifacts[0]!.sha, "1c9813d24e3f0d69ca10a54b0340f4190f2e942b");
  }
});

test("T11 harness: implement_analysis commits-branch is mutually consistent (run17 invariant)", () => {
  // The run17 implement_analysis satisfies the cross-field invariant:
  // when scope_change=false (the commit branch), commit_sha must be a
  // non-null git SHA and scope_change_reason must be null. Run18
  // surfaced a new failure where workers violate this invariant. Pin
  // the run17 shape stays green.
  const parsedEnvelope = {
    operation_id: "dispatch-implement-01",
    ticket_id: "/tmp/capstone-todo/.scratch/todo-app/issues/01.md",
    agent: "dsf-implement",
    status: "succeeded",
    proposed_state: "ready-for-ci",
    current_state_observed: "ready-to-implement",
    reason: "ok",
    output_artifacts: [],
    evidence_refs: [],
    warnings: [],
    errors: [],
    created_at: "2026-09-21T15:36:00Z",
    kind: "implement",
    triage_analysis: null,
    refine_analysis: null,
    refine_approval: null,
    implement_analysis: {
      commit_sha: "1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
      spec_version: "1.0.0",
      acceptance_criteria_version: "1.0.0",
      files_changed: [],
      tests_added: [],
      known_limitations: [],
      scope_change: false,
      scope_change_reason: null,
    },
    review_analysis: null,
    verification_analysis: null,
    merge_analysis: null,
    ci_analysis: null,
  };
  const parsed = DispatchEnvelopeSchema.safeParse(parsedEnvelope);
  assert.equal(parsed.success, true);
});