// Tests for the `## Audit` retrofit (`lib/retrofit-audit-section.ts`).
//
// Motivation. The `/to-tickets` provenance audit
// (`lib/tickets-provenance-audit.ts`) requires a `## Audit` heading, and it
// flags every ticket that lacks one. Tickets authored before the heading
// became part of the template don't carry it. The retrofit appends a bare
// `## Audit` heading so the audit stops flagging them, and so the heading
// is already in place for a future runtime write (the serializer
// `serializeTicket` in `lib/ticket-file.ts` always writes one).
//
// Scope note. `parseTicketContent` is NOT the gate here: it tolerates a
// missing `## Audit` heading (the whole file becomes the body and the audit
// section parses as zero events). The retrofitted tickets that still fail
// `parseTicketContent` do so on the bolded `**Status:**` line, which is a
// separate inconsistency this retrofit does not address.
//
// What is locked here:
//   1. The retrofit appends the heading at the END of the file, leaving the
//      existing body byte-identical.
//   2. After the retrofit, `parseTicketContent` sees the heading as a real
//      section boundary (body = the ticket text, audit section = empty)
//      rather than swallowing it as body text.
//   3. After the retrofit, the provenance audit reports no failures.
//   4. The retrofit is idempotent — a ticket that already carries the
//      heading is left untouched.
//   5. Non-ticket markdown under `.scratch/` (audit reports, QA artifacts,
//      scratch notes) is never modified.
//   6. `isRealTicketPath` distinguishes `.scratch/<feature>/issues/*.md`
//      from everything else.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUDIT_HEADING_PATTERN,
  isRealTicketPath,
  retrofitOne,
} from "../lib/retrofit-audit-section.ts";
import { checkTicket } from "../lib/tickets-provenance-audit.ts";
import { parseTicketContent } from "../lib/ticket-file.ts";

/**
 * A minimal ticket in the shape the canonical parser accepts: a plain
 * (unbolded) `Status:` line, a body, and a trailing `## Comments` section —
 * the shape `/close` produces. Deliberately has NO `## Audit` heading.
 */
const TICKET_WITHOUT_AUDIT = `# 99: retrofit-fixture

**What to build:** a fixture the retrofit appends an \`## Audit\` heading to.

**Blocked by:** None (can start immediately)

Status: needs-triage

- [ ] First acceptance criterion
- [ ] Second acceptance criterion

## Comments

- 2026-01-01T00:00:00Z — ticket authored.
`;

const tempDirs: string[] = [];

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "l3sf-retrofit-audit-"));
  tempDirs.push(root);
  mkdirSync(join(root, ".scratch", "test-feature", "issues"), { recursive: true });
  return root;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTicket(repo: string, relPath: string, content: string): string {
  const abs = join(repo, relPath);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return abs;
}

