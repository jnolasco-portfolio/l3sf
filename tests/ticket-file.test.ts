import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  TicketParseError,
  appendAuditEventToTicket,
  extractResearchOptOut,
  computeResearchProvenanceUpdate,
  computeResolvedLibrariesUpdate,
  renderResearchProvenanceField,
  renderResolvedLibrariesField,
  extractResolvedLibrariesFromSpec,
  extractResearchProvenance,
  extractResolvedLibraries,
  computeApplicableAdrsUpdate,
  extractApplicableAdrs,
  renderApplicableAdrsField,
  extractSourcePath,
  extractWebSearchOptIn,
  parseTicketContent,
  readTicket,
  ticketLockPath,
  withTicketLock,
  writeTicketAtomically,
  writeTicketContentAtomically,
  type TicketDraft,
  activeChecklistItems,
} from "../lib/ticket-file.ts";
import { serializeAuditEvent, type AuditEvent } from "../lib/audit-log.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "l3sf-ticket-"));
  tempDirs.push(dir);
  return dir;
}

function cleanup(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    event_id: "evt-001",
    ticket_id: ".scratch/l3sf-v0/issues/01-x.md",
    event_type: "transition",
    transition_id: "T01",
    from_state: "needs-triage",
    to_state: "needs-info",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "op-001",
    reason: "Missing information",
    evidence_refs: [],
    timestamp: "2025-01-01T00:00:00Z",
    ...overrides,
  };
}

const MINIMAL_TICKET = `Status: needs-triage

# Some ticket title

Body content here.

## Audit
`;

// The upstream `close` skill writes the bolded `**Status:**` form, because
// `docs/agents/triage-labels.md` mandates it. The parser must accept both.
const BOLDED_MINIMAL_TICKET = `**Status:** needs-triage

# Some ticket title

Body content here.

## Audit
`;

test("readTicket: reads a minimal ticket with no audit events", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, MINIMAL_TICKET, "utf8");
    const parsed = await readTicket(path);
    assert.equal(parsed.status, "needs-triage");
    assert.equal(parsed.auditEvents.length, 0);
    assert.match(parsed.body, /Some ticket title/);
  } finally {
    cleanup();
  }
});

test("readTicket: reads the bolded `**Status:**` form the close skill writes", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, BOLDED_MINIMAL_TICKET, "utf8");
    const parsed = await readTicket(path);
    assert.equal(parsed.status, "needs-triage");
    assert.equal(parsed.auditEvents.length, 0);
    assert.match(parsed.body, /Some ticket title/);
  } finally {
    cleanup();
  }
});

test("readTicket: the bolded and plain Status forms parse identically", async () => {
  const dir = makeTempDir();
  try {
    const bolded = join(dir, "bolded.md");
    const plain = join(dir, "plain.md");
    writeFileSync(bolded, BOLDED_MINIMAL_TICKET, "utf8");
    writeFileSync(plain, MINIMAL_TICKET, "utf8");
    const a = await readTicket(bolded);
    const b = await readTicket(plain);
    assert.equal(a.status, b.status);
    assert.equal(a.body, b.body);
    assert.deepEqual(a.auditEvents, b.auditEvents);
    // The bolded body must not retain the Status line — the matched line
    // (markers included) is consumed by `splitTicketSections`.
    assert.doesNotMatch(a.body, /Status/);
  } finally {
    cleanup();
  }
});

test("readTicket: a bolded ticket survives a state transition with its status intact", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, BOLDED_MINIMAL_TICKET, "utf8");
    const event = makeEvent();
    const after = await appendAuditEventToTicket(path, event);
    assert.equal(after.status, "needs-triage");
    assert.equal(after.auditEvents.length, 1);

    // The rewrite goes through `serializeTicket`, which emits the plain
    // form. The bolded form is a transitional state: it is accepted on read
    // and normalized to plain on the first write. No data is lost.
    const raw = readFileSync(path, "utf8");
    assert.match(raw, /^Status: needs-triage$/m);
    assert.doesNotMatch(raw, /^\*\*Status:/m);
    assert.equal(raw.match(/^Status:/gm)?.length, 1);
  } finally {
    cleanup();
  }
});

test("readTicket: rejects a half-bolded Status line rather than accepting it", async () => {
  const dir = makeTempDir();
  try {
    // `Status:**` is not one of the two supported forms. It must be
    // rejected, not silently read as a status value. Which of the two
    // TicketParseError messages it produces is not pinned here — both are
    // clear failures, and the point is only that neither is accepted.
    for (const line of ["Status:** needs-triage", "**Status: needs-triage"]) {
      const path = join(dir, "01-x.md");
      writeFileSync(path, `${line}\n\n## Audit\n`, "utf8");
      await assert.rejects(
        () => readTicket(path),
        (err: unknown) => {
          assert.ok(err instanceof TicketParseError, `${line} must be rejected`);
          return true;
        },
        `${line} must not parse as a Status line`,
      );
    }
  } finally {
    cleanup();
  }
});

test("readTicket: rejects a file with no Status line", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, "# Just a title\n", "utf8");
    await assert.rejects(
      () => readTicket(path),
      (err: unknown) => {
        assert.ok(err instanceof TicketParseError);
        assert.match(err.message, /Status/);
        return true;
      },
    );
  } finally {
    cleanup();
  }
});

