#!/usr/bin/env node
// Fixture (a): the worker succeeds and emits exactly one valid `<agent_result>`
// envelope. The dispatch primitive must extract it and report success.
const envelope = {
  operation_id: "op-fixture-valid",
  ticket_id: ".scratch/l3sf-v0/issues/01-hello-world.md",
  agent: "l3sf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "fixture: valid triage envelope",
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
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
};

process.stdout.write(`<agent_result>${JSON.stringify(envelope)}</agent_result>`);
process.exit(0);
