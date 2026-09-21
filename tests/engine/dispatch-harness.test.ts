// T06/T07 dispatch primitive tests. The dispatch primitive:
//   - Appends `--auto` to every spawn argv.
//   - Sets `OPENCODE_CONFIG_DIR=<DSF_HOME>/.opencode` on the spawn env.
//   - Sets `OPENCODE_PERMISSION` (inline JSON) flipping `external_directory`
//     and `doom_loop` to `allow`.
//   - Sets `OPENCODE_CONFIG_CONTENT` (inline JSON) carrying the dispatched
//     role's permission block.
//   - Resolves `DSF_HOME` from `bin/dsf.ts`'s `import.meta.url`, cached for
//     the lifetime of the process.
// All four invariants are stable: a regression in any of them is a design
// lock-in failure (E1 / E2 / E3 / ticket 06).

import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

import { DispatchError, runAgent } from "../../lib/engine/dispatch.ts";
import {
  buildHarnessSpawnEnv,
  HARNESS_OPENCODE_PERMISSION,
} from "../../lib/engine/harness-permissions.ts";
import { evaluateWritePath } from "../../lib/engine/harness-gate.ts";
import {
  resolveDsfHome,
  _resetDsfHomeCacheForTests,
} from "../../lib/engine/dsf-home.ts";
import type {
  ProviderDispatch,
  SpawnResultLike,
} from "../../lib/engine/dispatch.ts";
import type { SpawnOptions } from "../../lib/engine/spawn.ts";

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
  },
});

const FIXTURE_DSF_HOME = fileURLToPath(new URL("../..", import.meta.url));

function makeStubProvider(overrides: Partial<ProviderDispatch> = {}): ProviderDispatch {
  return {
    name: "stub",
    spawn: () => ({ command: "/bin/true", args: [] }),
    ...overrides,
  };
}

function makeFakeSpawner(
  result: Partial<SpawnResultLike>,
): (options: SpawnOptions) => Promise<SpawnResultLike> {
  return async () => ({
    stdout: "",
    stderr: "",
    exitCode: 0,
    durationMs: 0,
    killedByTimeout: false,
    ...result,
  });
}

test("dispatch primitive: appends --auto to the spawn argv", async () => {
  // The dispatch primitive must append `--auto` to every spawn argv. The
  // harness's per-role permission block (in OPENCODE_CONFIG_CONTENT) is the
  // only allow source under --auto; --auto's "auto-approve everything not
  // explicitly denied" model needs the granular block to be safe.
  let capturedArgs: readonly string[] | undefined;
  const provider = makeStubProvider({
    spawn: () => ({ command: "/bin/true", args: ["run", "--agent", "dsf-triage", "--prompt", "x"] }),
  });
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedArgs = opts.args;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "triage",
    prompt: "# ROLE",
    provider,
    dsfHomeOverride: FIXTURE_DSF_HOME,
    spawner,
  });
  assert.ok(capturedArgs !== undefined);
  assert.ok(
    capturedArgs!.includes("--auto"),
    `--auto not in argv: ${JSON.stringify(capturedArgs)}`,
  );
  // --auto is appended at the tail so the role-prompt lookup + argv shape
  // match the opencode CLI; a regression that injects --auto mid-argv would
  // change the parsed flag set on opencode's side.
  assert.equal(capturedArgs![capturedArgs!.length - 1], "--auto");
});

test("dispatch primitive: --auto is not double-injected when the provider already supplies it", async () => {
  // A future provider may ship its own --auto (or an equivalent). The
  // dispatch primitive must not double-inject the flag. A regression here
  // trips opencode's "unknown flag" parser.
  let capturedArgs: readonly string[] | undefined;
  const provider = makeStubProvider({
    spawn: () => ({ command: "/bin/true", args: ["run", "--agent", "dsf-triage", "--auto"] }),
  });
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedArgs = opts.args;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "triage",
    prompt: "# ROLE",
    provider,
    dsfHomeOverride: FIXTURE_DSF_HOME,
    spawner,
  });
  const autoCount = (capturedArgs ?? []).filter((a) => a === "--auto").length;
  assert.equal(autoCount, 1, `--auto injected ${autoCount} times`);
});

test("dispatch primitive: spawn env sets OPENCODE_CONFIG_DIR to <DSF_HOME>/.opencode", async () => {
  // E1 acceptance: OPENCODE_CONFIG_DIR is the only path the opencode worker
  // reads its agents/skills from. The dispatch primitive must set it on
  // every spawn, pointing at the resolved DSF_HOME's `.opencode` folder.
  let capturedEnv: Readonly<Record<string, string>> | undefined;
  const provider = makeStubProvider({
    spawn: () => ({ command: "/bin/true", args: ["run"] }),
  });
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedEnv = opts.env;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "triage",
    prompt: "# ROLE",
    provider,
    spawner,
    dsfHomeOverride: FIXTURE_DSF_HOME,
  });
  assert.ok(capturedEnv !== undefined);
  const expectedConfigDir = resolvePath(FIXTURE_DSF_HOME, ".opencode");
  // The fixture may have a trailing slash from URL resolution; the dispatch
  // primitive's resolvePath normalizes either way. We compare against the
  // resolved (post-realpath) path so the contract is stable across
  // file-URL vs. path-string inputs.
  const resolvedFixture = resolvePath(FIXTURE_DSF_HOME);
  const expected = resolvePath(resolvedFixture, ".opencode");
  assert.equal(capturedEnv!["OPENCODE_CONFIG_DIR"], expected);
});