test("readTicket: rejects an unknown status value", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(
      path,
      "Status: not-a-state\n\n# Title\n\n## Audit\n",
      "utf8",
    );
    await assert.rejects(
      () => readTicket(path),
      (err: unknown) => {
        assert.ok(err instanceof TicketParseError);
        assert.match(err.message, /unknown status/);
        return true;
      },
    );
  } finally {
    cleanup();
  }
});

test("readTicket: rejects a malformed audit event line", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(
      path,
      `Status: needs-triage\n\n# Title\n\n## Audit\nnot-json\n`,
      "utf8",
    );
    await assert.rejects(
      () => readTicket(path),
      (err: unknown) => {
        assert.ok(err instanceof TicketParseError);
        assert.match(err.message, /Audit/);
        return true;
      },
    );
  } finally {
    cleanup();
  }
});

test("readTicket: parses a ticket with one audit event", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const event = makeEvent();
    writeFileSync(
      path,
      `Status: needs-info\n\n# Title\n\n## Audit\n${serializeAuditEvent(event)}\n`,
      "utf8",
    );
    const parsed = await readTicket(path);
    assert.equal(parsed.status, "needs-info");
    assert.equal(parsed.auditEvents.length, 1);
    assert.equal(parsed.auditEvents[0]?.event_id, "evt-001");
  } finally {
    cleanup();
  }
});

test("writeTicketAtomically: round-trips through readTicket", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const draft: TicketDraft = {
      preamble: "",
      status: "ready-to-spec",
      body: "# Title\n\nBody content.\n",
      auditEvents: [makeEvent({ to_state: "ready-to-spec" })],
    };
    await writeTicketAtomically(path, draft);
    const parsed = await readTicket(path);
    assert.equal(parsed.status, "ready-to-spec");
    assert.equal(parsed.auditEvents.length, 1);
    assert.match(parsed.body, /Body content/);
  } finally {
    cleanup();
  }
});

test("writeTicketAtomically: produces a consistent Status line and Audit section", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    await writeTicketAtomically(path, {
      preamble: "",
      status: "needs-info",
      body: "# Title\n",
      auditEvents: [makeEvent()],
    });
    const raw = readFileSync(path, "utf8");
    assert.match(raw, /^Status: needs-info/m);
    assert.match(raw, /^## Audit/m);
    // Audit heading should be followed by exactly one event line.
    const afterHeading = raw.split(/^## Audit\s*\n/m)[1] ?? "";
    const eventLines = afterHeading
      .split("\n")
      .filter((line) => line.trim().length > 0);
    assert.equal(eventLines.length, 1);
  } finally {
    cleanup();
  }
});

test("writeTicketAtomically: leaves no .tmp file behind", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    await writeTicketAtomically(path, {
      preamble: "",
      status: "needs-triage",
      body: "# Title\n",
      auditEvents: [],
    });
    assert.ok(!existsSync(`${path}.tmp`), ".tmp file should not remain");
  } finally {
    cleanup();
  }
});

test("writeTicketContentAtomically: writes arbitrary content", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "sub", "01-x.md");
    await writeTicketContentAtomically(path, "Status: needs-triage\n\n## Audit\n");
    const content = readFileSync(path, "utf8");
    assert.equal(content, "Status: needs-triage\n\n## Audit\n");
  } finally {
    cleanup();
  }
});

test("appendAuditEventToTicket: appends to the audit section and keeps Status", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, MINIMAL_TICKET, "utf8");
    await appendAuditEventToTicket(path, makeEvent({ event_id: "evt-002" }));
    const parsed = await readTicket(path);
    assert.equal(parsed.status, "needs-triage");
    assert.equal(parsed.auditEvents.length, 1);
    assert.equal(parsed.auditEvents[0]?.event_id, "evt-002");
  } finally {
    cleanup();
  }
});

test("appendAuditEventToTicket: refuses an invalid audit event", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, MINIMAL_TICKET, "utf8");
    await assert.rejects(
      () => appendAuditEventToTicket(path, { foo: "bar" } as unknown as AuditEvent),
      /invalid audit event/,
    );
  } finally {
    cleanup();
  }
});

test("appendAuditEventToTicket: serializes concurrent writers via flock", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    writeFileSync(path, MINIMAL_TICKET, "utf8");
    const writes = Array.from({ length: 10 }, (_, i) =>
      appendAuditEventToTicket(path, makeEvent({ event_id: `evt-${i}` })),
    );
    await Promise.all(writes);
    const parsed = await readTicket(path);
    assert.equal(parsed.auditEvents.length, 10);
    const ids = parsed.auditEvents.map((e) => e.event_id).sort();
    assert.deepEqual(
      ids,
      Array.from({ length: 10 }, (_, i) => `evt-${i}`).sort(),
    );
  } finally {
    cleanup();
  }
});

test("withTicketLock: runs the function and cleans up the lock file", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    await withTicketLock(path, async () => {
      assert.ok(existsSync(ticketLockPath(path)));
    });
    assert.ok(!existsSync(ticketLockPath(path)));
  } finally {
    cleanup();
  }
});

test("withTicketLock: serializes concurrent critical sections", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const log: number[] = [];
    const promises = [0, 1, 2, 3].map((i) =>
      withTicketLock(path, async () => {
        log.push(i);
        await new Promise((r) => setTimeout(r, 5));
        log.push(i + 100);
      }),
    );
    await Promise.all(promises);
    // Each pair (i, i+100) must be adjacent in the log because of the lock.
    for (let i = 0; i < 4; i += 1) {
      const enterIdx = log.indexOf(i);
      const exitIdx = log.indexOf(i + 100);
      assert.equal(exitIdx, enterIdx + 1, `pair ${i} not adjacent: ${log.join(",")}`);
    }
  } finally {
    cleanup();
  }
});

