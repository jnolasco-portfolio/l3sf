// The `append_audit` tool is bound to the ticket the dispatch is about
// (ticket `implement-tool-surface/04`).
//
// The tool and the binding were both right, and the dispatch verb did not
// pass the ticket. The measurement run against the todo-app's FR-3 ticket
// found it: the role called `append_audit`, got "not bound to a ticket in
// this dispatch context", and recorded its note in the commit message
// instead.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAgent } from "../../lib/engine/dispatch.ts";
import { dispatchUnderLock } from "../../lib/engine/verbs/dispatch.ts";

const MINIMAL_TICKET = `Status: ready-to-implement

# Some ticket title

Body content here.

## Audit
`;

const IMPLEMENT_ENVELOPE = {
  operation_id: "op-append-audit",
  ticket_id: ".scratch/feature/issues/01-x.md",
  agent: "dsf-implement",
  status: "succeeded",
  proposed_state: "ready-for-ci",
  current_state_observed: "ready-to-implement",
  reason: "implemented the feature",
  output_artifacts: [],
  evidence_refs: [],
  warnings: [],
  errors: [],
  created_at: "2026-10-20T00:00:00Z",
  kind: "implement",
  implement_analysis: {
    commit_sha: "abc1234",
    spec_version: "1.0.0",
    acceptance_criteria_version: "1.0.0",
    files_changed: [],
    tests_added: [],
    known_limitations: [],
    scope_change: false,
    scope_change_reason: null,
    incomplete_reason: null,
  },
};

/**
 * A model that records an audit note through the dispatch's own tool
 * surface, then emits the implement envelope.
 */
function makeNoteModel(reason: string): { model: unknown; toolResults: string[] } {
  const toolResults: string[] = [];
  let calls = 0;
  const model = {
    specificationVersion: "v4",
    provider: "stub-append-audit",
    modelId: "stub/append-audit",
    supportedUrls: {},
    generateId: () => "stub-id",
    async doGenerate(options: { prompt?: unknown }) {
      calls += 1;
      if (calls === 1) {
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "call-1",
              toolName: "append_audit",
              input: JSON.stringify({ reason }),
            },
          ],
          finishReason: { unified: "tool-calls" as const },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        };
      }
      const prompt = options.prompt as
        | Array<{ role?: string; content?: unknown }>
        | undefined;
      for (const message of prompt ?? []) {
        if (message.role !== "tool") continue;
        const content = message.content;
        if (typeof content === "string") toolResults.push(content);
        else if (Array.isArray(content)) {
          for (const part of content) {
            const record = part as {
              text?: string;
              output?: { value?: unknown };
            };
            if (typeof record.text === "string") toolResults.push(record.text);
            const value = record.output?.value;
            if (typeof value === "string") toolResults.push(value);
            else if (value !== undefined) toolResults.push(JSON.stringify(value));
          }
        }
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify(IMPLEMENT_ENVELOPE) }],
        finishReason: { unified: "stop" as const },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: [],
      };
    },
  };
  return { model, toolResults };
}

test("implement dispatch: append_audit writes the role's note into the ticket's audit trail", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-append-audit-"));
  try {
    const ticketPath = join(root, ".scratch", "feature", "issues", "01-x.md");
    mkdirSync(join(root, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(ticketPath, MINIMAL_TICKET, "utf8");
    const { model, toolResults } = makeNoteModel("implemented the feature and landed the commit");
    try {
      await runAgent({
        role: "implement",
        prompt: "implement the ticket",
        model: model as never,
        cwd: root,
        ticketPath,
      });
    } catch {
      // The dispatch's own guards may refuse the envelope. The note must
      // have been written either way — that is what this test is about.
    }
    const observed = toolResults.join("\n");
    assert.ok(
      !/NO_TICKET/.test(observed),
      `append_audit must be bound to the dispatch's ticket; the model saw: ${observed.slice(0, 400)}`,
    );
    const content = readFileSync(ticketPath, "utf8");
    assert.match(
      content,
      /implemented the feature and landed the commit/,
      "the note must be in the ticket's audit trail",
    );
    const headings = content.match(/^##\s+Audit\s*$/gm) ?? [];
    assert.equal(headings.length, 1, "the block must still have exactly one heading");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The verb-level link. The tool and the primitive's binding were both
// right; the dispatch verb did not hand the ticket to the primitive, so
// the tool reported "not bound to a ticket in this dispatch context" and
// the role recorded its note in the commit message instead. A test that
// drives the primitive directly cannot catch that — the verb is the thing
// that has to pass the ticket.
test("implement dispatch verb: the agent is given the ticket the dispatch is about", async () => {
  const root = mkdtempSync(join(tmpdir(), "dsf-append-audit-verb-"));
  try {
    const ticketPath = join(root, ".scratch", "feature", "issues", "01-x.md");
    mkdirSync(join(root, ".scratch", "feature", "issues"), { recursive: true });
    writeFileSync(ticketPath, MINIMAL_TICKET, "utf8");

    const seen: Array<string | null | undefined> = [];
    await dispatchUnderLock({
      ticketPath,
      feature: "feature",
      cwd: root,
      dsfHomeOverride: root,
      runAgentOverride: async (input) => {
        seen.push(input.ticketPath);
        return IMPLEMENT_ENVELOPE as never;
      },
    });
    assert.equal(seen.length, 1, "the agent must have been dispatched");
    assert.equal(
      seen[0],
      ticketPath,
      "the dispatch must hand the agent the ticket it is about, so `append_audit` is bound to it",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
