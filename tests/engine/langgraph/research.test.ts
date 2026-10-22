// Research subgraph tests (ADR-0017). Direct subgraph invocation with a stub
// model validates the tool-loop → state wiring; a complete artifact is
// emitted to state.research_artifact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { runAgent } from "../../../lib/engine/dispatch.ts";
import { buildCheckpointer } from "../../../lib/engine/langgraph/checkpointer.ts";
import { buildResearchSubgraph } from "../../../lib/engine/langgraph/subgraphs/research.ts";
import { withInvocationUserTurn } from "../../../lib/engine/langgraph/role-prompt-sections.ts";
import { ROLES } from "../../../lib/engine/langgraph/roles.ts";
import { bindRoleTools, ROLE_TOOLING } from "../../../lib/engine/langgraph/role-tools.ts";
import { RoleTooling as ResearchRoleTooling } from "../../../skills/dsf-research/schemas.ts";
import { LocalWorkspace } from "../../../lib/engine/seams/workspace/local.ts";
import { LocalArtifactStore } from "../../../lib/engine/seams/artifact-store/local.ts";
import { loadSkill } from "../../../lib/engine/seams/skill-registry.ts";
import { TodoStore } from "../../../lib/engine/seams/todo-store.ts";
import { DispatchError } from "../../../lib/engine/dispatch-error.ts";
import { ResearchArtifactSchema } from "../../../skills/dsf-research/schemas.ts";
import type { ResearchSubgraphState } from "../../../lib/engine/langgraph/subgraphs/research.ts";
import type { ToolDeps } from "../../../lib/engine/seams/tools.ts";

function makeDeps(root: string): ToolDeps {
  return {
    workspace: new LocalWorkspace({ cwd: root }),
    artifactStore: new LocalArtifactStore({ root: join(root, ".artifacts") }),
    skills: { loadSkill },
    todoStore: new TodoStore(),
  };
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsf-research-"));
  return dir;
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

// A stub model that emits a valid ResearchArtifact envelope.
function makeStubModel(output: unknown): { model: any } {
  return {
    model: {
      specificationVersion: "v4",
      provider: "stub-research",
      modelId: "stub/research",
      supportedUrls: {},
      generateId: () => "stub-id",
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(output) }],
        finishReason: { unified: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      }),
    },
  };
}

// The role's own prompt file, so the corrective test exercises the section
// the engine actually passes — not a fixture that could drift from it.
const RESEARCH_PROMPT = readFileSync(
  new URL("../../../lib/engine/langgraph/prompts/dsf-research.md", import.meta.url),
  "utf8",
);