// QA bug 05 (stale-ticket-lock). When a dispatch is killed, OOM'd, or
// SIGTERM'd mid-flight the in-memory `finally` never runs and a 0-byte
// `<ticket>.md.lock` is left behind. Every later dispatch then waits
// LOCK_TIMEOUT_MS and refuses with `Timed out waiting for ticket lock
// '<path>' after <ms>ms`. The fix writes a `{pid, started_at}` holder
// header into the lock file and reclaims stale locks (dead PID, expired
// timestamp, or no header at all — the residue from a crashed holder)
// before the timeout path.

test("withTicketLock: reclaims a lock whose holder PID is dead (QA bug 05)", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const lockPath = ticketLockPath(path);
    // Simulate the residue of a crashed holder: a stale lock with a
    // dead PID and an old started_at. The next withTicketLock call
    // must reclaim it and proceed without timing out.
    writeFileSync(
      lockPath,
      JSON.stringify({ v: 1, pid: 999_999, started_at: new Date(Date.now() - 60_000).toISOString() }),
      "utf8",
    );
    let ran = false;
    await withTicketLock(path, async () => {
      ran = true;
    });
    assert.equal(ran, true, "the stale lock must be reclaimed so the section runs");
    assert.ok(!existsSync(lockPath), "the lock must be cleaned up after success");
  } finally {
    cleanup();
  }
});

test("withTicketLock: reclaims an empty 0-byte lock left by a crashed pre-header holder (QA bug 05)", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const lockPath = ticketLockPath(path);
    // The exact residue shape the bug report describes — a 0-byte file
    // with no holder header. The fix must reclaim it on the next
    // dispatch without timing out.
    writeFileSync(lockPath, "", "utf8");
    let ran = false;
    await withTicketLock(path, async () => {
      ran = true;
    });
    assert.equal(ran, true, "an empty lock must be reclaimed so the section runs");
    assert.ok(!existsSync(lockPath), "the lock must be cleaned up after success");
  } finally {
    cleanup();
  }
});

test("withTicketLock: reclaims a lock whose started_at exceeds the stale threshold (PID-recycling guard, QA bug 05)", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const lockPath = ticketLockPath(path);
    // Simulate PID recycling: the recorded PID is still alive (the
    // current process), but the lock is hours old. The mtime-stale
    // path must reclaim it.
    writeFileSync(
      lockPath,
      JSON.stringify({ v: 1, pid: process.pid, started_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() }),
      "utf8",
    );
    let ran = false;
    await withTicketLock(path, async () => {
      ran = true;
    });
    assert.equal(ran, true, "a stale-mtime lock must be reclaimed so the section runs");
    assert.ok(!existsSync(lockPath), "the lock must be cleaned up after success");
  } finally {
    cleanup();
  }
});

test("withTicketLock: timeout refusal message includes the manual reclaim command (QA bug 05)", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const lockPath = ticketLockPath(path);
    // Hold the lock from a real in-flight withTicketLock call, then have
    // a second caller contend. The second caller's timeout message must
    // include `rm -f '<lockPath>'` so operators have the reclaim command.
    let release: () => void = () => {};
    const blocker = withTicketLock(path, async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    // Let the blocker acquire the lock first.
    await new Promise((r) => setTimeout(r, 20));
    await assert.rejects(
      () => withTicketLock(path, async () => {}),
      (err: unknown) => {
        if (!(err instanceof Error)) return false;
        return err.message.includes("Timed out waiting for ticket lock") &&
          err.message.includes(`rm -f '${lockPath}'`);
      },
    );
    release();
    await blocker;
    assert.ok(!existsSync(lockPath), "the blocker must clean up its lock on release");
  } finally {
    cleanup();
  }
});

test("parseTicketContent: parses a ticket with body and audit", () => {
  const event = makeEvent();
  const content = `Status: needs-info

# Title

Some body text.

## Audit
${serializeAuditEvent(event)}
`;
  const parsed = parseTicketContent("01-x.md", content);
  assert.equal(parsed.status, "needs-info");
  assert.equal(parsed.auditEvents.length, 1);
  assert.match(parsed.body, /Some body text/);
});

test("round-trip: Status line and body stay consistent across multiple writes (regression)", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const initial = `Status: needs-triage

# Title

Body content.

## Audit
`;
    writeFileSync(path, initial, "utf8");
    const parsed1 = await readTicket(path);
    assert.equal(parsed1.status, "needs-triage");
    assert.equal(parsed1.body, "# Title\n\nBody content.");

    // First write.
    await writeTicketAtomically(path, {
      preamble: parsed1.preamble,
      status: "needs-info",
      body: parsed1.body,
      auditEvents: [makeEvent({ to_state: "needs-info" })],
    });
    const raw1 = readFileSync(path, "utf8");
    const statusCount1 = (raw1.match(/^Status:/gm) ?? []).length;
    assert.equal(statusCount1, 1, "exactly one Status line after first write");

    // Second write — must not duplicate the Status line.
    const parsed2 = await readTicket(path);
    await writeTicketAtomically(path, {
      preamble: parsed2.preamble,
      status: "needs-triage",
      body: parsed2.body,
      auditEvents: [...parsed2.auditEvents, makeEvent({ to_state: "needs-triage" })],
    });
    const raw2 = readFileSync(path, "utf8");
    const statusCount2 = (raw2.match(/^Status:/gm) ?? []).length;
    assert.equal(statusCount2, 1, "exactly one Status line after second write");
    assert.ok(!raw2.includes("Status: needs-triage\n# Title"), "body must not contain a Status line");

    // Third write — idempotency check.
    const parsed3 = await readTicket(path);
    await writeTicketAtomically(path, {
      preamble: parsed3.preamble,
      status: parsed3.status,
      body: parsed3.body,
      auditEvents: parsed3.auditEvents,
    });
    const raw3 = readFileSync(path, "utf8");
    const statusCount3 = (raw3.match(/^Status:/gm) ?? []).length;
    assert.equal(statusCount3, 1, "exactly one Status line after identity write");
  } finally {
    cleanup();
  }
});

