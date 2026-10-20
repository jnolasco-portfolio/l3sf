// ADR-0011 reference audit (ticket 13). Pins the *retired surface* — every
// opencode-era runtime artifact this ticket deleted must stay gone, and every
// re-homed artifact must exist in its canonical post-0011 location. The
// runtime is now fully in-process (LangGraph subgraphs); opencode survives
// only as the CLI the human runs `dsf tui` through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const exists = (rel: string): boolean => existsSync(join(ROOT, rel));

const WORKFLOW_ROLES = [
  "triage",
  "refine",
  "research",
  "implement",
  "review",
  "verify",
  "merge",
  "ci",
] as const;

// 1. The subprocess carrier module is gone.
test("ADR-0011: lib/engine/providers/ is deleted", () => {
  assert.ok(!exists("lib/engine/providers"), "providers/ must not exist");
  assert.ok(!exists("tests/engine/providers"), "providers tests must not exist");
});

// 2. The opencode-era agent layout is gone; role prompts live in the bundle.
test("ADR-0011: role prompts ship in the engine bundle", () => {
  for (const role of WORKFLOW_ROLES) {
    const bundle = `lib/engine/langgraph/prompts/dsf-${role}.md`;
    assert.ok(exists(bundle), `${bundle} must exist`);
    assert.ok(read(bundle).trim().length > 0, `${bundle} must be non-empty`);
  }
  assert.ok(exists("agents/dsf-triage.md"), "top-level agents/dsf-*.md must exist (active agent definitions)");
  assert.ok(read("agents/dsf-triage.md").trim().length > 100, "agent definition must be more than a pointer");
  assert.ok(
    !exists(".opencode/agents"),
    ".opencode/agents/ symlink layout must be deleted",
  );
});

// 3. The agent definitions are active, documentation-only bundles.
test("ADR-0011: agents/dsf-<role>.md are active documentation-only definitions", () => {
  for (const role of WORKFLOW_ROLES) {
    const def = `agents/dsf-${role}.md`;
    assert.ok(exists(def), `${def} must exist`);
    // Each definition is a real role spec, not a single-line pointer back to
    // the bundle: it names the subgraph and references the bundled prompt.
    assert.ok(
      read(def).trim().length > 100,
      `${def} must be a full definition, not a pointer`,
    );
    assert.match(
      read(def),
      new RegExp(`lib/engine/langgraph/prompts/dsf-${role}\\.md`),
      `${def} must reference the bundled prompt`,
    );
  }
  // agents/ holds the active role definitions (incl. the orchestrator router
  // doc, which is documentation-only and references no dsf-orchestrator prompt
  // bundle, and the dsf-research sub-skill doc, ADR-0017) and nothing else.
  const leftovers = readdirSync(join(ROOT, "agents")).filter(
    (e) => e !== "dsf-triage.md" && e !== "dsf-refine.md" &&
      e !== "dsf-implement.md" && e !== "dsf-review.md" &&
      e !== "dsf-verify.md" && e !== "dsf-merge.md" &&
      e !== "dsf-ci.md" && e !== "dsf-orchestrator.md" &&
      e !== "dsf-research.md",
  );
  assert.deepEqual(leftovers, [], `agents/ should hold only the active role definitions`);
});

// 4. The harness env shipper is gone from the runtime.
test("ADR-0011: harness-permissions.ts ships policy only — no env builder", () => {
  const src = read("lib/engine/harness-permissions.ts");
  assert.ok(!src.includes("export function buildHarnessSpawnEnv"));
  assert.ok(!src.includes("HARNESS_OPENCODE_PERMISSION ="));
  assert.ok(!src.includes("DSF_ROLE:"));
  assert.ok(src.includes("export function getRolePermissionBlock"));
});