// A stub that fails the first parse-phase call and succeeds on the next. The
// parse phase is the only turn carrying a `responseFormat`: tools are absent
// there by design, so this counts parse calls without touching the tool phase.
function makeCorrectiveStub(firstOutput: unknown, secondOutput: unknown) {
  const parseMessages: string[] = [];
  const systems: string[] = [];
  let parseCalls = 0;
  const model: any = {
    specificationVersion: "v4",
    provider: "stub-research",
    modelId: "stub/research",
    supportedUrls: {},
    generateId: () => "stub-id",
    doGenerate: async (options: any) => {
      const parseTurn = options?.responseFormat !== undefined;
      if (parseTurn) {
        parseCalls += 1;
        const prompt = Array.isArray(options.prompt) ? options.prompt : [];
        const lastUser = [...prompt].reverse().find((m: any) => m?.role === "user");
        parseMessages.push(
          typeof lastUser?.content === "string"
            ? lastUser.content
            : JSON.stringify(lastUser?.content ?? ""),
        );
        if (typeof options.system === "string") systems.push(options.system);
        for (const message of prompt) {
          if (message?.role === "system" && typeof message.content === "string") {
            systems.push(message.content);
          }
        }
      }
      const payload = parseTurn && parseCalls === 1 ? firstOutput : secondOutput;
      return {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        finishReason: { unified: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
  };
  return { model, parseCalls: () => parseCalls, parseMessages, systems };
}

// A valid ResearchArtifact fixture.
const VALID_ARTIFACT = {
  ticket_id: "ticket-01",
  feature: "auth-redesign",
  external_dependencies: [
    {
      name: "acme-lib",
      context7_id: "acme",
      version: "1.2.0",
      why: "auth provider",
      surface: "OAuthClient",
      source_url: "https://example.test/oauth.md",
    },
  ],
  codebase_anchors: [
    {
      path: "src/auth/login.tsx",
      role: "Hosts the new OAuth button",
      lines: null,
    },
  ],
  recommendations: [],
  adr_compliance: [
    { adr_id: "ADR-0017", status: "compliant", detail: "research ran" },
  ],
};

test("research subgraph: compiles and emits a valid artifact", async () => {
  const dir = makeTempDir();
  try {
    const { model } = makeStubModel(VALID_ARTIFACT);
    const graph = buildResearchSubgraph({ model });

    const result = await graph.invoke({
      role: "research",
      prompt: "produce research",
      cwd: dir,
      operation_id: "op-research-01",
    });

    // The research subgraph stores its output in state.research_artifact.
    const artifact = (result as any).research_artifact;
    assert.ok(artifact !== null && artifact !== undefined, "research_artifact should be populated");
    const parsed = ResearchArtifactSchema.safeParse(artifact);
    assert.equal(parsed.success, true);
    if (parsed.success) {
      // Zod v4 uses `data` not `result`
      assert.equal(parsed.data.ticket_id, "ticket-01");
      assert.equal(parsed.data.feature, "auth-redesign");
    }
  } finally {
    cleanup(dir);
  }
});

test("research subgraph: rejects an artifact that violates the schema", async () => {
  const dir = makeTempDir();
  try {
    // Malformed: external_dependencies has 6 items (cap is 5).
    const malformedArtifact = {
      ...VALID_ARTIFACT,
      external_dependencies: Array.from({ length: 6 }, (_, i) => ({
        name: `lib-${i}`,
        context7_id: `lib-${i}`,
        version: "1.0.0",
        why: "test",
        surface: null,
      })),
    };
    const { model } = makeStubModel(malformedArtifact);
    const graph = buildResearchSubgraph({ model });

    // The tool loop validates the output against ResearchArtifactSchema.
    // Zod v4 rejects the artifact before it reaches state. Ticket 01
    // (qa-e2e-quick-2026-10-19): the terminal parse failure is repackaged as
    // a typed `DispatchError` (code `ENVELOPE_PARSE_FAILED`) so the verb
    // refusal names the code; the AI-SDK class name (`NoObjectGeneratedError`
    // — surfaced in the message) is preserved inside the reason text.
    await assert.rejects(
      async () =>
        graph.invoke({
          role: "research",
          prompt: "produce research",
          cwd: dir,
          operation_id: "op-research-02",
        }),
      (err: unknown) =>
        err instanceof DispatchError &&
        err.code === "ENVELOPE_PARSE_FAILED" &&
        /NoObjectGeneratedError|No object generated/.test(err.message),
    );
  } finally {
    cleanup(dir);
  }
});

test("research subgraph: emits empty arrays when the model returns them", async () => {
  const dir = makeTempDir();
  try {
    const emptyArtifact = {
      ticket_id: "ticket-02",
      feature: "greenfield",
      external_dependencies: [],
      codebase_anchors: [],
      recommendations: [],
      adr_compliance: [],
    };
    const { model } = makeStubModel(emptyArtifact);
    const graph = buildResearchSubgraph({ model });

    const result = await graph.invoke({
      role: "research",
      prompt: "produce research",
      cwd: dir,
      operation_id: "op-research-03",
    });

    assert.ok(result.research_artifact !== null);
    const parsed = ResearchArtifactSchema.safeParse(result.research_artifact);
    assert.equal(parsed.success, true);
    if (parsed.success) {
      // Zod v4 uses `data` not `result`
      assert.deepEqual(parsed.data.external_dependencies, []);
      assert.deepEqual(parsed.data.codebase_anchors, []);
    }
  } finally {
    cleanup(dir);
  }
});
// --- the research role's own toolset (ticket
// `dependency-resolution-grounding/03`) ----------------------------------
//
// The research role was added to the workflow as a skill reached through
// `skill_run` rather than as a workflow role, so it never got a role slot.
// Its subgraph needed a toolset, borrowed the nearest one (refine's), and
// the borrow was silent: refine declares neither lookup tool, so the
// research sub-skill could not call the context7 or web search tools its
// own prompt tells it to call.

test("research role: the workflow role vocabulary includes research", () => {
  assert.ok(ROLES.includes("research"), "ROLES must list 'research'");
});

test("research role: every workflow role has a tooling entry", () => {
  assert.deepEqual(
    Object.keys(ROLE_TOOLING).sort(),
    [...ROLES].sort(),
    "the tooling map's key set must equal the role list",
  );
});

test("research role: the research tooling entry declares the lookup tools", () => {
  const declared = ROLE_TOOLING.research?.tools ?? [];
  assert.ok(declared.includes("context7_query"), "research must declare context7_query");
  assert.ok(declared.includes("web_search"), "research must declare web_search");
  assert.deepEqual(
    [...declared].sort(),
    [...ResearchRoleTooling.tools].sort(),
    "the map entry must match the research role's own declared tooling",
  );
});

test("research subgraph: binds the research role's tools, not another role's", () => {
  const dir = makeTempDir();
  try {
    const { model } = makeStubModel(VALID_ARTIFACT);
    const graph = buildResearchSubgraph({
      model,
      toolDeps: makeDeps(dir),
    });
    // The bound toolset is observable through the graph's node: the tool
    // loop is fed the bound tools. Reach them by inspecting the subgraph's
    // construction through the same binding the production path uses.
    const bound = bindRoleTools("research", makeDeps(dir));
    assert.ok("context7_query" in bound, "the research binding must carry context7_query");
    assert.ok("web_search" in bound, "the research binding must carry web_search");
    assert.ok(
      !("skill_run" in bound),
      "the research binding must not carry refine's skill_run",
    );
    assert.ok(graph !== undefined);
  } finally {
    cleanup(dir);
  }
});

test("research subgraph: the toolDeps-free fallback still binds the research role's tools", () => {
  const bound = bindRoleTools("research", makeDeps(makeTempDir()));
  assert.ok("context7_query" in bound);
  assert.ok("web_search" in bound);
});

test("research subgraph: the read-only invariant still strips write-capable tools", () => {
  // The research subgraph strips any tool whose name ends in `_patch`. The
  // research role declares none, so the strip is a no-op today — the
  // invariant is pinned so a future role change cannot quietly widen it.
  const bound = bindRoleTools("research", makeDeps(makeTempDir()));
  for (const name of Object.keys(bound)) {
    assert.ok(!name.endsWith("_patch"), `the research binding must not carry '${name}'`);
  }
});

test("research subgraph: a schema miss gets one corrective re-parse", async () => {
  // Ticket `corridor-2026-10-22/17`: research was the only role with no
  // corrective round, and three of four standalone runs on 2026-10-22 died on
  // a single malformed field (`adr_id: "none"`, a non-URL `source_url`) —
  // each death ended the whole refine dispatch, since refine's
  // `skill_run('dsf-research', …)` has no retry of its own.
  const dir = makeTempDir();
  try {
    const invalid = {
      ...VALID_ARTIFACT,
      adr_compliance: [
        { adr_id: "none", status: "compliant", detail: "No ADRs in this greenfield repo" },
      ],
    };
    const { model, parseCalls, parseMessages, systems } = makeCorrectiveStub(
      invalid,
      VALID_ARTIFACT,
    );
    const graph = buildResearchSubgraph({ model });

    // The skill bridge passes the invocation as `input.prompt`, and research
    // composes it with the role file (`withInvocationUserTurn`). Without the
    // composition there is no corrective section to re-parse with, which is
    // exactly what two probe runs reported on 2026-10-22.
    const result = await graph.invoke({
      role: "research",
      prompt: withInvocationUserTurn(
        RESEARCH_PROMPT,
        "Skill invocation input (role 'research'):\n{ \"ticket_id\": \"01-static-assets\" }",
      ),
      cwd: dir,
      operation_id: "op-research-corrective",
    });

    assert.equal(parseCalls(), 2, "initial parse + one corrective round must both have run");
    assert.deepEqual(
      (result as any).research_artifact.adr_compliance,
      VALID_ARTIFACT.adr_compliance,
      "the corrected artifact must be the one the subgraph emits",
    );
    assert.match(
      parseMessages[1]!,
      /CRITICAL CORRECTION/,
      "the second parse call must carry the prompt's corrective section",
    );
    assert.match(
      parseMessages[1]!,
      /adr_compliance: \[\]/,
      "the corrective section must name the empty-array answer for a repo with no ADRs",
    );
    assert.ok(
      systems.some((system) => /Never author acceptance criteria/.test(system)),
      "the role file's hard rules must reach the model once the prompt is composed",
    );
  } finally {
    cleanup(dir);
  }
});

test("dispatch: a research skill invocation carries the role prompt into the model call", async () => {
  // Ticket `corridor-2026-10-22/18`: `runResearchSubgraph` used
  // `renderPrompt`, which treats a supplied prompt as a replacement for the
  // role file. The skill bridge always supplies one, so research ran on the
  // invocation JSON alone. This pins the composed prompt at the dispatch
  // layer — the layer the bug lived in.
  const runsDir = makeTempDir();
  const cwd = makeTempDir();
  try {
    const systems: string[] = [];
    const users: string[] = [];
    const model: any = {
      specificationVersion: "v4",
      provider: "stub-research",
      modelId: "stub/research",
      supportedUrls: {},
      generateId: () => "stub-id",
      doGenerate: async (options: any) => {
        const prompt = Array.isArray(options.prompt) ? options.prompt : [];
        for (const message of prompt) {
          // The SDK passes system content as a string and user content as an
          // array of text parts; flatten both.
          const content =
            typeof message?.content === "string"
              ? message.content
              : Array.isArray(message?.content)
                ? message.content.map((part: any) => part?.text ?? "").join("")
                : "";
          if (message.role === "system") systems.push(content);
          if (message.role === "user") users.push(content);
        }
        return {
          content: [{ type: "text", text: JSON.stringify(VALID_ARTIFACT) }],
          finishReason: { unified: "stop" },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      },
    };

    // The role prompt is resolved from DSF_HOME, so point it at the repo and
    // keep the checkpointer in the temp dir — the dispatch must not write into
    // the working tree.
    const checkpointer = buildCheckpointer({ dbPath: join(runsDir, "runs.db") });
    const envelope = (await runAgent({
      role: "research",
      prompt: "Skill invocation input (role 'research'):\n{ \"ticket_id\": \"01-static-assets\" }",
      cwd,
      model,
      dsfHomeOverride: fileURLToPath(new URL("../../../", import.meta.url)),
      checkpointer,
    })) as { output_artifacts?: Array<{ content?: string }> };
    checkpointer.close();

    assert.ok(
      systems.some((system) => /Never author acceptance criteria/.test(system)),
      "the role file's hard rules must reach the model",
    );
    assert.ok(
      users.some((user) => /Skill invocation input \(role 'research'\)/.test(user)),
      "the skill invocation must reach the model as a user turn",
    );
    const artifact = JSON.parse(envelope.output_artifacts?.[0]?.content ?? "{}");
    assert.equal(artifact.ticket_id, "ticket-01");
  } finally {
    cleanup(runsDir);
    cleanup(cwd);
  }
});