// --- ticket 01: ticket-preamble-loss regression tests -------------------
//
// Bug 01: any non-first-line `Status:` causes the first engine write to
// discard everything before `Status:` (the H1 + metadata block). The fix
// preserves the preamble via a `ParsedTicket.preamble` field that
// `serializeTicket` re-emits before `Status:`. The tests below pin the
// round-trip and the cross-write preservation paths.

test("parseTicketContent: canonical-layout ticket exposes preamble field", () => {
  // The parser strips ONLY the immediate blank-line separator (`\n`)
  // preceding `Status:`; the line-ending `\n` of the last metadata line
  // is preserved in the preamble. That keeps parse → serialize
  // round-trip byte-equal: the serializer re-emits the preamble and
  // parts.join('\n') inserts exactly one separator newline, recreating
  // the original blank line.
  const content =
    "# 01: ticket title\n" +
    "\n" +
    "**What to build:** description\n" +
    "**Source:** spec.md\n" +
    "**Severity:** High\n" +
    "\n" +
    "Status: ready-to-spec\n" +
    "\n" +
    "Body content.\n" +
    "\n" +
    "## Audit\n";
  const parsed = parseTicketContent("01-x.md", content);
  assert.equal(
    parsed.preamble,
    "# 01: ticket title\n\n**What to build:** description\n**Source:** spec.md\n**Severity:** High\n",
  );
  assert.equal(parsed.status, "ready-to-spec");
  assert.equal(parsed.body, "Body content.");
  assert.equal(parsed.auditEvents.length, 0);
});

test("parseTicketContent: no-preamble ticket leaves preamble empty", () => {
  const parsed = parseTicketContent(
    "01-x.md",
    "Status: needs-triage\n\nbody\n\n## Audit\n",
  );
  assert.equal(parsed.preamble, "");
});

test("writeTicketAtomically: canonical-layout ticket round-trips byte-equally", async () => {
  // Pin for ticket 01 AC #1: a canonical-layout ticket (`# NN: title` +
  // metadata block, then `Status:`) round-trips through `parseTicket` ->
  // `serializeTicket` with byte-equality apart from the status value.
  // The canonical input omits the trailing newline after `## Audit` to
  // match the serializer's natural output (parts.join('\n') leaves no
  // trailing newline); the test then proves byte-equality holds once the
  // preamble is no longer dropped.
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const canonical =
      "# 01: ticket title\n" +
      "\n" +
      "**What to build:** description\n" +
      "**Source:** spec.md\n" +
      "**Severity:** High\n" +
      "\n" +
      "Status: needs-triage\n" +
      "\n" +
      "Body content.\n" +
      "\n" +
      "## Audit";
    writeFileSync(path, canonical, "utf8");
    const parsed1 = await readTicket(path);

    // Identity write — no state change.
    await writeTicketAtomically(path, {
      preamble: parsed1.preamble,
      status: parsed1.status,
      body: parsed1.body,
      auditEvents: parsed1.auditEvents,
    });
    const raw1 = readFileSync(path, "utf8");
    assert.equal(raw1, canonical, "byte-equality after identity round-trip with preamble");
  } finally {
    cleanup();
  }
});

test("writeTicketAtomically: state change preserves preamble + body + Status", async () => {
  // Pin for ticket 01 AC #4: the `**Source:**` pointer survives the first
  // engine write. Also covers AC #2-#3 (REJECTED/FAILED path: any write
  // through the canonical primitives preserves the preamble so a refused
  // dispatch that still appends a rejection audit event leaves the title,
  // metadata, and original status line intact).
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const initial =
      "# 01: x\n" +
      "\n" +
      "**Source:** spec.md\n" +
      "**Parent:** .scratch/qa/bug-reports/x.md\n" +
      "\n" +
      "Status: needs-triage\n" +
      "\n" +
      "Body.\n" +
      "\n" +
      "## Audit\n";
    writeFileSync(path, initial, "utf8");
    const parsed = await readTicket(path);
    await writeTicketAtomically(path, {
      preamble: parsed.preamble,
      status: "ready-to-spec",
      body: parsed.body,
      auditEvents: [
        ...parsed.auditEvents,
        makeEvent({ to_state: "ready-to-spec" }),
      ],
    });
    const raw = readFileSync(path, "utf8");
    assert.match(
      raw,
      /^# 01: x\n\n\*\*Source:\*\* spec\.md\n\*\*Parent:\*\* \.scratch\/qa\/bug-reports\/x\.md\n\nStatus: ready-to-spec\n/,
    );
    assert.ok(after_has_only_one_status(raw), "exactly one Status line");
    assert.ok(after_body_preserved(raw, "Body."), "body preserved");
    // Audit line added.
    assert.ok(raw.includes("\n## Audit\n"), "## Audit section present");
  } finally {
    cleanup();
  }
});

