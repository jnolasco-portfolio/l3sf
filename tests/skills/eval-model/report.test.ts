// Verdict-logic tests for the eval-model report. The rules are deterministic,
// so they are pinned here rather than observed live.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  EvalOutputSchema,
  type EvalOutput,
  type GlobalVerdict,
  type Prerequisites,
  type ProbeResult,
  type ProbeStatus,
  type RoleName,
  type RoleProbeRun,
  type RoleProbeSummary,
} from "../../../skills/eval-model/schemas.ts";
import {
  evaluateGlobal,
  evaluateRole,
  renderReport,
} from "../../../skills/eval-model/report.ts";

const LATENCY = { samples: 1, meanMs: 100, minMs: 100, maxMs: 100 };

function passStatuses(role: RoleName): Record<string, ProbeStatus> {
  const base: Record<string, ProbeStatus> = {
    R_chat: "pass",
    R_grammar: "pass",
    R_auto: "pass",
    R_args_schema: "pass",
    R_loop: "pass",
    R_terminal: "pass",
    R_latency: "pass",
  };
  if (role === "triage") base["R_quote"] = "pass";
  return base;
}

function run(role: RoleName, statuses: Record<string, ProbeStatus>): RoleProbeRun {
  const results: ProbeResult[] = Object.entries(statuses).map(([id, status]) => ({
    id,
    status,
    detail: `${id} is ${status}`,
  }));
  return { role, results, phase1LatencyMs: LATENCY };
}

function summary(role: RoleName, verdict: RoleProbeSummary["verdict"]): RoleProbeSummary {
  return { role, verdict, probes: [], phase1LatencyMs: LATENCY, notes: [] };
}

const PREREQ_OK: Prerequisites = {
  promptCache: true,
  sizeFit: "fit",
  modelSizeBytes: 100,
  vramBytes: 200,
  concurrent: "skipped",
  server5xxRate: 0,
  totalRequests: 10,
};

// ---------------------------------------------------------------------------
// evaluateRole
// ---------------------------------------------------------------------------

test("a fully-passing role is verdict pass", () => {
  const result = evaluateRole(run("triage", passStatuses("triage")));
  assert.equal(result.verdict, "pass");
  assert.equal(result.notes.length, 0);
});

test("a failing chat round-trip fails the role", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_chat: "fail" }));
  assert.equal(result.verdict, "fail");
  assert.match(result.notes.join(" "), /chat round-trip/);
});

test("arguments failing the tool schema fail the role", () => {
  const result = evaluateRole(run("implement", { ...passStatuses("implement"), R_args_schema: "fail" }));
  assert.equal(result.verdict, "fail");
});

test("no structured tool calling (grammar + auto both fail) fails the role", () => {
  const result = evaluateRole(
    run("refine", { ...passStatuses("refine"), R_grammar: "fail", R_auto: "fail" }),
  );
  assert.equal(result.verdict, "fail");
});

test("a stalled loop fails the role", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_loop: "fail" }));
  assert.equal(result.verdict, "fail");
  assert.match(result.notes.join(" "), /loop/);
});

test("grammar failing alone is conditional (auto still works)", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_grammar: "fail" }));
  assert.equal(result.verdict, "conditional");
});

test("a terminal parse failure is conditional (corrective retry nets it)", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_terminal: "fail" }));
  assert.equal(result.verdict, "conditional");
});

test("a hallucinated quote is conditional (body_quote retry nets it)", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_quote: "fail" }));
  assert.equal(result.verdict, "conditional");
  assert.match(result.notes.join(" "), /body_quote/);
});

test("latency over budget is conditional, not a failure", () => {
  const result = evaluateRole(run("triage", { ...passStatuses("triage"), R_latency: "warn" }));
  assert.equal(result.verdict, "conditional");
});

test("skipped probes never fail a role on their own", () => {
  const result = evaluateRole(
    run("triage", { ...passStatuses("triage"), R_quote: "skip", R_terminal: "skip" }),
  );
  assert.equal(result.verdict, "pass");
});

// ---------------------------------------------------------------------------
// evaluateGlobal
// ---------------------------------------------------------------------------

test("global passes when every in-scope role passes", () => {
  const global = evaluateGlobal(
    [summary("triage", "pass"), summary("implement", "pass")],
    PREREQ_OK,
  );
  assert.equal(global.globalVerdict, "pass");
  assert.match(global.summary, /2 pass/);
});

test("global is conditional when any role is conditional", () => {
  const global = evaluateGlobal(
    [summary("triage", "pass"), summary("implement", "conditional")],
    PREREQ_OK,
  );
  assert.equal(global.globalVerdict, "conditional");
  assert.ok(global.recommendations.some((r) => r.includes("implement")));
});

test("global fails when any role fails", () => {
  const global = evaluateGlobal(
    [summary("triage", "fail"), summary("implement", "pass")],
    PREREQ_OK,
  );
  assert.equal(global.globalVerdict, "fail");
  assert.ok(global.recommendations.some((r) => r.includes("Do not adopt")));
});

test("a 5xx-heavy server forces a global fail", () => {
  const global = evaluateGlobal([summary("triage", "pass")], {
    ...PREREQ_OK,
    server5xxRate: 0.5,
    totalRequests: 20,
  });
  assert.equal(global.globalVerdict, "fail");
  assert.ok(global.recommendations.some((r) => r.includes("Server instability")));
});

test("an oversized model adds a VRAM recommendation", () => {
  const global = evaluateGlobal([summary("triage", "pass")], { ...PREREQ_OK, sizeFit: "over" });
  assert.ok(global.recommendations.some((r) => r.includes("VRAM")));
});

// ---------------------------------------------------------------------------
// renderReport
// ---------------------------------------------------------------------------

function sampleOutput(globalVerdict: GlobalVerdict = "pass"): EvalOutput {
  return {
    model: "openai/test-model",
    baseUrl: "http://test.local/v1",
    globalVerdict,
    perRole: [
      {
        role: "triage",
        verdict: "pass",
        probes: [{ id: "R_chat", status: "pass" }],
        phase1LatencyMs: LATENCY,
        notes: [],
      },
    ],
    prerequisites: PREREQ_OK,
    summary: "1 pass, 0 conditional, 0 fail (of 1 role(s) evaluated)",
    recommendations: ["Adopt as the default."],
  };
}

test("renderReport text includes the verdict, roles, and recommendations", () => {
  const text = renderReport(sampleOutput(), "text");
  assert.match(text, /L3SF model evaluation/);
  assert.match(text, /verdict:\s+PASS/);
  assert.match(text, /triage/);
  assert.match(text, /Recommendations/);
});

test("renderReport json round-trips through EvalOutputSchema", () => {
  const json = renderReport(sampleOutput(), "json");
  const parsed = EvalOutputSchema.parse(JSON.parse(json));
  assert.equal(parsed.model, "openai/test-model");
  assert.equal(parsed.globalVerdict, "pass");
});

test("renderReport markdown renders a role table", () => {
  const md = renderReport(sampleOutput("conditional"), "markdown");
  assert.match(md, /^# L3SF model evaluation — CONDITIONAL/);
  assert.match(md, /\| Role \| Verdict \|/);
});
