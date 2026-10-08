// Dispatch primitive tests (ticket 13 / ADR-0011 era). Every role — planner
// plus the seven workflow roles — runs through its LangGraph subgraph; the
// opencode subprocess carrier (provider registry, spawn pipeline, `--auto`,
// harness env, retry loop) was retired with ticket 13. The remaining
// invariants pinned here:
//   - unknown roles are refused with a typed `SPAWN_FAILED` DispatchError
//     naming the known subgraph carriers, before any prompt resolution;
//   - a known workflow role resolves the bundled role prompt
//     (`lib/engine/langgraph/prompts/dsf-<role>.md`) and returns the typed
//     envelope its subgraph produced (driven by the DSF_REPLAY_ENVELOPE
//     cassette so no LLM / network is needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DispatchError, runAgent } from "../../lib/engine/dispatch.ts";

const TRIAGE_ENVELOPE_JSON = JSON.stringify({
  operation_id: "op-001",
  ticket_id: ".scratch/dsf-v0/issues/01-triage.md",
  agent: "dsf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2025-01-01T00:00:00Z",
  kind: "triage",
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
      similarity_reason: "no similar tickets",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
});

// --- Unknown-role refusal (the retired carrier's dispatch fall-through) ---

test("dispatch.runAgent: SPAWN_FAILED for a role with no LangGraph subgraph carrier", async () => {
  // Ticket 13: the subprocess carrier is retired. A role with no registered
  // subgraph is refused with a typed DispatchError — verb handlers see the
  // same SPAWN_FAILED shape the carrier refusal used, but the message names
  // the subgraph carriers.
  await assert.rejects(
    runAgent({ role: "nonexistent-role", prompt: "# ROLE" }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match(
        (err as DispatchError).message,
        /no LangGraph subgraph carrier registered for role 'nonexistent-role'/,
      );
      assert.match(
        (err as DispatchError).message,
        /planner, triage, refine, implement, review, verify, merge, ci/,
      );
      return true;
    },
  );
});

test("dispatch.runAgent: the unknown-role refusal fires before any prompt resolution", async () => {
  // Refusal happens in the dispatcher before renderPrompt/readRolePrompt runs,
  // so even a role without a bundled prompt file (or with no `prompt` at all)
  // gets the same typed refusal.
  await assert.rejects(
    runAgent({ role: "nonexistent-role" }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match(
        (err as DispatchError).message,
        /no LangGraph subgraph carrier registered for role 'nonexistent-role'/,
      );
      return true;
    },
  );
});

// --- Bundled role prompt + subgraph dispatch (replay cassette) ---

test("dispatch.runAgent: resolves the bundled role prompt and returns the envelope via replay cassette", async () => {
  // Drives the triage subgraph with the DSF_REPLAY_ENVELOPE cassette (no LLM,
  // no network). With no `prompt` override, renderPrompt must resolve the
  // bundled `lib/engine/langgraph/prompts/dsf-triage.md` — if that file were
  // missing, readRolePrompt would raise SPAWN_FAILED before the subgraph ran.
  const dir = mkdtempSync(join(tmpdir(), "dsf-dispatch-bundle-"));
  const envelopePath = join(dir, "canned-envelope.json");
  writeFileSync(envelopePath, TRIAGE_ENVELOPE_JSON);
  const previous = process.env["DSF_REPLAY_ENVELOPE"];
  process.env["DSF_REPLAY_ENVELOPE"] = envelopePath;
  try {
    const envelope = await runAgent({ role: "triage" });
    assert.equal(envelope.kind, "triage");
    assert.equal(envelope.proposed_state, "ready-to-spec");
    assert.equal(envelope.operation_id, "op-001");
  } finally {
    if (previous === undefined) delete process.env["DSF_REPLAY_ENVELOPE"];
    else process.env["DSF_REPLAY_ENVELOPE"] = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dispatch.runAgent: a stale replay cassette surface does not resurrect the carrier", async () => {
  // The legacy OPENCODE_BIN / mock-binary seam fed the retired carrier. The
  // subgraph path ignores it entirely: a workflow role still returns its
  // subgraph envelope (via cassette), never a spawn result.
  const dir = mkdtempSync(join(tmpdir(), "dsf-dispatch-cassette-"));
  const envelopePath = join(dir, "canned-envelope.json");
  writeFileSync(envelopePath, TRIAGE_ENVELOPE_JSON);
  const previousEnvelope = process.env["DSF_REPLAY_ENVELOPE"];
  const previousBin = process.env["OPENCODE_BIN"];
  process.env["DSF_REPLAY_ENVELOPE"] = envelopePath;
  process.env["OPENCODE_BIN"] = "/does/not/exist/opencode";
  try {
    const envelope = await runAgent({ role: "triage" });
    assert.equal(envelope.kind, "triage");
  } finally {
    if (previousEnvelope === undefined) delete process.env["DSF_REPLAY_ENVELOPE"];
    else process.env["DSF_REPLAY_ENVELOPE"] = previousEnvelope;
    if (previousBin === undefined) delete process.env["OPENCODE_BIN"];
    else process.env["OPENCODE_BIN"] = previousBin;
    rmSync(dir, { recursive: true, force: true });
  }
});