test("appendAuditEventToTicket: preserves preamble across dispatch-rejection audit", async () => {
  // Pin for ticket 01 AC #2: a dispatch that appends a rejection audit
  // event does not destroy the file's H1 / metadata block.
  const dir = makeTempDir();
  try {
    const path = join(dir, "01-x.md");
    const initial =
      "# 01: x\n" +
      "\n" +
      "**Source:** spec.md\n" +
      "**Parent:** bug-reports/x.md\n" +
      "\n" +
      "Status: needs-triage\n" +
      "\n" +
      "Body.\n" +
      "\n" +
      "## Audit\n";
    writeFileSync(path, initial, "utf8");
    await appendAuditEventToTicket(path, makeEvent({ to_state: "needs-triage" }));
    const after = readFileSync(path, "utf8");
    assert.ok(
      after.includes(
        "# 01: x\n\n**Source:** spec.md\n**Parent:** bug-reports/x.md\n\n",
      ),
      "preamble bytes preserved across rejection audit-event append",
    );
    assert.match(after, /^Status: needs-triage\n/m);
    assert.equal((after.match(/^Status:/gm) ?? []).length, 1, "exactly one Status line");
    assert.ok(after.includes("Body."), "body preserved");
  } finally {
    cleanup();
  }
});

function after_has_only_one_status(raw: string): boolean {
  return (raw.match(/^Status:/gm) ?? []).length === 1;
}

function after_body_preserved(raw: string, bodyText: string): boolean {
  return raw.includes(bodyText);
}

test("parseTicketContent: tolerates no trailing newline after audit heading", () => {
  const event = makeEvent();
  const content = `Status: needs-info\n# Title\n\n## Audit\n${serializeAuditEvent(event)}`;
  const parsed = parseTicketContent("01-x.md", content);
  assert.equal(parsed.auditEvents.length, 1);
});

test("parseTicketContent: parses ticket without an ## Audit section", () => {
  const content = "Status: needs-triage\n\n# Title\n";
  const parsed = parseTicketContent("01-x.md", content);
  assert.equal(parsed.status, "needs-triage");
  assert.equal(parsed.auditEvents.length, 0);
});

test("readTicket: rejects a missing file", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "missing.md");
    await assert.rejects(() => readTicket(path));
  } finally {
    cleanup();
  }
});

test("writeTicketAtomically: creates parent directories", async () => {
  const dir = makeTempDir();
  try {
    const path = join(dir, "deep", "nested", "01-x.md");
    await writeTicketAtomically(path, {
      preamble: "",
      status: "needs-triage",
      body: "# Title\n",
      auditEvents: [],
    });
    assert.ok(existsSync(path));
  } finally {
    cleanup();
  }
});

// Sanity check: ensure mkdirSync behavior in case the test runner needs it.
test("mkdirSync helper: produces a usable temp directory", () => {
  const dir = makeTempDir();
  try {
    mkdirSync(dir, { recursive: true });
    assert.ok(existsSync(dir));
  } finally {
    cleanup();
  }
});

// extractSourcePath (ADR-0018): extracts the Source: pointer from a
// ticket body. Triage may read the parent spec via this field; refine's
// source-pointer-lift reads the same path.

test("extractSourcePath: returns the path from a plain Source: line", () => {
  const body = [
    "# 03: Add OAuth provider field",
    "",
    "**What to build:** Add a provider dropdown to user settings.",
    "**Source:** .scratch/auth-redesign/spec.md",
    "**Blocked by:** None",
    "",
    "Status: needs-triage",
    "",
    "- [ ] AC 1",
    "",
    "## Audit",
  ].join("\n");
  assert.equal(extractSourcePath(body), ".scratch/auth-redesign/spec.md");
});

test("extractSourcePath: accepts the bolded Source: form", () => {
  const body = [
    "**What to build:** ...",
    "**Source:** .scratch/auth-redesign/spec.md",
    "**Blocked by:** ...",
    "",
    "Status: needs-triage",
    "",
    "## Audit",
  ].join("\n");
  assert.equal(extractSourcePath(body), ".scratch/auth-redesign/spec.md");
});

test("extractSourcePath: returns null when no Source: line is present", () => {
  const body = [
    "# 04: Add CSV export",
    "",
    "**What to build:** A button on the orders dashboard.",
    "**Blocked by:** None",
    "",
    "Status: needs-triage",
    "",
    "## Spec",
    "",
    "### Problem Statement",
    "TBD.",
    "",
    "## Audit",
  ].join("\n");
  assert.equal(extractSourcePath(body), null);
});

test("extractSourcePath: trims whitespace around the path", () => {
  const body = [
    "**Source:**   .scratch/foo/spec.md   ",
    "",
    "Status: needs-triage",
  ].join("\n");
  assert.equal(extractSourcePath(body), ".scratch/foo/spec.md");
});

