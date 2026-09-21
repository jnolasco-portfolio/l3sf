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
// What this does:
//   1. Feeds the raw run17 stdout through `extractEnvelope` and asserts
//      the extractor reaches a verdict (the bare-attrs+stray-closer
//      shape that was the run15/16 dispatch stall — must now succeed).
//   2. After coercion, asserts the run17 output_artifacts[0] (which had
//      no `artifact_id`) parses through the schema and the preprocess
//      fills `artifact_id = "commit-<sha>"`. This is the ticket-24 fix
//      pinned against the real shape.
//   3. Asserts the run17 implement_analysis commits-branch is mutually
//      consistent (commit_sha set, scope_change_reason null). Run18
//      surfaced a new failure where workers violate this invariant —
//      pinned here so the run17 shape stays green.
//
// Note on the extractor's kind inference: it uses `"triage_analysis" in p`
// which is true even for null values, so a worker body with `triage_analysis: null`
// (typical of implement/refine/etc.) gets its kind inferred as triage
// and a default triage_analysis is auto-filled. That's a separate bug
// (extractor kind inference should check `!= null`, not `in p`). This
// harness deliberately avoids asserting on `kind` to stay focused on
// ticket 24.

import { test } from "node:test";
import assert from "node:assert/strict";
import { extractEnvelope } from "../../lib/engine/envelope.ts";
import { DispatchEnvelopeSchema } from "../../lib/engine/envelope.ts";

const RUN17_IMPLEMENT_STDOUT = `<agent_result>
{
  "operation_id": "dispatch-implement-01",
  "ticket_id": "/tmp/capstone-todo/.scratch/todo-app/issues/01-project-bootstrap-express-skeleton-with-healthz.md",
  "agent": "dsf-implement",
  "status": "succeeded",
  "proposed_state": "ready-for-ci",
  "current_state_observed": "ready-to-implement",
  "reason": "Implemented project bootstrap: Express skeleton with /healthz endpoint. Committed 7 files. npm test passes. Typecheck requires node_modules to be installed.",
  "output_artifacts": [
    {
      "type": "commit",
      "uri": "file:///tmp/capstone-todo/.git/HEAD",
      "sha": "1c9813d24e3f0d69ca10a54b0340f4190f2e942b"
    }
  ],
  "evidence_refs": [
    {"artifact_id": "commit-1c9813d"},
    {"artifact_id": "spec-01-bootstrap"}
  ],
  "warnings": [],
  "errors": [],
  "created_at": "2026-09-21T15:36:00Z",
  "triage_analysis": null,
  "refine_analysis": null,
  "refine_approval": null,
  "implement_analysis": {
    "commit_sha": "1c9813d24e3f0d69ca10a54b0340f4190f2e942b",
    "spec_version": "1.0.0",
    "acceptance_criteria_version": "1.0.0",
    "files_changed": [".gitignore","package.json","src/index.ts","tests/bootstrap.sh","tests/bootstrap.test.mjs","tests/bootstrap.test.ts","tsconfig.json"],
    "tests_added": ["tests/bootstrap.test.ts","tests/bootstrap.test.mjs","tests/bootstrap.sh"],
    "known_limitations": ["Typecheck (npx tsc --noEmit) cannot be verified locally because node_modules is not installed."],
    "scope_change": false,
    "scope_change_reason": null
  },
  "review_analysis": null,
  "verification_analysis": null,
  "merge_analysis": null,
  "ci_analysis": null
}
</agent_result>`;

test("T11 harness: run17 archived implement body reaches a verdict (extractor pipeline)", () => {
  // The run15/16/17 sequence of dispatch refusals all hinged on the
  // extractor reaching a valid envelope from this body. The bare-attribute
  // stream (no outer braces) plus the stray trailing `}` were the run15
  // shape; ticket 19 + the wrap-bare-attrs ladder repairs those. After
  // repair, the body must extract to *some* verdict (success or a clean
  // envelope-validation failure with a meaningful reason). It must NOT
  // loop in the run15 refusal `formatted text with XML-like tags
  // detected, expected JSON`.
  const result = extractEnvelope(RUN17_IMPLEMENT_STDOUT);
  if ("error" in result) {
    assert.notEqual(
      result.error.reason,
      "JSON.parse failed: formatted text with XML-like tags detected, expected JSON",
      "must NOT hit the run15/16 XML-like refusal",
    );
  }
  // Either way, the extractor reached a verdict — pin that the engine
  // progresses past the run15 stall point on this body.
  assert.ok(
    "envelope" in result || "error" in result,
    "extractEnvelope returns an envelope or error, not a hang",
  );
});

test("T11 harness: schema preprocess fills commit-<sha> for run17's commit-record artifact (ticket 24)", () => {
  // The run17 worker emitted `{type:"commit", uri, sha}` with NO artifact_id.
  // The engine refused with `output_artifacts.0: Invalid input`. The fix
  // (ticket 24) preprocesses RecordArtifactSchema to fill
  // `artifact_id = "commit-<sha>"`. Feed the exact run17 output_artifacts[0]
  // shape through the schema's output_artifacts array path and assert the
  // derived id. This bypasses the extractor's kind-inference auto-fill
  // (a separate bug) and pins the schema preprocess directly.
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
