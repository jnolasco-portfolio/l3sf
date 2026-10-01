import {
  open,
  readFile,
  rename,
  unlink,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { dirname } from "node:path";

import {
  parseAuditLog,
  serializeAuditEvent,
  validateAuditEvent,
  type AuditEvent,
} from "./audit-log.ts";
import {
  isTicketState,
  type TicketState,
} from "./state-machine.ts";
import {
  parseFrontmatter,
  validateFrontmatter,
  type TicketFrontmatter,
} from "./ticket-frontmatter.ts";

// The Status line comes in two forms. The runtime serializer
// (`serializeTicket`) writes the plain `Status: <state>`. The upstream
// `close` skill writes the bolded `**Status:** <state>`, because
// `docs/agents/triage-labels.md` mandates that form. Both must parse — the
// bolded form is what every ticket closed through the upstream skills
// carries, and refusing it breaks `resume`, `answer-gate`, `pending`, and
// `dispatch` against those tickets.
//
// The alternation is strict on purpose: a partially-bolded line
// (`Status:**` / `**Status:`) is not one of the two supported forms, so it
// is not a Status line at all and the file is rejected. A lenient `\*?\*?`
// would silently accept it and then fail later on the state value.
//
// The bolded form is transitional: `serializeTicket` emits the plain form,
// so the first runtime write normalizes a bolded ticket to plain. Nothing
// is lost in that transition.
const STATUS_LINE_PATTERN = /^(?:\*\*Status:\*\*|Status:)\s*([^\r\n]*?)\s*$/m;
const AUDIT_HEADING_PATTERN = /^##\s+Audit\s*$/m;

export interface ParsedTicket {
  filePath: string;
  status: TicketState;
  body: string;
  auditEvents: AuditEvent[];
  // Phase 2: frontmatter fields for blocked state and stale-evidence tracking
  evidenceSha: string | null;
  evidenceRecordedAt: string | null;
}

export interface TicketDraft {
  status: TicketState;
  body: string;
  auditEvents: AuditEvent[];
  // Phase 2: frontmatter fields
  evidenceSha?: string | null;
  evidenceRecordedAt?: string | null;
}

export class TicketParseError extends Error {
  readonly issues: ReadonlyArray<{ message: string }>;
  constructor(message: string, issues: ReadonlyArray<{ message: string }> = []) {
    super(message);
    this.name = "TicketParseError";
    this.issues = issues;
  }
}

function splitTicketSections(
  content: string,
): { body: string; auditSection: string } {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  const statusEnd =
    statusMatch !== null && statusMatch.index !== undefined
      ? statusMatch.index + statusMatch[0].length
      : 0;

  const auditMatch = AUDIT_HEADING_PATTERN.exec(content);
  const bodyEnd =
    auditMatch !== null && auditMatch.index !== undefined
      ? auditMatch.index
      : content.length;

  // Skip blank lines immediately after the Status line so the body never
  // re-includes the original Status: line on round-trip.
  let bodyStart = statusEnd;
  while (bodyStart < bodyEnd) {
    const ch = content[bodyStart];
    if (ch === "\n" || ch === "\r") {
      bodyStart += 1;
    } else {
      break;
    }
  }

  // Trim trailing whitespace (including trailing newlines) from the body so
  // the serializer can reliably insert its own section separators.
  let trimmedEnd = bodyEnd;
  while (trimmedEnd > bodyStart) {
    const ch = content[trimmedEnd - 1];
    if (ch === "\n" || ch === "\r" || ch === " " || ch === "\t") {
      trimmedEnd -= 1;
    } else {
      break;
    }
  }

  const body = content.slice(bodyStart, trimmedEnd);

  let auditSection = "";
  if (auditMatch !== null && auditMatch.index !== undefined) {
    const after = content.slice(auditMatch.index + auditMatch[0].length);
    const newlineMatch = /^(\r?\n)/.exec(after);
    const auditStart = newlineMatch !== null ? newlineMatch[0].length : 0;
    auditSection = after.slice(auditStart);
  }

  return { body, auditSection };
}

export async function readTicket(filePath: string): Promise<ParsedTicket> {
  const content = await readFile(filePath, "utf8");
  return parseTicketContent(filePath, content);
}

export function parseTicketContent(
  filePath: string,
  content: string,
): ParsedTicket {
  const statusMatch = STATUS_LINE_PATTERN.exec(content);
  if (statusMatch === null || statusMatch[1] === undefined) {
    throw new TicketParseError(
      `ticket file '${filePath}' has no 'Status:' line near the top`,
    );
  }
  const statusValue = statusMatch[1].trim();
  if (!isTicketState(statusValue)) {
    throw new TicketParseError(
      `ticket file '${filePath}' has an unknown status value '${statusValue}'`,
    );
  }

  // Parse frontmatter for Phase 2 fields
  let evidenceSha: string | null = null;
  let evidenceRecordedAt: string | null = null;
  try {
    const fm = parseFrontmatter(content);
    // `parseFrontmatter` normalizes missing keys to `null`, but the interface
    // still permits `undefined`; coalesce defensively to keep the slot narrow.
    evidenceSha = fm.evidence_sha ?? null;
    evidenceRecordedAt = fm.evidence_recorded_at ?? null;
  } catch {
    // Ignore frontmatter parse errors; use defaults
  }

  const { body, auditSection } = splitTicketSections(content);
  const parsed = parseAuditLog(auditSection);
  if (!parsed.ok) {
    throw new TicketParseError(
      `ticket file '${filePath}' has a malformed '## Audit' section`,
      parsed.issues,
    );
  }

  return {
    filePath,
    status: statusValue,
    body,
    auditEvents: parsed.events,
    evidenceSha,
    evidenceRecordedAt,
  };
}

function serializeTicket(draft: TicketDraft): string {
  const parts: string[] = [`Status: ${draft.status}`, ""];
  if (draft.body.length > 0) {
    parts.push(draft.body);
    parts.push("");
  }
  parts.push("## Audit");
  if (draft.auditEvents.length > 0) {
    parts.push(draft.auditEvents.map(serializeAuditEvent).join("\n"));
    parts.push("");
  }
  return parts.join("\n");
}
export async function writeTicketAtomically(
  filePath: string,
  draft: TicketDraft,
): Promise<void> {
  const serialized = serializeTicket(draft);
  await writeTicketContentAtomically(filePath, serialized);
}

export async function writeTicketContentAtomically(
  filePath: string,
  content: string,
): Promise<void> {
  const tmpPath = `${filePath}.tmp`;
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  await writeFile(tmpPath, content, "utf8");
  await rename(tmpPath, filePath);
}

// Exclusive-create a ticket's first mirror. `writeTicketContentAtomically`
// unconditionally overwrites its target via `rename`, so it is wrong for a
// brand-new ticket whose NN was allocated by a TOCTOU-prone read
// (`listTicketsInFeature` + `+1`): two concurrent intakes could pick the same
// NN and the second `rename` would silently replace the first's ticket (its
// audit events lost) — and a new ticket has no `flock` yet, so ADR-0003's
// per-ticket lock cannot serialize them. `open(..., "wx")` is the same
// atomic-create primitive the per-ticket lock uses (ADR-0003): the second
// writer fails with EEXIST instead of overwriting. Callers must not use this
// for updating an existing ticket — the atomic `.tmp` + `rename` path above is
// for writes into an already-locked ticket.
export async function writeTicketContentExclusive(
  filePath: string,
  content: string,
): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const handle = await open(filePath, "wx");
  try {
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
}

export function ticketLockPath(filePath: string): string {
  return `${filePath}.lock`;
}

const LOCK_RETRY_BASE_MS = 10;
const LOCK_TIMEOUT_MS = 5_000;

// Per-ticket serialization (ADR-0003). Node.js has no portable binding for the
// POSIX `flock(2)` syscall, so we implement the same mutex semantics via an
// O_EXCL lockfile: `open(path, "wx")` atomically creates the file or fails
// with EEXIST, and we retry with a small jitter until the lock is acquired.
// Each critical section holds the lock for the entire read-modify-write, and
// the ticket is rewritten atomically via `writeFile(.tmp) + rename` so the
// `Status:` line and `## Audit` section stay consistent.
export async function withTicketLock<T>(
  filePath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const lockPath = ticketLockPath(filePath);
  await mkdir(dirname(lockPath), { recursive: true });
  const start = Date.now();
  let handle: import("node:fs/promises").FileHandle | null = null;
  while (true) {
    try {
      handle = await open(lockPath, "wx");
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw err;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(
          `Timed out waiting for ticket lock '${lockPath}' after ${LOCK_TIMEOUT_MS}ms`,
        );
      }
      const sleep = LOCK_RETRY_BASE_MS + Math.floor(Math.random() * 10);
      await new Promise((r) => setTimeout(r, sleep));
    }
  }
  try {
    return await fn();
  } finally {
    await handle.close();
    try {
      await unlink(lockPath);
    } catch {
      // best-effort cleanup
    }
  }
}