// extractResearchProvenance (ADR-0018 augmentation): extracts the Research:
// provenance field from a ticket body. Mirrors the changelog provenance
// format: "context7=N queries, web_search=N queries, anchors=N".
test("extractResearchProvenance: returns the string from a plain Research: line", () => {
  const body = [
    "# 03: Add OAuth provider field",
    "",
    "**What to build:** Add a provider dropdown.",
    "**Research:** context7=3 queries, web_search=0 queries, anchors=2",
    "**Blocked by:** None",
    "",
    "Status: needs-triage",
    "",
    "## Audit",
  ].join("\n");
  assert.equal(
    extractResearchProvenance(body),
    "context7=3 queries, web_search=0 queries, anchors=2",
  );
});

test("extractResearchProvenance: accepts the bolded form", () => {
  const body = [
    "**Research:** context7=1 queries, web_search=1 queries, anchors=3",
    "",
    "Status: needs-triage",
  ].join("\n");
  assert.equal(
    extractResearchProvenance(body),
    "context7=1 queries, web_search=1 queries, anchors=3",
  );
});

test("extractResearchProvenance: returns null when no Research: line is present", () => {
  const body = [
    "# 04: Add CSV export",
    "",
    "**Blocked by:** None",
    "",
    "Status: needs-triage",
    "",
    "## Audit",
  ].join("\n");
  assert.equal(extractResearchProvenance(body), null);
});

// extractResolvedLibraries (ADR-0018 augmentation): extracts the Resolved
// Libraries: field and parses each entry as name@version (context7_id).
test("extractResolvedLibraries: parses multiple libraries", () => {
  const body = [
    "**Resolved Libraries:** tanstack-query@5.0.0 (/tanstack/query), zod@3.23.8 (/zod/zod)",
    "",
    "Status: needs-triage",
  ].join("\n");
  const libs = extractResolvedLibraries(body);
  assert.equal(libs.length, 2);
  assert.equal(libs[0]!.name, "tanstack-query");
  assert.equal(libs[0]!.version, "5.0.0");
  assert.equal(libs[0]!.context7_id, "/tanstack/query");
  assert.equal(libs[1]!.name, "zod");
  assert.equal(libs[1]!.version, "3.23.8");
  assert.equal(libs[1]!.context7_id, "/zod/zod");
});

test("extractResolvedLibraries: parses single library", () => {
  const body = [
    "**Resolved Libraries:** acme-lib@1.2.0 (/acme)",
    "",
    "Status: needs-triage",
  ].join("\n");
  const libs = extractResolvedLibraries(body);
  assert.equal(libs.length, 1);
  assert.equal(libs[0]!.name, "acme-lib");
  assert.equal(libs[0]!.version, "1.2.0");
  assert.equal(libs[0]!.context7_id, "/acme");
});

test("extractResolvedLibraries: returns empty array when no field present", () => {
  const body = [
    "# 05: Simple ticket",
    "",
    "Status: needs-triage",
  ].join("\n");
  assert.deepEqual(extractResolvedLibraries(body), []);
});

test("extractResolvedLibraries: accepts bolded form", () => {
  const body = [
    "**Resolved Libraries:** react@18.2.0 (/react)",
    "",
    "Status: needs-triage",
  ].join("\n");
  const libs = extractResolvedLibraries(body);
  assert.equal(libs.length, 1);
  assert.equal(libs[0]!.name, "react");
});
// renderResearchProvenanceField: renders **Research:** field into ticket body
test("renderResearchProvenanceField: inserts Research line when absent", () => {
  const body = "# 03: Title\n\n**What to build:** stuff\n\nStatus: needs-triage";
  const { newBody } = renderResearchProvenanceField({
    researchProvenance: "context7=3 queries, web_search=0 queries, anchors=2",
    existingBody: body,
  });
  assert.ok(newBody.includes("**Research:** context7=3 queries, web_search=0 queries, anchors=2"));
});

test("renderResearchProvenanceField: replaces existing Research line", () => {
  const body = "# 03: Title\n\n**Research:** old value\n\nStatus: needs-triage";
  const { newBody } = renderResearchProvenanceField({
    researchProvenance: "context7=5 queries, web_search=1 queries, anchors=3",
    existingBody: body,
  });
  assert.ok(!newBody.includes("old value"));
  assert.ok(newBody.includes("context7=5 queries, web_search=1 queries, anchors=3"));
});

test("renderResearchProvenanceField: removes Research line when null", () => {
  const body = "# 03: Title\n\n**Research:** old value\n\nStatus: needs-triage";
  const { newBody } = renderResearchProvenanceField({
    researchProvenance: null,
    existingBody: body,
  });
  assert.ok(!newBody.includes("**Research:**"));
});

// renderResolvedLibrariesField: renders **Resolved Libraries:** field into ticket body
test("renderResolvedLibrariesField: inserts Resolved Libraries line when absent", () => {
  const body = "# 03: Title\n\n**What to build:** stuff\n\nStatus: needs-triage";
  const libraries = [{ name: "tanstack-query", version: "5.0.0", context7_id: "/tanstack/query" }];
  const { newBody } = renderResolvedLibrariesField({ resolvedLibraries: libraries, existingBody: body });
  assert.ok(newBody.includes("**Resolved Libraries:** tanstack-query@5.0.0 (/tanstack/query)"));
});

test("renderResolvedLibrariesField: replaces existing Resolved Libraries line", () => {
  const body = "# 03: Title\n\n**Resolved Libraries:** old-lib@1.0.0 (/old)\n\nStatus: needs-triage";
  const libraries = [{ name: "new-lib", version: "2.0.0", context7_id: "/new" }];
  const { newBody } = renderResolvedLibrariesField({ resolvedLibraries: libraries, existingBody: body });
  assert.ok(!newBody.includes("old-lib"));
  assert.ok(newBody.includes("new-lib@2.0.0 (/new)"));
});

