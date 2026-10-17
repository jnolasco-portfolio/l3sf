// Refine subgraph tests (ticket 05). Direct subgraph invocation with stub models
// validates the two-phase skeleton (tool-loop → emit), spec-sidecar writing from
// the typed refine envelope, rejection of malformed / wrong-kind emissions, and
// dispatch routing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tool, type ToolSet } from "ai";

import { buildRefineSubgraph } from "../../../lib/engine/langgraph/subgraphs/refine.ts";
import { RefineAnalysisSchema } from "../../../lib/engine/envelope.ts";
import { runAgent } from "../../../lib/engine/dispatch.ts";
import { SPEC_ELEMENTS, SPEC_SECTION_HEADINGS } from "../../../lib/refine-analysis.ts";
import { parseRefineSpec, specMetadataMatches } from "../../../lib/refine-spec.ts";
import { z } from "../../../lib/zod.ts";

type RefineSubgraphState = {
  role: string;
  prompt: string;
  cwd: string;
  operation_id: string;
  envelope: any; // DispatchEnvelope | null
  spec_path: string | null;
};

// Valid refine envelope fixture (mirrors tests/engine/dispatch.test.ts fixture).
// Elements must be SPEC_ELEMENTS members (lib/refine-analysis.ts).
const VALID_REFINE_ENVELOPE = {
  operation_id: "op-002",
  ticket_id: ".scratch/refine-test/issues/02-refine-summarize.md",
  agent: "dsf-refine",
  status: "succeeded",
  proposed_state: "spec-awaiting-human",
  current_state_observed: "needs-triage",
  reason: "valid request: dispatch verb slice, in scope, ready to refine",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-09-18T12:00:00Z",
  kind: "refine",
  refine_analysis: {
    spec_path: ".scratch/refine-test/issues/02-refine-summarize.md",
    spec_version: "2.0.0",
    acceptance_criteria_version: "2.1.0",
    // The refine prompt requires all 15 template elements.
    elements: [...SPEC_ELEMENTS],
  },
};

function envelopeJson(overrides: Partial<typeof VALID_REFINE_ENVELOPE> = {}): string {
  return JSON.stringify({ ...VALID_REFINE_ENVELOPE, ...overrides });
}

// ---- Helper stub models -----------------------------------------------------

// A stub model that writes the spec through the tool loop, then returns the
// envelope. This is the shape of the real Refine Sub-agent: the content reaches
// disk during `toolLoop`, before `emit` runs. `specPath` is repo-relative; the
// tool resolves it against `cwd`.
function makeSpecWritingModel(opts: {
  specPath: string;
  specContent: string;
  envelope: unknown;
}): { model: any; callCount: () => number } {
  let count = 0;
  const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  const model = {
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
              type: "tool-call" as const,
              toolCallId: "call-1",
              toolName: "apply_patch",
              // The provider contract takes the arguments as a JSON string.
              input: JSON.stringify({ path: opts.specPath, patch }),
            },
          ],
          finishReason: { unified: "tool-calls" as const },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(opts.envelope) }],
        finishReason: { unified: "stop" as const },
        usage,
        warnings: [],
      };
    },
  } as unknown as any;
  return { model, callCount: () => count };
}

