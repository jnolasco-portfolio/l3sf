// Unit tests for the dispatch context block (ticket `corridor-2026-10-22/23`).
//
// The role prompts document `ticket_path` as `.scratch/<feature>/issues/<NN>.md`
// and the renderer emitted an absolute path under the target repository. On a
// pinned dispatch the role's workspace is the exact-commit checkout, so those
// paths were refused as a workspace escape and the role had to search for the
// files it had been told to read.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  renderPromptArgs,
  renderWorkspacePath,
  specRelativePath,
} from "../../../lib/engine/verbs/dispatch.ts";
import type { ParsedTicket } from "../../../lib/ticket-file.ts";

function ticket(filePath: string, status = "ready-for-verify"): ParsedTicket {
  return { filePath, status, body: "", auditEvents: [] } as unknown as ParsedTicket;
}

test("prompt args: the ticket path is relative to the workspace root", () => {
  const rendered = renderPromptArgs({
    ticket: ticket("/repo/.scratch/todo-app/issues/01-static-assets.md"),
    feature: "todo-app",
    root: "/repo",
  });
  assert.match(rendered, /^- ticket_path: \.scratch\/todo-app\/issues\/01-static-assets\.md$/m);
  assert.doesNotMatch(rendered, /^- ticket_path: \//m);
});

test("prompt args: a path outside the root stays absolute", () => {
  assert.equal(
    renderWorkspacePath("/pinned/checkout", "/elsewhere/ticket.md"),
    "/elsewhere/ticket.md",
  );
});

test("prompt args: the spec path is rendered, relative", () => {
  const rendered = renderPromptArgs({
    ticket: ticket("/repo/.scratch/todo-app/issues/01-static-assets.md"),
    feature: "todo-app",
    root: "/repo",
  });
  assert.match(rendered, /^- spec_path: \.scratch\/todo-app\/spec\.md$/m);
  assert.equal(specRelativePath("todo-app"), ".scratch/todo-app/spec.md");
});

test("prompt args: without a root the ticket path is passed through", () => {
  const rendered = renderPromptArgs({
    ticket: ticket("/repo/.scratch/x/issues/01-a.md"),
    feature: "x",
  });
  assert.match(rendered, /^- ticket_path: \/repo\/\.scratch\/x\/issues\/01-a\.md$/m);
});

test("prompt args: the block says how to read the paths", () => {
  const rendered = renderPromptArgs({
    ticket: ticket("/repo/.scratch/x/issues/01-a.md"),
    feature: "x",
    root: "/repo",
  });
  assert.match(rendered, /paths_are: relative to the workspace root/);
  assert.match(rendered, /^- feature_slug: x$/m);
  assert.match(rendered, /^- current_state: ready-for-verify$/m);
});