test("dispatch primitive: spawn env sets OPENCODE_PERMISSION (inline JSON) flipping external_directory + doom_loop to allow", async () => {
  // The harness's OPENCODE_PERMISSION inline override unblocks common
  // Sub-agent friction that would otherwise stall --auto: external_directory
  // (worker reading a file outside cwd) and doom_loop (worker retrying after
  // a transient failure) both flip from `ask` to `allow`. The dispatch
  // primitive serializes the override as inline JSON so opencode consumes it
  // without filesystem lookups.
  let capturedEnv: Readonly<Record<string, string>> | undefined;
  const provider = makeStubProvider();
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedEnv = opts.env;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "triage",
    prompt: "# ROLE",
    provider,
    spawner,
    dsfHomeOverride: FIXTURE_DSF_HOME,
  });
  assert.ok(capturedEnv !== undefined);
  const permissionRaw = capturedEnv!["OPENCODE_PERMISSION"];
  assert.ok(typeof permissionRaw === "string");
  const parsed = JSON.parse(permissionRaw!);
  assert.deepEqual(parsed, HARNESS_OPENCODE_PERMISSION);
  assert.equal(parsed["external_directory"], "allow");
  assert.equal(parsed["doom_loop"], "allow");
});

test("dispatch primitive: spawn env sets OPENCODE_CONFIG_CONTENT carrying the harness visibility surface + gate plugin", async () => {
  // E2 acceptance: OPENCODE_CONFIG_CONTENT is the harness's contract and wins
  // over any planted project-side `.opencode/agents/dsf-*.md` file. The
  // surface is *flat* per-tool visibility (ticket 18): opencode v1.18.31 hides
  // a tool when its permission object carries `"*": "deny"`, so the engine
  // ships tool-visible permissions and defers per-command policy to the gate
  // plugin. The test pins the JSON shape + plugin pointer.
  let capturedEnv: Readonly<Record<string, string>> | undefined;
  const provider = makeStubProvider();
  const spawner = async (opts: SpawnOptions): Promise<SpawnResultLike> => {
    capturedEnv = opts.env;
    return makeFakeSpawner({
      stdout: `<agent_result>${TRIAGE_ENVELOPE_JSON}</agent_result>`,
    })({ command: "", args: [] });
  };
  await runAgent({
    role: "implement",
    prompt: "# ROLE",
    provider,
    spawner,
    dsfHomeOverride: FIXTURE_DSF_HOME,
  });
  assert.ok(capturedEnv !== undefined);
  const configContent = capturedEnv!["OPENCODE_CONFIG_CONTENT"];
  assert.ok(typeof configContent === "string");
  const parsed = JSON.parse(configContent!);
  // Implement gets the full surface visible; the gate plugin owns the
  // per-command allow-list.
  assert.equal(parsed["permission"]["edit"], "allow");
  assert.equal(parsed["permission"]["write"], "allow");
  assert.equal(parsed["permission"]["bash"], "allow");
  assert.equal(parsed["permission"]["task"], "deny");
  assert.deepEqual(parsed["permission"]["websearch"], "deny");
  assert.deepEqual(parsed["permission"]["webfetch"], "deny");
  assert.deepEqual(
    parsed["plugin"],
    [`file://${resolvePath(FIXTURE_DSF_HOME, ".opencode", "plugins", "dsf-gate.ts")}`],
  );
  assert.equal(capturedEnv!["DSF_ROLE"], "implement");
});

test("dispatch primitive: existing DispatchError codes are unchanged (SPAWN_FAILED, TIMEOUT, ENVELOPE_*)", async () => {
  // The dispatch primitive's existing refusal surface must be unchanged by
  // the --auto + env-var additions. A regression that drops a code or
  // rewrites a shape breaks every verb handler that reads `err.code`. We
  // force a SPAWN_FAILED by providing a stub provider that throws; the
  // resulting DispatchError must carry the existing shape.
  const provider = makeStubProvider({
    spawn: () => {
      throw new Error("spawn failed for test");
    },
  });
  await assert.rejects(
    runAgent({
      role: "triage",
      prompt: "# ROLE",
      provider,
      dsfHomeOverride: FIXTURE_DSF_HOME,
      spawner: makeFakeSpawner({}),
    }),
    (err: unknown) => {
      assert.ok(err instanceof DispatchError);
      assert.equal((err as DispatchError).code, "SPAWN_FAILED");
      assert.match((err as DispatchError).message, /spawn failed for test/);
      return true;
    },
  );
});

