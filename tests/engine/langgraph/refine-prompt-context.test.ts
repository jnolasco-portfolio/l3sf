// Verification that the deduped phase-1 user prompt still drives the refine
// subgraph end-to-end, and that the 18-element spec template survives in the
// always-loaded `system` slot (writing-for-agents, poc-dedup-refine-prompt).
//
// The existing refine subgraph tests pass a hand-crafted `REFINE_PROMPT` that
// has no `## Phase-1 user prompt` heading, so `parseRolePromptSections` returns
// `user: undefined` and the real prompt file is never exercised. This suite
// feeds the actual `lib/engine/langgraph/prompts/dsf-refine.md` through the
// parser and the subgraph, and pins the invariant the dedup must preserve:
//
//   Every one of the 18 element names must remain in the model's context.
//
// After the dedup the phase-1 `user` slot no longer spells the list out (it is
// pure re-statement of the Procedure); the list now lives only in the always-
// loaded `system` slot under "The 18-element spec template". Both slots are
// sent to the model, so nothing leaves context — the test proves the move and
// that the subgraph still runs on the real prompt.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tool, type ToolSet } from "ai";

import { buildRefineSubgraph } from "../../../lib/engine/langgraph/subgraphs/refine.ts";
import { RefineAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { SPEC_ELEMENTS, SPEC_SECTION_HEADINGS } from "../../../lib/refine-analysis.ts";
import { parseRefineSpec, specMetadataMatches } from "../../../lib/refine-spec.ts";
import { parseRolePromptSections } from "../../../lib/engine/langgraph/role-prompt-sections.ts";
import { z } from "../../../lib/zod.ts";

const PROJECT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PROMPT_PATH = join(
  PROJECT_ROOT,
  "lib",
  "engine",
  "langgraph",
  "prompts",
  "dsf-refine.md",
);

// Valid refine envelope fixture. Elements must be SPEC_ELEMENTS members.
const VALID_REFINE_ENVELOPE = {
  operation_id: "op-002",
  ticket_id: ".scratch/pocdedup/issues/01-poc.md",
  agent: "dsf-refine",
  status: "succeeded",
  proposed_state: "spec-awaiting-human",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to refine",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-15T12:00:00Z",
  kind: "refine",
  refine_analysis: {
    spec_path: ".scratch/pocdedup/spec.md",
    spec_version: "2.0.0",
    acceptance_criteria_version: "2.1.0",
    elements: [...SPEC_ELEMENTS],
  },
};

// The spec the sub-agent is expected to write: one `## ` section per element.
function makeSpecBody(): string {
  const sections = SPEC_ELEMENTS.map((element) => {
    const heading = SPEC_SECTION_HEADINGS[element];
    return `## ${heading}\n\nWritten for ${heading}.\n`;
  });
  return [
    "---",
    'spec_version: "2.0.0"',
    'acceptance_criteria_version: "2.1.0"',
    "---",
    "",
    "# Pocdedup Feature",
    "",
    "The narrative a human reads before approving the spec.",
    "",
    ...sections,
  ].join("\n");
}

// Stub model that writes the spec via apply_patch, then returns the envelope.
// The tool loop calls the model once per phase: the tool phase writes the spec
// (tool-call), the parse phase returns the typed envelope (text).
function makeSpecWritingModel(opts: {
  specPath: string;
  specContent: string;
  envelope: unknown;
}): { model: any } {
  const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  let count = 0;
  return {
    model: {
      specificationVersion: "v4",
      provider: "stub-spec-writer",
      modelId: "stub/spec-writer",
      supportedUrls: {},
      generateId: () => "stub-id",
      async doGenerate() {
        count += 1;
        if (count === 1) {
          // The spec is an add-file patch: every line carries a `+` marker.
          const patch = opts.specContent.split("\n").map((line) => `+${line}`).join("\n");
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "call-1",
                toolName: "apply_patch",
                // The provider contract takes the arguments as a JSON string.
                input: JSON.stringify({ path: opts.specPath, patch }),
              },
            ],
            finishReason: { unified: "tool-calls" },
            usage,
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: JSON.stringify(opts.envelope) }],
          finishReason: { unified: "stop" },
          usage,
          warnings: [],
        };
      },
      async doStream() {
        const stream = new ReadableStream<{
          type: string;
          id?: string;
          delta?: string;
          finishReason?: { unified: "stop" };
          usage?: { inputTokens: { total: number }; outputTokens: { total: number } };
        }>({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t1" });
            controller.enqueue({ type: "text-delta", id: "t1", delta: JSON.stringify(opts.envelope) });
            controller.enqueue({ type: "text-end", id: "t1" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop" }, usage });
            controller.close();
          },
        });
        return {
          stream,
          response: { id: "stub-response", timestamp: new Date(), modelId: "stub/spec-writer" },
        };
      },
    } as unknown as any,
  };
}