// 5. dispatch.ts no longer couples to the carrier (no spawn, no provider,
//    no opencode env, no retry codes).
test("ADR-0011: dispatch.ts carries no provider or spawn references", () => {
  const src = read("lib/engine/dispatch.ts");
  assert.ok(!src.includes("providers/"), "dispatch must not import providers");
  assert.ok(!src.includes("../spawn"), "dispatch must not import spawn.ts");
  assert.ok(!src.includes("idleTimeoutMs"), "RunAgentInput must not carry idleTimeoutMs");
  assert.ok(!src.includes("retryDelayMs"), "RunAgentInput must not carry retryDelayMs");
  assert.ok(!src.includes("argsOverride"), "RunAgentInput must not carry argsOverride");
  assert.ok(!src.includes("OPENCODE_"), "dispatch must not reference OPENCODE_*");
  assert.ok(
    !src.includes('"TIMEOUT"'),
    "DispatchErrorCode must not include TIMEOUT (spawn-era)",
  );
  assert.ok(
    src.includes("no LangGraph subgraph carrier registered"),
    "unknown roles must hit the typed refusal",
  );
});

// 6. The verbs retired the --idle-timeout flag (fed the dead carrier).
test("ADR-0011: dispatch/intake verbs no longer parse --idle-timeout", () => {
  const dispatch = read("lib/engine/verbs/dispatch.ts");
  const intake = read("lib/engine/verbs/intake.ts");
  assert.ok(!dispatch.includes("idle-timeout"));
  assert.ok(!dispatch.includes("INVALID_IDLE_TIMEOUT"));
  assert.ok(!intake.includes("idle-timeout"));
  assert.ok(!intake.includes("INVALID_IDLE_TIMEOUT"));
});

// 7. The role vocabulary re-homed into the langgraph layer survived.
test("ADR-0011: the workflow Role vocabulary lives in langgraph/roles.ts", () => {
  const roles = read("lib/engine/langgraph/roles.ts");
  for (const role of WORKFLOW_ROLES) {
    assert.ok(roles.includes(`"${role}"`), `roles.ts must list '${role}'`);
  }
  const dispatchVerb = read("lib/engine/verbs/dispatch.ts");
  assert.ok(
    dispatchVerb.includes('from "../langgraph/roles.ts"'),
    "the dispatch verb must import Role from langgraph/roles.ts",
  );
});

// 8. package.json carries no opencode provider config.
test("ADR-0011: package.json has no dsf.opencodeBin config", () => {
  const pkg = JSON.parse(read("package.json")) as {
    dsf?: Record<string, unknown>;
  };
  assert.ok(!pkg.dsf?.opencodeBin, "dsf.opencodeBin must not exist");
});

// 9. US2 boundary: only lib/engine/langgraph/ may import the Vercel AI SDK
//    or LangGraph. One documented exception — the tool surface's `tool()`
//    wrapper (lib/engine/seams/tools.ts) adapts the framework-free catalog
//    into the SDK objects the subgraphs' ToolLoopAgent consumes. The dispatch
//    primitive and the replay seam reference the model slot through the ai
//    layer instead (`ReturnType<typeof getModel>`), never a package import.
test("ADR-0011/US2: engine outside langgraph/ carries no Vercel AI SDK or LangGraph imports", () => {
  const banned = ['from "ai"', 'from "@ai-sdk', 'from "@langchain'];
  const offenders: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (rel === join("lib", "engine", "langgraph")) continue;
        walk(rel);
        continue;
      }
      if (!entry.name.endsWith(".ts")) continue;
      // The documented exception: the tool surface's SDK `tool()` wrapper.
      if (rel === join("lib", "engine", "seams", "tools.ts")) continue;
      const src = readFileSync(join(ROOT, rel), "utf8");
      for (const needle of banned) {
        if (src.includes(needle)) offenders.push(`${rel}: ${needle}`);
      }
    }
  };
  walk(join("lib", "engine"));
  assert.deepEqual(offenders, []);

  // Named pins for the two model-slot consumers (clearer failure messages
  // than the directory walk alone).
  const dispatch = read("lib/engine/dispatch.ts");
  assert.ok(
    !dispatch.includes('from "ai"'),
    "dispatch must reference the model slot via the ai layer, not import \"ai\"",
  );
  const replay = read("lib/engine/replay-cassette.ts");
  assert.ok(
    !replay.includes('from "ai"') && !replay.includes('from "@ai-sdk'),
    "replay-cassette must reference the model slot via the ai layer",
  );
  assert.ok(
    dispatch.includes("ReturnType<typeof getModel>"),
    "the engine-local model-slot type must be derived from the ai layer's getModel",
  );
});