export async function appendAuditEventToTicket(
  filePath: string,
  event: AuditEvent,
): Promise<ParsedTicket> {
  if (!validateAuditEvent(event)) {
    throw new Error("refusing to append an invalid audit event");
  }
  return withTicketLock(filePath, async () => {
    const current = await readTicket(filePath);
    const draft: TicketDraft = {
      status: current.status,
      body: current.body,
      auditEvents: [...current.auditEvents, event],
      evidenceSha: current.evidenceSha,
      evidenceRecordedAt: current.evidenceRecordedAt,
    };
    await writeTicketAtomically(filePath, draft);
    return { ...current, auditEvents: draft.auditEvents };
  });
}

// Same body as `appendAuditEventToTicket` minus the `withTicketLock`
// acquisition. The dispatch verb holds the per-ticket `flock` for the
// entire dispatch lifecycle (CLI ticket 03: "acquires the per-ticket flock
// before reading and writing; releases on exit, success or failure"), so
// the lock-acquiring variant would deadlock against itself. The `_Locked`
// suffix is the same convention Node.js uses for "expects lock held"
// primitives — callers must be inside a `withTicketLock` callback.
export async function appendAuditEventToTicketLocked(
  filePath: string,
  event: AuditEvent,
): Promise<ParsedTicket> {
  if (!validateAuditEvent(event)) {
    throw new Error("refusing to append an invalid audit event");
  }
  const current = await readTicket(filePath);
  const draft: TicketDraft = {
    status: current.status,
    body: current.body,
    auditEvents: [...current.auditEvents, event],
    evidenceSha: current.evidenceSha,
    evidenceRecordedAt: current.evidenceRecordedAt,
  };
  await writeTicketAtomically(filePath, draft);
  return { ...current, auditEvents: draft.auditEvents };
}