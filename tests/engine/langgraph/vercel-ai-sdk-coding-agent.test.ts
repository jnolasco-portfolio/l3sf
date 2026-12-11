// The only concrete CodingAgent (spec Implementation Decision 18).
// Drives `run()` end-to-end with a replay cassette as the model slot —
// no network, no provider config. Mirrors the dispatch-test fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { VercelAiSdkCodingAgent } from "../../../lib/engine/langgraph/vercel-ai-sdk-coding-agent.ts";
import { TriageAnalysisSchema } from "../../../lib/engine/envelope.ts";

const VALID_TRIAGE_ENVELOPE = {
  operation_id: "op-coding-1",
  ticket_id: ".scratch/coding-agent/issues/01.md",
  agent: "l3sf-triage",
  status: "succeeded",
  proposed_state: "ready-to-spec",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to specify",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "triage",
  triage_analysis: {
    classification: { work_type: "feature", urgency: "medium", impact: "medium", dependencies: [], risks: [] },
    duplicate_analysis: { is_duplicate: false, candidate_ticket_ids: [], similarity_reason: "no similar ticket covers this end-to-end dispatch slice", recommended_action: "continue_investigation" },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
};

test("VercelAiSdkCodingAgent: run() returns the role envelope via the dispatch primitive (replay cassette model)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-coding-agent-"));
  const cassette = join(dir, "cassette.json");
  writeFileSync(cassette, JSON.stringify(VALID_TRIAGE_ENVELOPE), "utf8");
  const prev = {
    envelope: process.env.L3SF_REPLAY_ENVELOPE,
    script: process.env.REPLAY_SCRIPT,
    model: process.env.L3SF_MODEL,
  };
  process.env.L3SF_REPLAY_ENVELOPE = cassette;
  delete process.env.REPLAY_SCRIPT;
  process.env.L3SF_MODEL = "bogus/no-such-provider"; // replay must win; defense in depth
  try {
    const agent = new VercelAiSdkCodingAgent();
    const out = await agent.run({
      role: "triage",
      prompt: "- ticket_path: .scratch/coding-agent/issues/01.md\n- current_state: needs-triage",
      workspace: { path: dir },
    });
    assert.equal(agent.name, "vercel-ai-sdk");
    assert.equal(out.kind, "triage");
    assert.equal(out.status, "succeeded");
    assert.equal(out.proposed_state, "ready-to-spec");
    assert.equal(out.current_state_observed, "needs-triage");
    assert.ok(TriageAnalysisSchema.safeParse(out.triage_analysis).success);
  } finally {
    if (prev.envelope === undefined) delete process.env.L3SF_REPLAY_ENVELOPE; else process.env.L3SF_REPLAY_ENVELOPE = prev.envelope;
    if (prev.script === undefined) delete process.env.REPLAY_SCRIPT; else process.env.REPLAY_SCRIPT = prev.script;
    if (prev.model === undefined) delete process.env.L3SF_MODEL; else process.env.L3SF_MODEL = prev.model;
    rmSync(dir, { recursive: true, force: true });
  }
});
