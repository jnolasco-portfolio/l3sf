import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyIntake,
  fetchBody,
  hasOrphanAuditEvents,
  intake,
  intakeAuditEvent,
  isWayfinderTicket,
  parseTrackerKind,
  resolveMirrorPath,
} from "../lib/orchestrator-intake.ts";

test("parseTrackerKind returns 'local' for the repo's actual docs/agents/issue-tracker.md", () => {
  const doc = [
    "# Issue tracker: Local Markdown",
    "",
    "Issues and specs for this repo live as markdown files in `.scratch/`.",
    "",
  ].join("\n");
  assert.equal(parseTrackerKind(doc), "local");
});

test("isWayfinderTicket returns true for a body carrying all three wayfinder signatures", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), true);
});

test("hasOrphanAuditEvents returns true when a body has audit-event JSON but no ## Audit heading", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Some ticket body",
    "",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z","transition_id":"T02"}',
    "",
  ].join("\n");
  assert.equal(hasOrphanAuditEvents(body), true);
});

test("classifyIntake refuses with intake.already_in_flight when ## Audit heading has at least one event line", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Body text",
    "",
    "## Audit",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.already_in_flight");
});

test("classifyIntake refuses with intake.not_a_dsf_ticket when the body has all three wayfinder signatures and no ## Audit heading", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_dsf_ticket");
});

test("classifyIntake refuses with intake.audit_heading_missing when the body has audit-event JSON but no ## Audit heading", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Some ticket body",
    "",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.audit_heading_missing");
});

test("intakeAuditEvent returns a note event with the orchestrator actor, formatted reason, and identity in evidence_refs", () => {
  const ev = intakeAuditEvent({
    kind: "github",
    ticketId: "owner/repo#42",
    sourceIdentity: "owner/repo#42",
  });
  assert.equal(ev.event_type, "note");
  assert.equal(ev.actor_type, "orchestrator");
  assert.equal(ev.actor_id, "dsf-orchestrator");
  assert.equal(ev.reason, "intake normalized: github (owner/repo#42)");
  assert.equal(ev.evidence_refs.length, 1);
  assert.equal(ev.evidence_refs[0]?.artifact_id, "owner/repo#42");
  assert.equal(ev.ticket_id, "owner/repo#42");
});

test("resolveMirrorPath returns the identity verbatim and the parent directory for Local Markdown kind", () => {
  const result = resolveMirrorPath({
    kind: "local",
    identity: ".scratch/foo/issues/01-foo.md",
    featureSlug: "foo",
    nextNN: "01",
  });
  assert.equal(result.mirrorPath, ".scratch/foo/issues/01-foo.md");
  assert.equal(result.candidateDir, ".scratch/foo/issues");
});

test("intake normalizes a free-form Local Markdown body: rewrites Status to needs-triage, appends ## Audit, writes once, appends the intake audit event", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const audits: Array<{ path: string; event: unknown }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: "Body text without status.",
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async (path, event) => {
      audits.push({ path, event });
    },
  });
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.case, "D");
  assert.equal(result.mirrorPath, ".scratch/foo/issues/01-bar.md");
  assert.equal(writes.length, 1);
  const written = writes[0]?.content ?? "";
  assert.ok(
    written.startsWith("Status: needs-triage"),
    "first non-blank line should be `Status: needs-triage`",
  );
  assert.ok(written.includes("## Audit"), "should append `## Audit` heading");
  assert.ok(
    written.includes("Body text without status."),
    "should preserve the body",
  );
  assert.equal(audits.length, 1);
  assert.equal(audits[0]?.path, ".scratch/foo/issues/01-bar.md");
});

test("fetchBody for local kind reads the file from disk and returns its content", async () => {
  const readFile = async (p: string) => {
    assert.equal(p, ".scratch/foo/issues/01-foo.md");
    return "Body from disk";
  };
  const result = await fetchBody(
    { kind: "local", identity: ".scratch/foo/issues/01-foo.md" },
    {
      readFile,
      shellOut: async () => ({ stdout: "" }),
      questionTool: async () => "",
    },
  );
  assert.equal(result.body, "Body from disk");
  assert.equal(result.sourceIdentity, ".scratch/foo/issues/01-foo.md");
});
