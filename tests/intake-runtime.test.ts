import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runProductionIntake } from "../lib/intake-runtime.ts";
import { readTicket } from "../lib/ticket-file.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-intake-runtime-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("runProductionIntake normalizes a free-form local ticket file end-to-end", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "01-foo.md");
    writeFileSync(
      ticketPath,
      ["User wants a dark-mode toggle.", ""].join("\n"),
      "utf8",
    );
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "ready");
    if (result.kind !== "ready") return;

    const persisted = await readTicket(ticketPath);
    assert.equal(persisted.status, "needs-triage");
    assert.equal(persisted.body, "User wants a dark-mode toggle.");
    assert.equal(persisted.auditEvents.length, 1);
    assert.equal(persisted.auditEvents[0]?.event_type, "note");
    assert.equal(persisted.auditEvents[0]?.actor_id, "l3sf-orchestrator");
    assert.match(
      persisted.auditEvents[0]?.reason ?? "",
      /^intake normalized: local \(.+\)$/,
    );
    assert.match(
      persisted.auditEvents[0]?.evidence_refs[0]?.artifact_id ?? "",
      /\/issues\/01-foo\.md$/,
    );

    const raw = readFileSync(ticketPath, "utf8");
    assert.ok(raw.startsWith("Status: needs-triage"));
    assert.ok(raw.includes("## Audit"));
  } finally {
    cleanup();
  }
});

test("runProductionIntake refuses with intake.not_a_l3sf_ticket for a wayfinder body and writes nothing", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "02-bar.md");
    writeFileSync(
      ticketPath,
      [
        "Type: research",
        "Status: claimed",
        "Blocked by: 01, 02",
        "",
        "# Question",
        "What about X?",
        "",
      ].join("\n"),
      "utf8",
    );
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "refusal");
    assert.equal(result.reason, "intake.not_a_l3sf_ticket");

    const raw = readFileSync(ticketPath, "utf8");
    assert.ok(
      !raw.startsWith("Status: needs-triage"),
      "refusal must not rewrite the file",
    );
  } finally {
    cleanup();
  }
});

test("runProductionIntake refuses a bare multi-line audit-event JSON body as intake.not_a_l3sf_ticket and writes nothing", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "02-bare.json.md");
    const source = [
      "{",
      '  "event_id": "1",',
      '  "event_type": "transition",',
      '  "actor_type": "orchestrator",',
      '  "timestamp": "2026-09-17T00:00:00Z"',
      "}",
    ].join("\n");
    writeFileSync(ticketPath, source, "utf8");
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "refusal");
    assert.equal(result.reason, "intake.not_a_l3sf_ticket");

    const raw = readFileSync(ticketPath, "utf8");
    assert.equal(raw, source, "refusal must not rewrite the file");
  } finally {
    cleanup();
  }
});

test("runProductionIntake refuses an already_in_flight-shaped wayfinder body as intake.not_a_l3sf_ticket and writes nothing", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "02-claimed.md");
    const source = [
      "Type: research",
      "Status: claimed",
      "Blocked by: 01, 02",
      "",
      "# Question",
      "What about X?",
      "",
      "## Audit",
      '{"event_id":"1","ticket_id":"04","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"l3sf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
      "",
    ].join("\n");
    writeFileSync(ticketPath, source, "utf8");
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "refusal");
    assert.equal(result.reason, "intake.not_a_l3sf_ticket");

    const raw = readFileSync(ticketPath, "utf8");
    assert.equal(raw, source, "refusal must not rewrite the file");
  } finally {
    cleanup();
  }
});

test("runProductionIntake records a rejection audit event when refusing an in-flight ticket", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "03-flying.md");
    writeFileSync(
      ticketPath,
      [
        "Status: ready-to-spec",
        "",
        "An in-flight ticket that should not be re-intaken.",
        "",
        "## Audit",
        `{"event_id":"e1","ticket_id":"03","event_type":"transition","transition_id":"T02","from_state":"needs-triage","to_state":"ready-to-spec","actor_type":"agent","actor_id":"l3sf-triage","operation_id":"","reason":"triaged","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}`,
        "",
      ].join("\n"),
      "utf8",
    );
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "refusal");
    assert.equal(result.reason, "intake.already_in_flight");

    const persisted = await readTicket(ticketPath);
    assert.equal(persisted.status, "ready-to-spec");
    assert.equal(persisted.auditEvents.length, 2);
    const rejection = persisted.auditEvents[1];
    assert.equal(rejection?.event_type, "rejection");
    assert.equal(rejection?.actor_id, "l3sf-orchestrator");
    assert.equal(rejection?.actor_type, "orchestrator");
    assert.match(
      rejection?.reason ?? "",
      /^intake refusal: intake\.already_in_flight/,
    );
    assert.equal(rejection?.transition_id, "");
    assert.equal(rejection?.from_state, "");
    assert.equal(rejection?.to_state, "");
  } finally {
    cleanup();
  }
});

test("runProductionIntake records a rejection audit event for intake.audit_heading_missing by initialising ## Audit", async () => {
  const dir = makeTempDir();
  try {
    mkdirSync(join(dir, "issues"), { recursive: true });
    const ticketPath = join(dir, "issues", "04-orphan.md");
    writeFileSync(
      ticketPath,
      [
        "Status: needs-triage",
        "",
        "Some body with audit-shaped JSON but no ## Audit heading.",
        "",
        '{"event_id":"o1","ticket_id":"04","event_type":"note","transition_id":"","from_state":"","to_state":"","actor_type":"agent","actor_id":"some-agent","operation_id":"","reason":"stray","evidence_refs":[],"timestamp":"2026-09-17T12:00:00.000Z"}',
        "",
      ].join("\n"),
      "utf8",
    );
    const result = await runProductionIntake({
      featureSlug: "foo",
      identity: ticketPath,
      kind: "local",
    });
    assert.equal(result.kind, "refusal");
    assert.equal(result.reason, "intake.audit_heading_missing");

    const persisted = await readTicket(ticketPath);
    assert.equal(persisted.status, "needs-triage");
    assert.equal(persisted.auditEvents.length, 1);
    const rejection = persisted.auditEvents[0];
    assert.equal(rejection?.event_type, "rejection");
    assert.equal(rejection?.actor_id, "l3sf-orchestrator");
    assert.match(
      rejection?.reason ?? "",
      /^intake refusal: intake\.audit_heading_missing/,
    );
    assert.ok(
      persisted.body.includes('"event_id":"o1"'),
      "orphan JSON line is preserved as part of the body section",
    );
  } finally {
    cleanup();
  }
});