test("dispatch primitive: per-spawn audit log line shows the four flag/env values", () => {
  // buildHarnessSpawnEnv is the helper the dispatch primitive uses to
  // construct the harness env. The per-spawn audit log line is the same
  // record (logged verbatim); this test pins the keys and shapes so a
  // regression in the helper surface is caught.
  const env = buildHarnessSpawnEnv({
    dsfHome: FIXTURE_DSF_HOME,
    role: "implement",
  });
  assert.equal(env["OPENCODE_CONFIG_DIR"], resolvePath(FIXTURE_DSF_HOME, ".opencode"));
  assert.equal(typeof env["OPENCODE_PERMISSION"], "string");
  assert.equal(typeof env["OPENCODE_CONFIG_CONTENT"], "string");
  assert.equal(env["DSF_ROLE"], "implement");
  // All four env keys must be present on every spawn — the harness's
  // contract requires OPENCODE_CONFIG_CONTENT (visibility surface + gate
  // plugin), OPENCODE_PERMISSION (external_directory/doom_loop),
  // OPENCODE_CONFIG_DIR, and DSF_ROLE (gate role) to pin the per-role
  // surface even when the target repo carries a planted project-side
  // `.opencode/agents/dsf-*.md`.
  assert.equal(
    Object.keys(env).sort().join(","),
    ["DSF_ROLE", "OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION"]
      .sort()
      .join(","),
  );
});

test("DSF_HOME: resolveDsfHome computes once at startup from bin/dsf.ts's import.meta.url", () => {
  // The engine resolves DSF_HOME from the path to `bin/dsf.ts` via
  // `import.meta.url`. The first call computes the resolution and caches it;
  // subsequent calls return the cached record.
  _resetDsfHomeCacheForTests();
  const first = resolveDsfHome();
  const second = resolveDsfHome();
  assert.equal(first.resolved, second.resolved);
  assert.equal(first.raw, second.raw);
});

test("DSF_HOME: realpathSync resolves symlinked DSF_HOME to the canonical install (E3)", () => {
  // The symlink hygiene probe (E3) verified the resolution logic in
  // isolation. This test pins the dispatch primitive's contract: the engine
  // resolves DSF_HOME from import.meta.url and realpathSyncs it, so any
  // caller's symlinked install resolves to the canonical install.
  _resetDsfHomeCacheForTests();
  const resolved = resolveDsfHome();
  // The resolved path is the canonical install — the engine's source repo.
  assert.ok(resolved.resolved.endsWith("/dark-factory"));
});

test("DSF_HOME: a per-call override bypasses the cache (test seam)", () => {
  // Tests inject a fixed DSF_HOME so the harness env is deterministic. The
  // override bypasses the cache without mutating it; production callers
  // never pass an override.
  _resetDsfHomeCacheForTests();
  const cached = resolveDsfHome();
  const overridden = resolveDsfHome(FIXTURE_DSF_HOME);
  assert.equal(overridden.raw, FIXTURE_DSF_HOME);
  // Cache is intact after the override call.
  assert.equal(resolveDsfHome().resolved, cached.resolved);
});

test("refine role: write surface is visible and gated to spec.md", () => {
  // The Refine agent must be able to write .scratch/<feature>/spec.md. The
  // harness ships write as `allow` (visible) so opencode does not hide the
  // tool; the gate plugin enforces the `.scratch/*/spec.md` allow-list. A
  // regression that flips write to `deny` would hide the tool and stall every
  // Phase D dispatch at the refine step.
  const env = buildHarnessSpawnEnv({ dsfHome: FIXTURE_DSF_HOME, role: "refine" });
  const block = JSON.parse(env["OPENCODE_CONFIG_CONTENT"]!);
  assert.equal(block.permission.write, "allow");
  assert.equal(block.permission.bash, "deny");
  assert.equal(block.permission.edit, "deny");
  assert.equal(env["DSF_ROLE"], "refine");
  // The gate resolves the actual per-path policy for refine.
  assert.equal(evaluateWritePath("refine", ".scratch/todo-app/spec.md").ok, true);
  assert.equal(evaluateWritePath("refine", "src/index.ts").ok, false);
  // Read-only roles must stay read-only (no tool surface, gate denies).
  const triageEnv = buildHarnessSpawnEnv({ dsfHome: FIXTURE_DSF_HOME, role: "triage" });
  const triageBlock = JSON.parse(triageEnv["OPENCODE_CONFIG_CONTENT"]!);
  assert.equal(triageBlock.permission.write, "deny");
  assert.equal(triageBlock.permission.edit, "deny");
  assert.equal(triageBlock.permission.bash, "deny");
  assert.equal(evaluateWritePath("triage", ".scratch/todo-app/spec.md").ok, false);
});
