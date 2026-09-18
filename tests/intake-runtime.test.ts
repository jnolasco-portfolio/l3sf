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
  const dir = mkdtempSync(join(tmpdir(), "dsf-intake-runtime-"));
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
    assert.equal(persisted.auditEvents[0]?.actor_id, "dsf-orchestrator");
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

test("runProductionIntake refuses with intake.not_a_dsf_ticket for a wayfinder body and writes nothing", async () => {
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
    assert.equal(result.reason, "intake.not_a_dsf_ticket");

    const raw = readFileSync(ticketPath, "utf8");
    assert.ok(
      !raw.startsWith("Status: needs-triage"),
      "refusal must not rewrite the file",
    );
  } finally {
    cleanup();
  }
});
