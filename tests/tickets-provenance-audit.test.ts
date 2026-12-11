// Regression test for the tickets-provenance audit (ticket 21 / 23).
//
// `scripts/audit-tickets-provenance.ts` walks every `.scratch/*/issues/*.md`
// and asserts each ticket matches the `/to-tickets` template shape
// (H1 heading, `**What to build:**`, `**Blocked by:**`, `Status:`, AC
// checkboxes, `## Audit`). The audit exposes a 6-element `SHAPE_CHECKS`
// table whose labels are part of the contract. This test:
//
//   1. Locks the SHAPE_CHECKS vocabulary: exactly the 6 documented
//      labels exist (renaming or dropping one breaks the test).
//   2. Locks the positive contract: a fixture matching the
//      `/to-tickets` template passes ALL 6 shape checks.
//   3. Locks the negative contract: each shape element has a
//      corresponding label, and dropping exactly one element flags
//      exactly that label.
//
// The library lives at `lib/tickets-provenance-audit.ts` so the script
// and the test both consume the same source of truth.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkTicket,
  SHAPE_CHECKS,
  type TicketCheckResult,
} from "../lib/tickets-provenance-audit.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-tickets-provenance-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The canonical `/to-tickets` template body — every shape check passes. */
const TEMPLATE_BODY = `# 99: regression-fixture

**What to build:** a fixture that passes every shape check the audit applies.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2

## Audit
`;

test("tickets-provenance-audit: SHAPE_CHECKS exposes exactly the 6 documented labels", () => {
  // Locking the vocabulary: renaming a label, dropping a check, or
  // adding an undocumented check all break the test. This is the
  // primary contract the regression guards.
  const labels = SHAPE_CHECKS.map((c) => c.label);
  assert.deepEqual(labels, [
    "h1-heading-numeric-title",
    "what-to-build-line",
    "blocked-by-line",
    "status-line",
    "ac-checkboxes",
    "audit-section",
  ]);
});

test("tickets-provenance-audit: a fixture matching the /to-tickets template passes all 6 shape checks", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-regression.md");
    writeFileSync(path, TEMPLATE_BODY, "utf8");
    const result: TicketCheckResult = await checkTicket(path);
    assert.deepEqual(
      result.failures,
      [],
      `template fixture must pass all checks; got failures: ${result.failures.join(", ")}`,
    );
    assert.equal(result.status, "ready-for-agent");
    assert.equal(result.nn, "99");
    assert.match(result.title, /regression-fixture/);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the H1 numeric title flags h1-heading-numeric-title only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-h1.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^#\s+99:[^\n]*\n/m, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["h1-heading-numeric-title"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the **What to build:** line flags what-to-build-line only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-wtb.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^\*\*What to build:\*\*[^\n]*\n/m, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["what-to-build-line"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the **Blocked by:** line flags blocked-by-line only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-blocked.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^\*\*Blocked by:\*\*[^\n]*\n/m, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["blocked-by-line"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the Status: line flags status-line only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-status.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^\*\*Status:\*\*[^\n]*\n/m, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["status-line"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the AC checkboxes flags ac-checkboxes only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-ac.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^- \[[ x]\][^\n]*\n/gm, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["ac-checkboxes"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: dropping the ## Audit heading flags audit-section only", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-no-audit.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/^##\s+Audit\s*$\n/m, ""),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(result.failures, ["audit-section"]);
  } finally {
    cleanup();
  }
});

test("tickets-provenance-audit: bold-marked Status: line (close-skill form) is accepted by status-line check", async () => {
  // The audit's `status-line` check accepts BOTH `Status: <state>` (the
  // /to-tickets plain form) AND `**Status:** <state>` (the close-skill
  // bold-marked form). Lock that contract.
  const dir = makeTempDir();
  try {
    const path = join(dir, "99-bold-status.md");
    writeFileSync(
      path,
      TEMPLATE_BODY.replace(/\*\*Status:\*\* ready-for-agent/, "Status: ready-for-agent"),
      "utf8",
    );
    const result = await checkTicket(path);
    assert.deepEqual(
      result.failures,
      [],
      `plain Status: must be accepted; got ${result.failures.join(", ")}`,
    );
  } finally {
    cleanup();
  }
});