function specWritingTools(cwd: string): ToolSet {
  return {
    apply_patch: tool({
      description: "Apply an exact-match patch (add/edit/delete hunks) to one file.",
      inputSchema: z.object({ path: z.string().min(1), patch: z.string().min(1) }),
      execute: async ({ path, patch }: { path: string; patch: string }) => {
        const abs = join(cwd, path);
        mkdirSync(dirname(abs), { recursive: true });
        const content = patch
          .split("\n")
          .map((line) => (line.startsWith("+") ? line.slice(1) : line))
          .join("\n");
        writeFileSync(abs, content, "utf8");
        return { ok: true };
      },
    }),
  };
}

// The real prompt file, with a dispatch context line appended so the subgraph
// resolves a feature slug (the file itself carries no `- feature_slug:` line).
function realPromptWithDispatchContext(): string {
  const file = readFileSync(PROMPT_PATH, "utf8");
  return (
    file +
    "\n\n" +
    "## Context (rendered by dsf dispatch)\n" +
    "- feature_slug: pocdedup\n" +
    "- ticket_path: .scratch/pocdedup/issues/01-poc.md\n" +
    "- current_state: ready-to-spec\n"
  );
}

test("refine prompt: the 18-element template stays in the always-loaded system slot after dedup", () => {
  const sections = parseRolePromptSections(realPromptWithDispatchContext());

  // The phase-1 user slot must stay non-empty (audit: every role with a Phase-1
  // user prompt needs a populated `sections.user`).
  assert.ok(sections.user && sections.user.trim().length > 0, "user slot must stay non-empty");

  // The contract the dedup must preserve: every element name is in the model's
  // context (system ∪ user). A run that drops an element from BOTH is the real
  // regression.
  const contextText = `${sections.system}\n${sections.user ?? ""}`;
  for (const element of SPEC_ELEMENTS) {
    assert.ok(
      new RegExp(`\\b${element}\\b`).test(contextText),
      `element "${element}" must stay in the model's context (system ∪ user)`,
    );
  }

  // The current design: the list lives in the always-loaded system slot, not
  // the lean phase-1 user slot. Assert both directions so a re-introduction of
  // the list into the user slot (or a removal from system) is caught.
  for (const element of SPEC_ELEMENTS) {
    assert.ok(
      new RegExp(`\\b${element}\\b`).test(sections.system),
      `element "${element}" must be in the always-loaded system slot`,
    );
    assert.ok(
      !new RegExp(`\\b${element}\\b`).test(sections.user ?? ""),
      `element "${element}" must NOT be spelled out in the lean phase-1 user slot`,
    );
  }
});

test("refine subgraph: the real deduped prompt drives the loop and returns a valid 18-element envelope", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-poc";
  const sidecarPath = join(cwd, ".scratch", "pocdedup", "spec.md");
  const { model } = makeSpecWritingModel({
    specPath: ".scratch/pocdedup/spec.md",
    specContent: makeSpecBody(),
    envelope: VALID_REFINE_ENVELOPE,
  });
  try {
    const graph = buildRefineSubgraph({ model, tools: specWritingTools(cwd), retryDelayMs: 0 });
    const result = (await graph.invoke({
      role: "refine",
      prompt: realPromptWithDispatchContext(),
      cwd,
      operation_id: "op-refine-poc",
    })) as any;

    assert.notStrictEqual(result.envelope, null, "envelope must be present");
    assert.equal(result.envelope.kind, "refine");
    assert.equal(result.envelope.proposed_state, "spec-awaiting-human");
    assert.ok(Array.isArray(result.envelope.refine_analysis.elements));
    assert.deepEqual(
      result.envelope.refine_analysis.elements,
      [...SPEC_ELEMENTS],
      "the sub-agent must emit all 18 elements",
    );
    assert.ok(
      RefineAnalysisSchema.safeParse(result.envelope.refine_analysis).success,
      "refine_analysis must satisfy RefineAnalysisSchema",
    );

    // The sidecar exists and round-trips through the real parser.
    assert.ok(existsSync(sidecarPath), "emit must have written the spec sidecar");
    const parsed = parseRefineSpec(readFileSync(sidecarPath, "utf8"));
    const parseIssues = parsed.ok ? [] : parsed.issues;
    assert.equal(parsed.ok, true, `emit wrote a spec the engine cannot parse: ${JSON.stringify(parseIssues)}`);
    if (parsed.ok) {
      assert.deepEqual(parsed.spec.sections, [...SPEC_ELEMENTS]);
      assert.equal(
        specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
        true,
        "the envelope must match the spec it points at",
      );
    }
    // No stray spec at the canonical fallback path.
    assert.equal(existsSync(join(cwd, ".scratch", "unknown", "spec.md")), false, "no stray .scratch/unknown/spec.md");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