test("retrofit-audit-section: appends the heading and leaves the existing body byte-identical", async () => {
  const repo = makeRepo();
  try {
    const path = writeTicket(
      repo,
      ".scratch/test-feature/issues/99-retrofit-fixture.md",
      TICKET_WITHOUT_AUDIT,
    );
    assert.equal(AUDIT_HEADING_PATTERN.test(TICKET_WITHOUT_AUDIT), false);

    const result = await retrofitOne(path, repo);
    assert.deepEqual(result, {
      relativePath: join(".scratch", "test-feature", "issues", "99-retrofit-fixture.md"),
      action: "appended",
    });

    const after = readFileSync(path, "utf8");
    // The heading is the ONLY addition: the original content is a prefix
    // of the new content, so no body byte moved.
    assert.ok(
      after.startsWith(TICKET_WITHOUT_AUDIT),
      "retrofit must append, never rewrite the existing body",
    );
    // And the heading is the last thing in the file (no trailing content
    // that the canonical parser would try to read as audit events).
    assert.equal(after, `${TICKET_WITHOUT_AUDIT}\n## Audit\n`);
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: retrofitted ticket splits into body + empty audit section", async () => {
  const repo = makeRepo();
  try {
    const path = writeTicket(
      repo,
      ".scratch/test-feature/issues/99-retrofit-fixture.md",
      TICKET_WITHOUT_AUDIT,
    );
    // Precondition: with no heading anywhere, the whole file is the body.
    const before = parseTicketContent(path, TICKET_WITHOUT_AUDIT);
    assert.deepEqual(before.auditEvents, []);

    await retrofitOne(path, repo);

    const after = readFileSync(path, "utf8");
    const parsed = parseTicketContent(path, after);
    assert.equal(parsed.status, "needs-triage");
    assert.deepEqual(parsed.auditEvents, []);
    // The heading is a section boundary, not body text: the body holds
    // everything between the `Status:` line and the `## Audit` heading.
    assert.match(parsed.body, /First acceptance criterion/);
    assert.match(parsed.body, /## Comments/);
    assert.doesNotMatch(parsed.body, /## Audit/);
    // The H1 sits above the `Status:` line, so it is outside the body by
    // the parser's own layout — it is untouched on disk, just not body text.
    assert.doesNotMatch(parsed.body, /# 99: retrofit-fixture/);
    assert.match(after, /# 99: retrofit-fixture/);
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: retrofitted ticket reports no provenance-audit failures", async () => {
  const repo = makeRepo();
  try {
    const path = writeTicket(
      repo,
      ".scratch/test-feature/issues/99-retrofit-fixture.md",
      TICKET_WITHOUT_AUDIT,
    );
    // Precondition: the audit flags `audit-section` before the retrofit.
    const before = await checkTicket(path, repo);
    assert.deepEqual(before.failures, ["audit-section"]);

    await retrofitOne(path, repo);

    // After: the audit is clean.
    const after = await checkTicket(path, repo);
    assert.deepEqual(
      after.failures,
      [],
      `retrofit should clear every shape failure; got: ${after.failures.join(", ")}`,
    );
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: idempotent — a ticket that already has the heading is untouched", async () => {
  const repo = makeRepo();
  try {
    const withAudit = `${TICKET_WITHOUT_AUDIT}\n## Audit\n{"actor_type":"human"}\n`;
    const path = writeTicket(
      repo,
      ".scratch/test-feature/issues/99-retrofit-fixture.md",
      withAudit,
    );

    const result = await retrofitOne(path, repo);
    assert.equal(result.action, "skipped-already-present");
    assert.equal(readFileSync(path, "utf8"), withAudit, "file must be byte-identical");
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: non-ticket markdown under .scratch/ is skipped and unmodified", async () => {
  const repo = makeRepo();
  try {
    const report = `# Audit report

Some findings that happen to be markdown but are not a ticket.
`;
    const path = writeTicket(repo, ".scratch/cycles/05-provenance-audit.md", report);

    const result = await retrofitOne(path, repo);
    assert.equal(result.action, "skipped-not-a-ticket");
    assert.equal(readFileSync(path, "utf8"), report, "non-ticket files must be untouched");
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: a file outside .scratch/ is skipped and unmodified", async () => {
  const repo = makeRepo();
  try {
    const path = writeTicket(repo, "docs/notes.md", "# Notes\n\nno audit heading here\n");
    const result = await retrofitOne(path, repo);
    assert.equal(result.action, "skipped-not-a-ticket");
    assert.equal(AUDIT_HEADING_PATTERN.test(readFileSync(path, "utf8")), false);
  } finally {
    cleanup();
  }
});

test("retrofit-audit-section: isRealTicketPath recognises .scratch/<feature>/issues/*.md", () => {
  const repo = makeRepo();
  assert.equal(
    isRealTicketPath(join(repo, ".scratch", "l3sf-as-harness", "issues", "01-a.md"), repo),
    true,
  );
  assert.equal(
    isRealTicketPath(join(repo, ".scratch", "l3sf-github-tracker", "issues", "11-b.md"), repo),
    true,
  );
  assert.equal(
    isRealTicketPath(join(repo, ".scratch", "cycles", "05-report.md"), repo),
    false,
  );
  assert.equal(isRealTicketPath(join(repo, "docs", "agents", "domain.md"), repo), false);
  assert.equal(
    isRealTicketPath(join(repo, ".scratch", "issues", "nested-too-shallow.md"), repo),
    false,
    "the path must have a <feature> segment between .scratch/ and issues/",
  );
});
