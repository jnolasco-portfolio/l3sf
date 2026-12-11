#!/usr/bin/env node
// Fixture (e): the worker emits two valid `<agent_result>` blocks before
// exiting. The dispatch primitive must resolve to the LAST block (the worker's
// final answer), distinguished here by `operation_id` and `reason`.
const first = {
  operation_id: "op-fixture-first",
  ticket_id: ".scratch/l3sf-v0/issues/01-hello-world.md",
  agent: "l3sf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "fixture: first (superseded) attempt",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-16T00:00:00Z",
  kind: "triage",
  triage_analysis: {
    classification: {
      work_type: "feature",
      urgency: "low",
      impact: "low",
      dependencies: [],
      risks: [],
    },
    duplicate_analysis: {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "no candidate",
      recommended_action: "continue_investigation",
    },
  },
};

const second = {
  ...first,
  operation_id: "op-fixture-second",
  reason: "fixture: second (final) attempt",
};

process.stdout.write(
  `<agent_result>${JSON.stringify(first)}</agent_result>\n` +
    `<agent_result>${JSON.stringify(second)}</agent_result>`,
);
process.exit(0);