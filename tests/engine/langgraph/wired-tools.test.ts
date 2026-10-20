// Wiring tests: role tool binding (bindRoleTools), subgraph
// option plumbing (toolDeps / policyGate), and an end-to-end subgraph
// run over wired tools. Mirrors tests/engine/langgraph/triage.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bindRoleTools } from "../../../lib/engine/langgraph/role-tools.ts";
import { buildTriageSubgraph } from "../../../lib/engine/langgraph/subgraphs/triage.ts";
import { wiredToolCatalog, type ToolDeps } from "../../../lib/engine/seams/tools.ts";
import { LocalWorkspace } from "../../../lib/engine/seams/workspace/local.ts";
import { LocalArtifactStore } from "../../../lib/engine/seams/artifact-store/local.ts";
import { loadSkill } from "../../../lib/engine/seams/skill-registry.ts";
import { TodoStore } from "../../../lib/engine/seams/todo-store.ts";
import type { Envelope } from "../../../lib/engine/envelope.ts";
import { TriageAnalysisSchema } from "../../../lib/engine/envelope.ts";

const VALID_TRIAGE_ENVELOPE = {
  operation_id: "op-wired-1",
  ticket_id: ".scratch/wired/issues/01.md",
  agent: "dsf-triage",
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
      similarity_reason: "no similar ticket covers this end-to-end dispatch slice",
      recommended_action: "continue_investigation",
    },
    body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
  },
};

function envelopeJson(overrides: Partial<typeof VALID_TRIAGE_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_TRIAGE_ENVELOPE, ...overrides });
}

function makeQueueModel(texts: readonly string[]) {
  const calls: string[] = [];
  const model = {
    specificationVersion: "v4" as const,
    provider: "stub-queue",
    modelId: "stub/queue",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      const text = calls.length < texts.length ? texts[calls.length]! : texts[texts.length - 1]!;
      calls.push(text);
      return { content: [{ type: "text", text }], finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    },
  } as unknown as any;
  return { model, calls };
}

function makeDeps(root: string): ToolDeps {
  return {
    workspace: new LocalWorkspace({ cwd: root }),
    artifactStore: new LocalArtifactStore({ root: join(root, ".artifacts") }),
    skills: { loadSkill },
    todoStore: new TodoStore(),
  };
}

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-wired-subgraph-"));
  execSync("git init -q", { cwd: dir });
  execSync('git config user.name "DSF Test"', { cwd: dir });
  execSync('git config user.email "dsf-test@example.com"', { cwd: dir });
  writeFileSync(join(dir, "README.md"), "hello\n", "utf8");
  execSync("git add -A && git commit -qm init", { cwd: dir });
  return dir;
}

// bindRoleTools ↔ the per-role RoleTooling maps (both derived from the
// same schema literals — pinning that the map wiring is correct). ADR-0019
// adds `write_todo` to the multi-step roles bound here. The 2026-10-10
// triage-hallucination fix (F1) extends this to triage — its 4-step
// procedure (read body → scan duplicates → classify → verify quote) is
// tracked via write_todo so the agent cannot silently skip the read step.
// The implement and review sets carry `context7_query` since the
// implement-review-context7-query spec (commit b82ed6b) expanded both
// role maps for library grounding. The four-tool triage set is the
// supported surface; production observation
// (2026-10-10) shows Ornith-1.5-35B, Anthropic, and OpenAI routes emit
// structured tool_calls under the 8 KB role prompt. The Qwen3.6-35B Q4_XS
// route degrades to text-form tool calls and relies on the corrective retry.
// Research binds `write_todo` too but is a sub-skill reached via
// `skill_run`, not a `ROLE_TOOLING` entry. The deterministic roles
// (merge, ci) remain empty.
test("bindRoleTools binds exactly each role's declared tool subset", () => {
  const expected: Record<string, readonly string[]> = {
    triage: ["read_file", "search_files", "search_content", "write_todo"],
    refine: ["read_file", "search_files", "search_content", "apply_patch", "write_file", "skill_run", "write_todo"],
    research: ["read_file", "search_files", "search_content", "context7_query", "web_search", "write_todo"],
    implement: ["read_file", "search_files", "search_content", "apply_patch", "write_file", "run_tests", "run_typecheck", "inspect_git_diff", "create_commit", "write_todo", "context7_query"],
    review: ["read_file", "search_files", "search_content", "inspect_git_diff", "write_todo", "context7_query"],
    verify: ["read_file", "search_files", "search_content", "run_tests", "run_typecheck", "read_artifact", "write_todo"],
    merge: [],
    ci: [],
  };
  const deps = makeDeps(mkdtempSync(join(tmpdir(), "dsf-bindrole-")));
  for (const [role, names] of Object.entries(expected)) {
    const bound = bindRoleTools(role as "triage" | "refine" | "research" | "implement" | "review" | "verify" | "merge" | "ci", deps, undefined);
    assert.deepEqual(Object.keys(bound).sort(), [...names].sort(), role);
  }
});

// A deny-all gate propagates through bindRoleTools (the gate reaches
// the wrapped execute before the workspace body).
test("bindRoleTools applies the policy gate to the wired executes", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-bindrole-gate-"));
  try {
    const ws = new LocalWorkspace({ cwd: root });
    const deps = makeDeps(root);
    const denyAll = { name: "deny-all", allow: () => ({ allow: false, kind: "deny", reason: "nope" } as const) };
    const bound = bindRoleTools("triage", deps, denyAll);
    await assert.rejects(
      async () => (bound.read_file as unknown as { execute: (input: unknown) => unknown }).execute({ path: "x" }),
      (err: unknown) => {
        assert.ok(err instanceof Error && (err as Error).name === "PolicyDeniedError");
        assert.match((err as Error).message, /nope/);
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// End-to-end: buildTriageSubgraph with toolDeps wires the role tools,
// the plan + toolLoop calls produce a valid envelope, and no wiring
// error is thrown at build time (a binding/schema mismatch would throw).
test("buildTriageSubgraph({ toolDeps }) binds wired tools and runs to an envelope", async () => {
  const root = makeTempGitRepo();
  try {
    const { model } = makeQueueModel([envelopeJson()]);
    const graph = buildTriageSubgraph({ model, toolDeps: makeDeps(root) });
    const result = (await graph.invoke({
      role: "triage",
      prompt: "- ticket_path: .scratch/wired/issues/01.md\n- current_state: needs-triage",
      cwd: root,
      operation_id: "op-wired-1",
    })) as { envelope: Envelope | null };
    assert.notStrictEqual(result.envelope, null);
    assert.equal(result.envelope!.kind, "triage");
    assert.equal(result.envelope!.operation_id, "op-wired-1");
    assert.ok(TriageAnalysisSchema.safeParse(result.envelope!.triage_analysis).success);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