// Stands in for the wired `apply_patch` catalog tool: enough of the add-file
// hunk form for the refine sub-agent to put a spec on disk.
function specWritingTools(cwd: string, patchInputs: unknown[]): ToolSet {
  return {
    apply_patch: tool({
      description: "Apply an exact-match patch (add/edit/delete hunks) to one file.",
      inputSchema: z.object({ path: z.string().min(1), patch: z.string().min(1) }),
      execute: async ({ path, patch }: { path: string; patch: string }) => {
        patchInputs.push({ path, patch });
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

function makeQueueModel(texts: readonly string[]): { model: any; calls: string[] } {
  const calls: string[] = [];
  const model = {
    specificationVersion: "v4",
    provider: "stub-queue",
    modelId: "stub/queue",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate() {
      const text = calls.length < texts.length ? texts[calls.length]! : texts[texts.length - 1]!;
      calls.push(text);
      return { content: [{ type: "text", text }], finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    },
    async doStream() {
      const callsForStream: string[] = [];
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: { inputTokens: { total: 1 }; outputTokens: { total: 1 } };
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: texts[callsForStream.length] ?? "" });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish", finishReason: { unified: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } });
          controller.close();
        },
      });
      return {
        stream,
        response: { id: "stub-response", timestamp: new Date(), modelId: "stub/queue" },
      };
    },
  } as unknown as any;
  return { model, calls };
}

// ---- Test suite -------------------------------------------------------------

// The spec a Refine Sub-agent is expected to write, in the format
// `lib/refine-spec.ts` documents: frontmatter first, a narrative, then one
// `## ` section per element.
// `versions` lets a test hand the sub-agent stale frontmatter and check that
// emit's own versions win.
function makeSpecBody(opts: {
  elements: readonly (keyof typeof SPEC_SECTION_HEADINGS)[];
  specVersion: string;
  acceptanceCriteriaVersion: string;
  bodyFor?: (heading: string) => string;
}): string {
  const sections = opts.elements
    .map((element) => {
      const heading = SPEC_SECTION_HEADINGS[element];
      const body = opts.bodyFor ? opts.bodyFor(heading) : `Written for ${heading}.`;
      return `## ${heading}\n\n${body}\n`;
    })
    .join("\n");
  return [
    "---",
    `spec_version: "${opts.specVersion}"`,
    `acceptance_criteria_version: "${opts.acceptanceCriteriaVersion}"`,
    "---",
    "",
    "# Refine Test Feature",
    "",
    "The narrative a human reads before approving the spec.",
    "",
    sections,
  ].join("\n");
}

const SPEC_RELPATH = ".scratch/refine-test/spec.md";

const REFINE_PROMPT =
  "- ticket_path: .scratch/refine-test/issues/02-refine-summarize.md\n- feature_slug: refine-test\n- current_state: ready-to-spec";

test("refine subgraph: tool-loop → emit writes the spec sidecar and returns a valid refine envelope", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-test";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  // The sub-agent writes the spec, but with a stale spec_version. Emit owns the
  // frontmatter, so the envelope's versions must be the ones that survive.
  const specContent = makeSpecBody({
    elements: SPEC_ELEMENTS,
    specVersion: "0.0.1",
    acceptanceCriteriaVersion: "0.0.1",
  });
  try {
    const { model, callCount } = makeSpecWritingModel({
      specPath: SPEC_RELPATH,
      specContent,
      envelope: VALID_REFINE_ENVELOPE,
    });
    const patchInputs: unknown[] = [];
    const graph = buildRefineSubgraph({
      model,
      tools: specWritingTools(cwd, patchInputs),
      retryDelayMs: 0,
    });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-1",
    }) as RefineSubgraphState;

    assert.equal(callCount(), 3, "expected the tool phase (tool call + final text) then the parse phase (envelope)");
    assert.equal(patchInputs.length, 1, "the sub-agent should have written the spec via apply_patch");
    assert.notStrictEqual(result.envelope, null, "envelope must be present");
    assert.equal(result.envelope.kind, "refine");
    assert.equal(result.envelope.operation_id, "op-002");
    assert.equal(result.envelope.proposed_state, "spec-awaiting-human");
    assert.equal(result.envelope.refine_analysis.spec_version, "2.0.0");
    assert.ok(Array.isArray(result.envelope.refine_analysis.elements));
    assert.ok(
      RefineAnalysisSchema.safeParse(result.envelope.refine_analysis).success,
      "refine_analysis must satisfy RefineAnalysisSchema",
    );
    // Emit writes the durable spec sidecar (non-blocking).
    assert.ok(existsSync(sidecarPath), "spec sidecar should be written by emit");
    // Regression (qa-e2e-2026-10-15-r3): the emit node derives the feature
    // slug from the dispatch context line `- feature_slug: <slug>`. The old
    // regex matched `feature:` (a key the dispatch never renders) and
    // production silently fell through to `.scratch/unknown/spec.md`, so the
    // canonical `.scratch/<feature>/spec.md` was never written. No such stray
    // may exist after a refine dispatch.
    assert.equal(
      existsSync(join(cwd, ".scratch", "unknown", "spec.md")),
      false,
      "refine must not write a stray .scratch/unknown/spec.md",
    );
    const sidecar = readFileSync(sidecarPath, "utf8");

    // The sidecar is asserted through the parser, not through its text: the
    // contract is "the engine can read back what emit wrote", so a cosmetic
    // reformat stays green and a format change fails.
    const parsed = parseRefineSpec(sidecar);
    assert.equal(
      parsed.ok,
      true,
      `emit wrote a spec the engine cannot parse: ${parsed.ok ? "" : JSON.stringify(parsed.issues)}`,
    );
    if (!parsed.ok) return;
    assert.equal(parsed.spec.spec_version, result.envelope.refine_analysis.spec_version);
    assert.equal(
      parsed.spec.acceptance_criteria_version,
      result.envelope.refine_analysis.acceptance_criteria_version,
    );
    assert.deepEqual(parsed.spec.sections, [...SPEC_ELEMENTS]);
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      true,
      "the envelope's refine_analysis must match the spec it points at",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: emit keeps the spec content the sub-agent wrote", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-content";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  // A marker string per section, so a clobbering emit is unambiguous.
  const specContent = makeSpecBody({
    elements: SPEC_ELEMENTS,
    specVersion: "2.0.0",
    acceptanceCriteriaVersion: "2.1.0",
    bodyFor: (heading) => `MARKER for ${heading}: the real spec prose.`,
  });
  try {
    const { model } = makeSpecWritingModel({
      specPath: SPEC_RELPATH,
      specContent,
      envelope: VALID_REFINE_ENVELOPE,
    });
    const patchInputs: unknown[] = [];
    const graph = buildRefineSubgraph({
      model,
      tools: specWritingTools(cwd, patchInputs),
      retryDelayMs: 0,
    });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-content",
    }) as RefineSubgraphState;

    const sidecar = readFileSync(sidecarPath, "utf8");
    // Every section body the sub-agent wrote is still there.
    for (const element of SPEC_ELEMENTS) {
      const heading = SPEC_SECTION_HEADINGS[element];
      assert.ok(
        sidecar.includes(`MARKER for ${heading}`),
        `emit dropped the content of "${heading}"`,
      );
    }
    // The narrative the human reads survived too.
    assert.ok(
      sidecar.includes("The narrative a human reads before approving the spec."),
      "emit dropped the spec's narrative",
    );
    // Content survives without the gate losing track of the versions.
    const parsed = parseRefineSpec(sidecar);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      true,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: emit writes a canonical `## ` heading for every section the sub-agent wrote", async () => {
  // A run that covers a subset of the template gets exactly those sections, and
  // the parser maps each back to its element via the canonical heading
  // (lib/refine-analysis.ts).
  const cwd = "/tmp/dsf-sandbox-refine-partial";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  const written = ["problem_statement", "edge_cases", "open_questions"] as const;
  try {
    const { model } = makeSpecWritingModel({
      specPath: SPEC_RELPATH,
      specContent: makeSpecBody({
        elements: written,
        specVersion: "2.0.0",
        acceptanceCriteriaVersion: "2.1.0",
        bodyFor: (heading) => `MARKER for ${heading}.`,
      }),
      envelope: {
        ...VALID_REFINE_ENVELOPE,
        refine_analysis: {
          ...VALID_REFINE_ENVELOPE.refine_analysis,
          elements: [...written],
        },
      },
    });
    const patchInputs: unknown[] = [];
    const graph = buildRefineSubgraph({
      model,
      tools: specWritingTools(cwd, patchInputs),
      retryDelayMs: 0,
    });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-partial",
    }) as RefineSubgraphState;

    const sidecar = readFileSync(sidecarPath, "utf8");
    for (const element of written) {
      const heading = SPEC_SECTION_HEADINGS[element];
      assert.ok(
        sidecar.includes(`\n## ${heading}\n`),
        `expected a "## ${heading}" section for ${element}`,
      );
      assert.ok(sidecar.includes(`MARKER for ${heading}`), `emit dropped the content of "${heading}"`);
    }
    // The parser reports exactly the sections the sub-agent wrote, and no others.
    const parsed = parseRefineSpec(sidecar);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.spec.sections, [...written]);
    // Versions still round-trip, so the parse succeeds; the gate rejects this
    // run only because it skipped required sections.
    assert.equal(parsed.spec.spec_version, "2.0.0");
    assert.equal(parsed.spec.acceptance_criteria_version, "2.1.0");
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      false,
      "a run that skipped required sections must not satisfy the metadata gate",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: a run that wrote no spec content leaves a spec that claims no sections", async () => {
  // The sub-agent returned an envelope but never wrote the file. Emit must not
  // fabricate a section list from the envelope's `elements` claim — a spec that
  // claims 15 sections it does not have would pass the gate and ship empty.
  const cwd = "/tmp/dsf-sandbox-refine-nocontent";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  try {
    const { model } = makeQueueModel([envelopeJson(VALID_REFINE_ENVELOPE)]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-nocontent",
    }) as RefineSubgraphState;

    const parsed = parseRefineSpec(readFileSync(sidecarPath, "utf8"));
    assert.equal(parsed.ok, true, "frontmatter must still be written");
    if (!parsed.ok) return;
    assert.deepEqual(
      parsed.spec.sections,
      [],
      "no content was written, so the spec must claim no sections",
    );
    // The frontmatter still carries the envelope's versions (ticket 01 C1).
    assert.equal(parsed.spec.spec_version, "2.0.0");
    assert.equal(parsed.spec.acceptance_criteria_version, "2.1.0");
    // The envelope's own element claim is not enough to pass the gate.
    assert.equal(
      specMetadataMatches(result.envelope.refine_analysis, parsed.spec),
      false,
      "an empty spec must not satisfy the metadata gate",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: a T07 refusal writes no spec sidecar", async () => {
  // A T07 (`needs-info`) envelope still carries a `refine_analysis` because the
  // flat arm schema requires the field, but the run produced no spec — the
  // ticket named no source, so nothing was lifted. The emit node must not
  // fabricate a version-less spec. Regression (qa-e2e-2026-10-15-r3): before
  // the feature-slug fix the stray landed at `.scratch/unknown/spec.md`; after
  // it the stray would land at the canonical feature path, where later readers
  // (`dsf_to_tickets`, the spec probe) would pick it up.
  const cwd = "/tmp/dsf-sandbox-refine-refusal";
  const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
  try {
    const { model } = makeQueueModel([
      envelopeJson({ proposed_state: "needs-info" }),
    ]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-refusal",
    }) as RefineSubgraphState;

    assert.equal(result.envelope.proposed_state, "needs-info");
    assert.equal(
      existsSync(sidecarPath),
      false,
      "a refusal must not write a spec sidecar",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

// The writer/parser agreement, pinned as an invariant.
//
// This runs the real emit path and reads back the file that path produced,
// through the real `parseRefineSpec`. Nothing is substituted in between, so the
// two sides cannot drift: a change to what `serializeRefineSpec` writes, or to
// what `parseRefineSpec` reads, fails here. Every assertion is on the parse
// result or the version agreement, never on the file's literal text, so a
// cosmetic reformat stays green and a contract change does not.
//
// The format both sides agree on is described once, in `lib/refine-spec.ts`.
test("refine subgraph: the spec the emit path writes is the spec the parser reads", async () => {
  // Case (a): the sub-agent wrote spec content. Its frontmatter is stale on
  // purpose — emit owns the frontmatter, so the parse must yield the
  // envelope's versions, not the ones the sub-agent typed.
  {
    const cwd = "/tmp/dsf-sandbox-refine-contract-write";
    const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
    try {
      const { model } = makeSpecWritingModel({
        specPath: SPEC_RELPATH,
        specContent: makeSpecBody({
          elements: SPEC_ELEMENTS,
          specVersion: "0.0.1",
          acceptanceCriteriaVersion: "0.0.1",
          bodyFor: (heading) => `prose for ${heading}`,
        }),
        envelope: VALID_REFINE_ENVELOPE,
      });
      const graph = buildRefineSubgraph({
        model,
        tools: specWritingTools(cwd, []),
        retryDelayMs: 0,
      });
      const result = await graph.invoke({
        role: "refine",
        prompt: REFINE_PROMPT,
        cwd,
        operation_id: "op-refine-contract-write",
      }) as RefineSubgraphState;

      assert.ok(existsSync(sidecarPath), "emit must have written the spec this test parses");
      const parsed = parseRefineSpec(readFileSync(sidecarPath, "utf8"));
      assert.equal(
        parsed.ok,
        true,
        `the spec emit wrote did not parse: ${parsed.ok ? "" : JSON.stringify(parsed.issues)}`,
      );
      if (!parsed.ok) return;
      const analysis = result.envelope.refine_analysis;
      // Version agreement: the file carries the run's versions.
      assert.equal(parsed.spec.spec_version, analysis.spec_version);
      assert.equal(parsed.spec.acceptance_criteria_version, analysis.acceptance_criteria_version);
      // Every section the sub-agent wrote is a section the parser found.
      assert.deepEqual(parsed.spec.sections, [...SPEC_ELEMENTS]);
      assert.equal(
        specMetadataMatches(analysis, parsed.spec),
        true,
        "a spec the parser accepted must satisfy the gate that reads it",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }

  // Case (b): the sub-agent wrote no spec content. The spec must still parse,
  // still carry the run's versions, and must claim no sections.
  {
    const cwd = "/tmp/dsf-sandbox-refine-contract-empty";
    const sidecarPath = join(cwd, ".scratch", "refine-test", "spec.md");
    try {
      const { model } = makeQueueModel([envelopeJson(VALID_REFINE_ENVELOPE)]);
      const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });
      const result = await graph.invoke({
        role: "refine",
        prompt: REFINE_PROMPT,
        cwd,
        operation_id: "op-refine-contract-empty",
      }) as RefineSubgraphState;

      assert.ok(existsSync(sidecarPath), "emit must have written the spec this test parses");
      const parsed = parseRefineSpec(readFileSync(sidecarPath, "utf8"));
      assert.equal(
        parsed.ok,
        true,
        `an empty run's spec did not parse: ${parsed.ok ? "" : JSON.stringify(parsed.issues)}`,
      );
      if (!parsed.ok) return;
      const analysis = result.envelope.refine_analysis;
      assert.equal(parsed.spec.spec_version, analysis.spec_version);
      assert.equal(parsed.spec.acceptance_criteria_version, analysis.acceptance_criteria_version);
      assert.deepEqual(parsed.spec.sections, [], "no content was written, so no sections are claimed");
      assert.equal(
        specMetadataMatches(analysis, parsed.spec),
        false,
        "an empty spec must not satisfy the gate that reads it",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
});

test("refine subgraph: emit leaves the envelope's refine_analysis shape untouched", async () => {
  // Consumers read spec_path + the two versions + element names. Adding content
  // to the spec file must not change any of them.
  const cwd = "/tmp/dsf-sandbox-refine-shape";
  try {
    const { model } = makeSpecWritingModel({
      specPath: SPEC_RELPATH,
      specContent: makeSpecBody({
        elements: SPEC_ELEMENTS,
        specVersion: "2.0.0",
        acceptanceCriteriaVersion: "2.1.0",
      }),
      envelope: VALID_REFINE_ENVELOPE,
    });
    const patchInputs: unknown[] = [];
    const graph = buildRefineSubgraph({
      model,
      tools: specWritingTools(cwd, patchInputs),
      retryDelayMs: 0,
    });
    const result = await graph.invoke({
      role: "refine",
      prompt: REFINE_PROMPT,
      cwd,
      operation_id: "op-refine-shape",
    }) as RefineSubgraphState;

    assert.deepEqual(
      Object.keys(result.envelope.refine_analysis).sort(),
      ["acceptance_criteria_version", "elements", "spec_path", "spec_version"],
    );
    assert.deepEqual(result.envelope.refine_analysis.elements, [...SPEC_ELEMENTS]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: malformed emission is rejected (repair loop removed)", async () => {
  const cwd = "/tmp/dsf-sandbox-refine-reject";
  try {
    const badJson = "{ definitely not an envelope }";
    const { model } = makeQueueModel([badJson]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });

    await assert.rejects(
      graph.invoke({
        role: "refine",
        prompt: "- ticket_path: .scratch/refine-test/issues/02-refine-summarize.md\n- feature_slug: refine-test\n- current_state: ready-to-spec",
        cwd,
        operation_id: "op-refine-2",
      }),
      /No object generated/,
      "malformed model output must reject the dispatch (no silent repair)",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: a non-refine envelope is rejected at the parse phase (flat arm schema)", async () => {
  // The two-phase loop (ADR-0026) hands the model the flat per-role
  // RefineEnvelopeSchema in the parse phase. A triage-kind envelope violates the
  // kind literal at parse and the subgraph throws NoObjectGeneratedError
  // — the previous emit-side kind auto-correct + injected refine_analysis
  // (BUG-10 pattern) is removed because it is dead under the flat-arm
  // schema. The dispatch refuses.
  const cwd = "/tmp/dsf-sandbox-refine-kind";
  try {
    const triageEnvelope = {
      ...VALID_REFINE_ENVELOPE,
      kind: "triage",
      triage_analysis: {
        classification: {
          work_type: "feature",
          urgency: "low",
          impact: "low",
          dependencies: [],
          risks: [],
        },
        duplicate_analysis: {
          is_duplicate: false,
          candidate_ticket_ids: [],
          similarity_reason: "n/a",
          recommended_action: "continue_investigation",
        },
        body_quote: "An incoming user request is dispatched to the Triage Sub-agent",
      },
    };
    const { model } = makeQueueModel([JSON.stringify(triageEnvelope)]);
    const graph = buildRefineSubgraph({ model, retryDelayMs: 0 });

    await assert.rejects(
      graph.invoke({
        role: "refine",
        prompt: "- ticket_path: .scratch/refine-test/issues/02-refine-summarize.md\n- feature_slug: refine-test\n- current_state: ready-to-spec",
        cwd,
        operation_id: "op-refine-3",
      }),
      /No object generated/,
      "wrong-kind envelope must fail the parse phase against the flat RefineEnvelopeSchema",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("refine subgraph: runAgent({role:'refine', model}) routing returns Envelope (kind refine)", async () => {
  // Use a sandbox cwd so the refine subgraph's emit node writes the spec
  // sidecar inside the sandbox instead of leaking `.scratch/refine-test/`
  // into the workspace root (F7 in QA r3).
  const cwd = "/tmp/dsf-sandbox-refine-routing";
  const { model, calls } = makeQueueModel([envelopeJson(VALID_REFINE_ENVELOPE)]);
  try {
    const envelope = await runAgent({
      role: "refine",
      prompt: "- ticket_path: .scratch/refine-test/issues/02-refine-summarize.md\n- feature_slug: refine-test\n- current_state: ready-to-spec",
      model,
      cwd,
    });
    assert.equal(calls.length, 2, "expected one tool-phase call and one parse-phase call");
    assert.notStrictEqual(envelope, null);
    assert.equal(envelope.kind, "refine");
    assert.ok(typeof envelope.operation_id === "string" && envelope.operation_id.length > 0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});