test("renderResolvedLibrariesField: removes Resolved Libraries line when empty", () => {
  const body = "# 03: Title\n\n**Resolved Libraries:** old-lib@1.0.0 (/old)\n\nStatus: needs-triage";
  const { newBody } = renderResolvedLibrariesField({ resolvedLibraries: [], existingBody: body });
  assert.ok(!newBody.includes("**Resolved Libraries:**"));
});

// extractResolvedLibrariesFromSpec: extracts from spec.md External Dependencies section
test("extractResolvedLibrariesFromSpec: parses libraries from spec.md", () => {
  const spec = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test

## External Dependencies

- tanstack-query@5.0.0 (/tanstack/query): Query library for data fetching
- zod@3.23.8 (/zod/zod): Runtime type checking

## Problem Statement

TBD
`;
  const libs = extractResolvedLibrariesFromSpec(spec);
  assert.equal(libs.length, 2);
  assert.equal(libs[0]!.name, "tanstack-query");
  assert.equal(libs[0]!.version, "5.0.0");
  assert.equal(libs[1]!.name, "zod");
  assert.equal(libs[1]!.version, "3.23.8");
});

test("extractResolvedLibrariesFromSpec: returns empty when no section", () => {
  const spec = `---
spec_version: "1.0.0"
---

# Test

## Problem Statement
TBD
`;
  assert.deepEqual(extractResolvedLibrariesFromSpec(spec), []);
});

// computeResearchProvenanceUpdate: I/O wrapper
test("computeResearchProvenanceUpdate: writes to the preamble, not the body (Bug 03)", () => {
  const spec = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test

## Problem Statement
TBD

## Changelog

### [1.0.0] 2026-10-03

**Summary:** Initial spec written.
**Affected sections:** problem_statement.
**Research:** context7=3 queries, web_search=0 queries, anchors=2.
**Trigger:** T06 initial spec.
`;
  const ticket = {
    filePath: ".scratch/test/issues/01-test.md",
    status: "ready-to-spec",
    preamble: "# 01: Test\n\n**Source:** .scratch/test/spec.md",
    body: "Status: needs-triage\n\n## Audit",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  } as any;
  const result = computeResearchProvenanceUpdate({
    ticket,
    specContent: spec,
    operationId: "op-001",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  if (result.ok) {
    // Bug 03 fix: the line lands in the preamble (after `**Source:**`),
    // and the body is untouched.
    assert.ok(result.newPreamble.includes("**Research:** context7=3 queries, web_search=0 queries, anchors=2"));
    assert.equal(result.newPreamble.includes("Status: needs-triage"), false);
    assert.equal(result.newPreamble.includes("## Audit"), false);
    // No duplicate appended to the body.
    assert.equal(result.newPreamble === ticket.preamble, false);
  }
});

// computeResolvedLibrariesUpdate: I/O wrapper
test("computeResolvedLibrariesUpdate: writes to the preamble, not the body (Bug 03)", () => {
  const spec = `---
spec_version: "1.0.0"
acceptance_criteria_version: "1.0.0"
---

# Test

## External Dependencies

- tanstack-query@5.0.0 (/tanstack/query): Query library for data fetching

## Problem Statement
TBD
`;
  const ticket = {
    filePath: ".scratch/test/issues/01-test.md",
    status: "ready-to-spec",
    preamble: "# 01: Test\n\n**Source:** .scratch/test/spec.md",
    body: "Status: needs-triage\n\n## Audit",
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  } as any;
  const result = computeResolvedLibrariesUpdate({
    ticket,
    specContent: spec,
    operationId: "op-001",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  if (result.ok) {
    assert.ok(result.newPreamble.includes("**Resolved Libraries:** tanstack-query@5.0.0 (/tanstack/query)"));
    assert.equal(result.newPreamble.includes("Status: needs-triage"), false);
  }
});

// extractApplicableAdrs: parses **Applicable ADRs:** from ticket body
test("extractApplicableAdrs: returns adrs from a valid line", () => {
  const body = [
    "**Applicable ADRs:** ADR-0016, ADR-0017, ADR-0018",
    "",
    "Status: needs-triage",
  ].join("\n");
  const result = extractApplicableAdrs(body);
  assert.deepEqual(result, { adrs: ["ADR-0016", "ADR-0017", "ADR-0018"] });
});

test("extractApplicableAdrs: returns null when absent", () => {
  const body = [
    "# 01: Test",
    "",
    "Status: needs-triage",
  ].join("\n");
  assert.equal(extractApplicableAdrs(body), null);
});

// renderApplicableAdrsField
test("renderApplicableAdrsField: inserts Applicable ADRs line when absent", () => {
  const body = [
    "# 01: Test",
    "",
    "**What to build:** stuff",
    "",
    "Status: needs-triage",
  ].join("\n");
  const { newBody } = renderApplicableAdrsField({
    applicableAdrs: ["ADR-0016", "ADR-0017"],
    existingBody: body,
  });
  assert.ok(newBody.includes("**Applicable ADRs:** ADR-0016, ADR-0017"));
});

test("renderApplicableAdrsField: replaces existing line", () => {
  const body = [
    "# 01: Test",
    "",
    "**Applicable ADRs:** ADR-0016",
    "",
    "Status: needs-triage",
  ].join("\n");
  const { newBody } = renderApplicableAdrsField({
    applicableAdrs: ["ADR-0017", "ADR-0018"],
    existingBody: body,
  });
  assert.ok(!newBody.includes("ADR-0016"));
  assert.ok(newBody.includes("ADR-0017, ADR-0018"));
});

test("renderApplicableAdrsField: removes line when empty", () => {
  const body = [
    "# 01: Test",
    "",
    "**Applicable ADRs:** ADR-0016",
    "",
    "Status: needs-triage",
  ].join("\n");
  const { newBody } = renderApplicableAdrsField({
    applicableAdrs: [],
    existingBody: body,
  });
  assert.ok(!newBody.includes("**Applicable ADRs:**"));
});

// computeApplicableAdrsUpdate
test("computeApplicableAdrsUpdate: renders from audit trail narrowing event", () => {
  const ticket = {
    filePath: ".scratch/test/issues/01-test.md",
    status: "ready-to-spec",
    preamble: [
      "# 01: Test",
      "",
      "**What to build:** stuff",
    ].join("\n"),
    body: "- [ ] AC1: stuff",
    auditEvents: [
      {
        event_type: "note",
        reason: "applicable-adrs narrow",
        notes: [{ action: "applicable_adrs", adrs: ["ADR-0016", "ADR-0017"] }],
      } as any,
    ],
    evidenceSha: null,
    evidenceRecordedAt: null,
  } as any;
  const result = computeApplicableAdrsUpdate({
    ticket,
    operationId: "op-001",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  if (result.ok) {
    assert.ok(result.newPreamble.includes("**Applicable ADRs:** ADR-0016, ADR-0017"));
  }
});

test("computeApplicableAdrsUpdate: rewrites the preamble field, never the body", () => {
  // The `**Applicable ADRs:**` line lives in the preamble metadata block
  // (before `Status:`), alongside `**Source:**` / `**Research:**`. The render
  // must replace it there and must not append a duplicate line to the body.
  const ticket = {
    filePath: ".scratch/test/issues/01-test.md",
    status: "ready-to-spec",
    preamble: [
      "# 01: Test",
      "",
      "**Source:** .scratch/test/spec.md",
      "**Applicable ADRs:** ADR-0001, ADR-0018, ADR-0020",
    ].join("\n"),
    body: "- [ ] AC1: stuff",
    auditEvents: [
      {
        event_type: "note",
        reason: "applicable-adrs narrow",
        notes: [{ action: "applicable_adrs", adrs: ["ADR-0016", "ADR-0017"] }],
      } as any,
    ],
    evidenceSha: null,
    evidenceRecordedAt: null,
  } as any;
  const result = computeApplicableAdrsUpdate({
    ticket,
    operationId: "op-001",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  if (result.ok) {
    assert.ok(
      result.newPreamble.includes("**Applicable ADRs:** ADR-0016, ADR-0017"),
      "the preamble field must carry the narrowed set",
    );
    assert.ok(
      !result.newPreamble.includes("ADR-0001, ADR-0018, ADR-0020"),
      "the old set must be replaced",
    );
  }
});

test("computeApplicableAdrsUpdate: no-op when no narrowing event", () => {
  const ticket = {
    filePath: ".scratch/test/issues/01-test.md",
    status: "ready-to-spec",
    preamble: "# 01: Test",
    body: [
      "# 01: Test",
      "",
      "Status: needs-triage",
    ].join("\n"),
    auditEvents: [],
    evidenceSha: null,
    evidenceRecordedAt: null,
  } as any;
  const result = computeApplicableAdrsUpdate({
    ticket,
    operationId: "op-001",
    transitionId: "T06",
  });
  assert.ok(result.ok);
  if (result.ok) {
    assert.equal(result.newPreamble, ticket.preamble);
    assert.equal(result.changed, false);
  }
});

test("ticket-file: activeChecklistItems reads the body's active criteria", () => {
  // A ticket with no criterion has nothing to implement against and
  // nothing to verify against. The 2026-10-20 sweep's ticket 05 (FR-3,
  // static assets) shipped with an empty checklist — the spec had no
  // criterion for that requirement — and the verify role invented one
  // ("FR-3") to verify against. The engine refuses such a ticket at the
  // implement dispatch, and this is the reader it uses.
  const withItems = `Status: ready-to-implement

# 03: FR-1 — the CLI

- [ ] AC-1: CLI add creates a todo.
- [ ] AC-2: CLI list prints nothing.

## Audit
`;
  assert.deepEqual(activeChecklistItems(withItems), [
    "- [ ] AC-1: CLI add creates a todo.",
    "- [ ] AC-2: CLI list prints nothing.",
  ]);

  const empty = `Status: ready-to-implement

# 05: FR-3 — static assets

**What to build:** Express serves static assets.

## Audit
`;
  assert.deepEqual(activeChecklistItems(empty), []);
});

test("ticket-file: activeChecklistItems does not count dropped criteria", () => {
  // A dropped criterion lives in the `### Dropped` subsection, after the
  // heading. The active list is everything before it.
  const body = `Status: ready-to-implement

- [ ] AC-1: still active.

### Dropped

- [ ] AC-2: dropped. _(dropped)_

## Audit
`;
  const active = activeChecklistItems(body);
  assert.equal(active.length, 1);
  assert.match(active[0]!, /AC-1/);
});
