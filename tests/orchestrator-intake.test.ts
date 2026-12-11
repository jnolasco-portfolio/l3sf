import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyIntake,
  hasOrphanAuditEvents,
  intake,
  intakeAuditEvent,
  isWayfinderTicket,
  resolveMirrorPath,
} from "../lib/orchestrator-intake.ts";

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

test("isWayfinderTicket returns false when Blocked by: is far from the top", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "",
    "lots of prose padding",
    "more prose padding",
    "even more prose padding",
    "yet more prose padding here",
    "",
    "Blocked by: 01",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), false);
});

test("isWayfinderTicket returns false when Status: uses a non-wayfinder value like 'wontfix'", () => {
  const body = [
    "Type: research",
    "Status: wontfix",
    "Blocked by: 01, 02",
  ].join("\n");
  assert.equal(isWayfinderTicket(body), false);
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

test("hasOrphanAuditEvents returns false when JSON-shaped content is inside a fenced code block", () => {
  const body = [
    "Status: needs-triage",
    "",
    "Example audit event for reference:",
    "",
    "```json",
    '{"event_id":"1","event_type":"transition","actor_type":"orchestrator","timestamp":"2026-09-17T00:00:00Z"}',
    "```",
    "",
  ].join("\n");
  assert.equal(hasOrphanAuditEvents(body), false);
});

test("hasOrphanAuditEvents detects a body that is solely a multi-line audit-event JSON object", () => {
  const body = [
    "{",
    '  "event_id": "1",',
    '  "event_type": "transition",',
    '  "actor_type": "orchestrator",',
    '  "timestamp": "2026-09-17T00:00:00Z"',
    "}",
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
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"l3sf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.already_in_flight");
});

test("classifyIntake refuses with intake.not_a_l3sf_ticket when the body has all three wayfinder signatures and no ## Audit heading", () => {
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
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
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

test("classifyIntake refuses with intake.not_a_l3sf_ticket when the body is solely a multi-line audit-event JSON object", () => {
  const body = [
    "{",
    '  "event_id": "1",',
    '  "event_type": "transition",',
    '  "actor_type": "orchestrator",',
    '  "timestamp": "2026-09-17T00:00:00Z"',
    "}",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
});

test("classifyIntake refuses with intake.not_a_l3sf_ticket when ## Audit has an event but Status: is a wayfinder value", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
    "## Audit",
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"l3sf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
});

test("classifyIntake refuses with intake.not_a_l3sf_ticket when a wayfinder body carries an orphan audit-event JSON line", () => {
  const body = [
    "Type: research",
    "Status: claimed",
    "Blocked by: 01, 02",
    "",
    "# Question",
    "What do we think about X?",
    "",
    '{"event_id":"1","ticket_id":"01","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"l3sf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
    "",
  ].join("\n");
  const result = classifyIntake(body);
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
});

test("classifyIntake refuses with intake.not_a_l3sf_ticket when an audit event line is not a fully valid L3SF event", () => {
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
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
});

test("intakeAuditEvent returns a note event with the orchestrator actor, formatted reason, and identity in evidence_refs", () => {
  const ev = intakeAuditEvent({
    kind: "github",
    ticketId: "owner/repo#42",
    sourceIdentity: "owner/repo#42",
  });
  assert.equal(ev.event_type, "note");
  assert.equal(ev.actor_type, "orchestrator");
  assert.equal(ev.actor_id, "l3sf-orchestrator");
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

test("resolveMirrorPath for github renders the mirror path with a kebab-cased slug from the title", () => {
  const result = resolveMirrorPath({
    kind: "github",
    identity: "owner/repo#42",
    featureSlug: "foo",
    nextNN: "01",
    title: "Add dark mode toggle",
  });
  assert.equal(
    result.mirrorPath,
    ".scratch/foo/mirrors/01-add-dark-mode-toggle.md",
  );
  assert.equal(result.candidateDir, ".scratch/foo/mirrors");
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

test("intake case B with no Status: line: prepends Status: needs-triage and preserves the prior header text", async () => {
  // Regression for ticket 02 (intake-h1-clobber). The pre-fix code
  // rewrote the first NON-BLANK line, which destroyed the H1 / first
  // heading on canonical-layout tickets. With the fix, intake only
  // touches the line matching STATUS_LINE_PATTERN (or prepends when none
  // is present) — no other byte of the body changes.
  const writes: Array<{ path: string; content: string }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "Some prior header",
        "",
        "Body text",
        "",
        "## Audit",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async () => {},
  });
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.case, "B");
  assert.equal(writes.length, 1);
  const written = writes[0]?.content ?? "";
  assert.ok(
    written.startsWith("Status: needs-triage\n\n"),
    "Status: needs-triage is prepended (the body has no Status: line to replace)",
  );
  assert.ok(
    written.includes("Some prior header"),
    "the prior header is preserved, not overwritten",
  );
  assert.ok(written.includes("Body text"), "the body is preserved");
  assert.ok(written.includes("## Audit"), "the existing ## Audit heading is preserved");
  // Exactly one Status: line — the bug produced two (the prepended one
  // + the original `**Status:**` that survived in the body).
  const statusCount = (written.match(/^Status:\s/gm) ?? []).length;
  assert.equal(statusCount, 1, "exactly one Status: line in the normalized body");
});

test("intake case B with canonical-layout body: rewrites the EXISTING Status: line and preserves the H1", async () => {
  // Regression for ticket 02 / qa-e2e-2026-10-13. The QA sweep hit this
  // on a bridge ticket where the body was already L3SF-shaped (H1 + the
  // metadata block, then a `**Status:** needs-triage` line further down,
  // then `## Audit`). The pre-fix code rewrote the H1 with
  // `Status: needs-triage` and left the original `**Status:**` as body
  // — two Status: lines and no title. The fix targets the line matching
  // STATUS_LINE_PATTERN, not the first non-blank line.
  const writes: Array<{ path: string; content: string }> = [];
  const result = await intake({
    featureSlug: "g6",
    identity: ".scratch/g6/issues/01-bridge.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "# 01: bridge ticket",
        "",
        "**Source:** .scratch/g6/spec.md",
        "**Parent:** parent",
        "",
        "**Status:** needs-triage",
        "",
        "Some body content.",
        "",
        "## Audit",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/g6/issues/01-bridge.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async () => {},
  });
  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;
  assert.equal(result.case, "B");
  const written = writes[0]?.content ?? "";
  assert.ok(
    written.includes("# 01: bridge ticket"),
    "the H1 title survives intake",
  );
  assert.ok(
    written.includes("**Source:** .scratch/g6/spec.md"),
    "the **Source:** pointer survives intake",
  );
  // The `**Status:**` line is normalized to plain `Status:` (the
  // serializer-friendly form). The bolded form is transitional.
  assert.ok(
    !written.includes("**Status:**"),
    "the bolded **Status:** form is normalized to plain Status:",
  );
  // Exactly one Status: line — the bug produced two (the original
  // `**Status:**` plus a new prepended `Status:`).
  const statusCount = (written.match(/^Status:\s/gm) ?? []).length;
  assert.equal(statusCount, 1, "exactly one Status: line in the normalized body");
  assert.ok(
    written.includes("Some body content."),
    "the body survives intake",
  );
  assert.ok(written.includes("## Audit"), "the existing ## Audit heading is preserved");
});

test("intake case B canonical-layout body: rewrite preserves the title when the existing Status carries a non-`needs-triage` value", async () => {
  // If the body already carries a `Status:` line with a different
  // value, intake rewrites that line to `needs-triage` while keeping the
  // H1, metadata block, body, and `## Audit` section intact.
  const writes: Array<{ path: string; content: string }> = [];
  await intake({
    featureSlug: "g6",
    identity: ".scratch/g6/issues/01-x.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "# 01: x",
        "",
        "**Source:** spec.md",
        "",
        "Status: ready-to-spec",
        "",
        "Body.",
        "",
        "## Audit",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/g6/issues/01-x.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async () => {},
  });
  const written = writes[0]?.content ?? "";
  assert.ok(written.includes("# 01: x"), "H1 preserved");
  assert.match(
    written,
    /^# 01: x\n\n\*\*Source:\*\* spec\.md\n\nStatus: needs-triage\n/,
    "canonical layout byte-equal up to the rewritten Status line",
  );
});

test("intake refuses with intake.not_a_l3sf_ticket for a wayfinder body and never writes", async () => {
  const writes: Array<{ path: string; content: string }> = [];
  const audits: Array<{ path: string; event: unknown }> = [];
  const result = await intake({
    featureSlug: "foo",
    identity: ".scratch/foo/issues/01-bar.md",
    kind: "local",
    fetch: async () => ({
      body: [
        "Type: research",
        "Status: claimed",
        "Blocked by: 01, 02",
        "",
        "# Question",
        "What do we think about X?",
        "",
      ].join("\n"),
      sourceIdentity: ".scratch/foo/issues/01-bar.md",
    }),
    writeMirror: async (path, content) => {
      writes.push({ path, content });
    },
    appendAudit: async (path, event) => {
      audits.push({ path, event });
    },
  });
  assert.equal(result.kind, "refusal");
  assert.equal(result.reason, "intake.not_a_l3sf_ticket");
  assert.equal(writes.length, 0, "refusal must not write the mirror");
  assert.equal(audits.length, 0, "refusal must not append an audit event");
});
