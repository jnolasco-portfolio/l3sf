// Ticket 02: the planner subgraph (`lib/engine/langgraph/subgraphs/planner.ts`)
// and its `dispatch.runAgent({ role: "planner" })` wiring. Driven end-to-end
// with the shared v4 stub model — no CLI, no network. The subgraph-direct
// tests exercise the `plan → emit` state machine; the runAgent tests pin the
// dispatch overload (planner returns the flattened envelope) and the
// no-prompt refusal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildPlannerSubgraph,
  type PlannerSubgraphState,
} from "../../../lib/engine/langgraph/subgraphs/planner.ts";
import { DispatchError, runAgent } from "../../../lib/engine/dispatch.ts";
import { makeStubModel } from "../../helpers/stub-model.ts";

const planFixture = {
  summary: "Route ticket t-1 to implement: spec is approved and ready",
  ticket_id: "t-1",
  current_state_observed: "ready-to-implement",
  next_step: { role: "implement", rationale: "spec and ADR approved by human gate" },
};

function makePlanModel(summary = "default plan") {
  return makeStubModel({
    generate: () =>
      JSON.stringify({
        ...planFixture,
        summary,
      }),
  });
}

const validInvokeInput = {
  role: "planner",
  prompt: "Decide the next dispatch action for ticket t-1.",
  cwd: "/tmp/l3sf-sandbox",
  operation_id: "op-planner-1",
};

test("planner subgraph: plan → emit produces a flattened envelope with all analysis slots null", async () => {
  const graph = buildPlannerSubgraph({ model: makePlanModel(planFixture.summary) });
  const result = (await graph.invoke(validInvokeInput)) as PlannerSubgraphState;

  // The plan node parsed the model output against DispatchPlanSchema.
  assert.ok(result.dispatch_plan, "dispatch_plan must be populated");
  assert.equal(result.dispatch_plan.ticket_id, "t-1");
  assert.equal(result.dispatch_plan.current_state_observed, "ready-to-implement");
  assert.equal(result.dispatch_plan.next_step.role, "implement");

  // The emit node stamped the flat envelope.
  assert.ok(result.envelope, "envelope must be populated");
  assert.equal(result.envelope.operation_id, "op-planner-1");
  assert.equal(result.envelope.agent, "l3sf-planner");
  assert.equal(result.envelope.status, "succeeded");
  assert.equal(result.envelope.proposed_state, null);
  assert.equal(result.envelope.current_state_observed, "ready-to-implement");
  assert.equal(result.envelope.reason, planFixture.summary);
  assert.deepEqual(result.envelope.output_artifacts, []);
  assert.deepEqual(result.envelope.evidence_refs, []);
  assert.deepEqual(result.envelope.warnings, []);
  assert.deepEqual(result.envelope.errors, []);
  for (const slot of [
    "triage_analysis",
    "refine_analysis",
    "refine_approval",
    "implement_analysis",
    "review_analysis",
    "verification_analysis",
    "merge_analysis",
    "ci_analysis",
  ] as const) {
    assert.equal(result.envelope[slot], null, `${slot} must be null for the planner`);
  }
});

test("planner subgraph: rejects when the model output fails DispatchPlanSchema", async () => {
  const badModel = makeStubModel({ generate: () => JSON.stringify({ summary: 42 }) });
  const graph = buildPlannerSubgraph({ model: badModel });

  await assert.rejects(() => graph.invoke(validInvokeInput));
});

test("runAgent: planner role returns the flattened envelope via the subgraph (stub model)", async () => {
  const envelope = await runAgent({
    role: "planner",
    prompt: validInvokeInput.prompt,
    model: makePlanModel("E2E plan"),
    cwd: "/tmp/l3sf-sandbox",
  });

  assert.equal(envelope.agent, "l3sf-planner");
  assert.equal(envelope.status, "succeeded");
  assert.equal(envelope.reason, "E2E plan");
  assert.equal(envelope.ticket_id, "t-1");
  assert.equal(envelope.current_state_observed, "ready-to-implement");
  assert.equal(envelope.operation_id.length > 0, true, "a fresh operation_id is stamped");
  assert.equal(envelope.implement_analysis, null);
});

test("runAgent: planner role without a prompt raises SPAWN_FAILED (no role prompt file to fall back on)", async () => {
  // Point L3SF_HOME at an empty temp dir so readRolePrompt deterministically
  // finds no `agents/l3sf-planner.md` anywhere on its search path.
  const home = mkdtempSync(join(tmpdir(), "l3sf-planner-no-prompt-"));
  try {
    await assert.rejects(
      runAgent({
        role: "planner",
        model: makePlanModel(),
        l3sfHomeOverride: home,
      }),
      (err: unknown) => {
        assert.ok(err instanceof DispatchError, "expected DispatchError");
        assert.equal((err as DispatchError).code, "SPAWN_FAILED");
        assert.match((err as DispatchError).message, /role prompt file not found/);
        return true;
      },
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});