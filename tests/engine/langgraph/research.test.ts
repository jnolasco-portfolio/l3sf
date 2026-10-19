// Research subgraph tests (ADR-0017). Direct subgraph invocation with a stub
// model validates the tool-loop → state wiring; a complete artifact is
// emitted to state.research_artifact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildResearchSubgraph } from "../../../lib/engine/langgraph/subgraphs/research.ts";
import { DispatchError } from "../../../lib/engine/dispatch-error.ts";
import { ResearchArtifactSchema } from "../../../skills/dsf-research/schemas.ts";
import type { ResearchSubgraphState } from "../../../lib/engine/langgraph/subgraphs/research.ts";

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