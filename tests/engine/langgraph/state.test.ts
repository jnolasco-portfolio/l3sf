// Ticket 02: `lib/engine/langgraph/state.ts` — the pure-Zod subgraph state
// shapes. `BaseSubgraphState` is what every role subgraph receives from the
// dispatch primitive; `FlattenedEnvelope` is the emit-node output contract.
// Both are exercised here as plain Zod values (no LangGraph involved — the
// schemas must not import it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  BaseSubgraphStateSchema,
  FlattenedEnvelopeSchema,
} from "../../../lib/engine/langgraph/state.ts";

const validBaseState = {
  role: "planner",
  prompt: "render the dispatch plan for ticket t-1",
  cwd: "/tmp/l3sf-sandbox",
  operation_id: "op-planner-1",
};

test("BaseSubgraphStateSchema: accepts a well-formed base state", () => {
  assert.deepEqual(BaseSubgraphStateSchema.parse(validBaseState), validBaseState);
});

test("BaseSubgraphStateSchema: rejects a missing field", () => {
  const { operation_id: _omitted, ...partial } = validBaseState;
  assert.throws(() => BaseSubgraphStateSchema.parse(partial), z.ZodError);
});

test("BaseSubgraphStateSchema: rejects an empty prompt", () => {
  assert.throws(
    () => BaseSubgraphStateSchema.parse({ ...validBaseState, prompt: "" }),
    z.ZodError,
  );
});

test("BaseSubgraphStateSchema: tolerates no extra keys (unknown keys are stripped)", () => {
  const parsed = BaseSubgraphStateSchema.parse({
    ...validBaseState,
    extra: "not part of the contract",
  });
  assert.equal((parsed as Record<string, unknown>).extra, undefined);
});

const validEnvelope = {
  operation_id: "op-planner-1",
  ticket_id: "t-1",
  agent: "l3sf-planner",
  status: "succeeded",
  proposed_state: null,
  current_state_observed: "ready-to-implement",
  reason: "plan summary",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-01-01T00:00:00.000Z",
  triage_analysis: null,
  refine_analysis: null,
  refine_approval: null,
  implement_analysis: null,
  review_analysis: null,
  verification_analysis: null,
  merge_analysis: null,
  ci_analysis: null,
};

test("FlattenedEnvelopeSchema: accepts a planner-shaped flattened envelope (all analysis slots null)", () => {
  assert.deepEqual(FlattenedEnvelopeSchema.parse(validEnvelope), validEnvelope);
});

test("FlattenedEnvelopeSchema: accepts an envelope with a real analysis block filled in", () => {
  const withTriage = {
    ...validEnvelope,
    agent: "l3sf-triage",
    current_state_observed: "needs-triage",
    triage_analysis: {
      classification: {
        work_type: "feature",
        urgency: "medium",
        impact: "medium",
        dependencies: [],
        risks: [],
      },
      duplicate_analysis: {
        is_duplicate: false,
        candidate_ticket_ids: [],
        similarity_reason: "no existing ticket matches",
        recommended_action: "continue_investigation",
      },
      body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
    },
  };
  const parsed = FlattenedEnvelopeSchema.parse(withTriage);
  assert.equal(parsed.triage_analysis?.classification.urgency, "medium");
});

test("FlattenedEnvelopeSchema: rejects a missing analysis slot (analysis keys are required, nullable)", () => {
  const { triage_analysis: _omitted, ...withoutTriage } = validEnvelope;
  assert.throws(() => FlattenedEnvelopeSchema.parse(withoutTriage), z.ZodError);
});

test("FlattenedEnvelopeSchema: rejects a bad status", () => {
  assert.throws(
    () => FlattenedEnvelopeSchema.parse({ ...validEnvelope, status: "chaotic" }),
    z.ZodError,
  );
});