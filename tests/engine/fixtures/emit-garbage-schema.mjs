#!/usr/bin/env node
// Fixture (d): the worker emits JSON inside <agent_result> tags but the JSON
// does not match any envelope variant (kind "triage" with no triage_analysis,
// frame fields missing, proposed_state not a legal state). The dispatch
// primitive must parse it (valid JSON) and fail Zod with
// ENVELOPE_VALIDATION_FAILED.
const garbage = {
  operation_id: "op-fixture-garbage",
  kind: "triage",
  proposed_state: "not-a-state",
  reason: 42,
};

process.stdout.write(`<agent_result>${JSON.stringify(garbage)}</agent_result>`);
process.exit(0);