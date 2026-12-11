import { posix as pathPosix } from "node:path";
import { parseTicketContent, STATUS_LINE_PATTERN } from "./ticket-file.ts";
import type { AuditEvent } from "./audit-log.ts";
import type { TrackerKind } from "./tracker-config.ts";

export type IntakeClassification =
  | { kind: "refusal"; reason: string }
  | { kind: "ready"; case: "B" | "D" };

export type MirrorPathResolution = {
  mirrorPath: string;
  candidateDir: string;
};

export function isWayfinderTicket(body: string): boolean {
  const WAYFINDER_HEAD_LINES = 5;
  const allLines = body.split("\n");
  const headLines = allLines.slice(0, WAYFINDER_HEAD_LINES);
  const hasType = allLines.some((l) => /^Type:\s*\S/.test(l));
  const hasClaimStatus = allLines.some((l) =>
    /^Status:\s*(claimed|resolved)\s*$/.test(l),
  );
  const hasBlockedByNearTop = headLines.some((l) =>
    /^Blocked by:\s*\S/.test(l),
  );
  return hasType && hasClaimStatus && hasBlockedByNearTop;
}

export function hasOrphanAuditEvents(body: string): boolean {
  const lines = body.split("\n");
  const hasAuditHeading = lines.some((l) => /^##\s+Audit\s*$/.test(l));
  if (hasAuditHeading) return false;

  const trimmedBody = body.trim();
  if (trimmedBody.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmedBody) as Record<string, unknown>;
      if (isAuditEventShape(obj)) return true;
    } catch {
      // not a single-document JSON value; fall through to line scan
    }
  }

  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!trimmed.startsWith("{")) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (isAuditEventShape(obj)) return true;
    } catch {
      // not parseable as JSON, keep scanning
    }
  }
  return false;
}

function isAuditEventShape(obj: unknown): boolean {
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return false;
  }
  const r = obj as Record<string, unknown>;
  return (
    typeof r.event_id === "string" &&
    typeof r.event_type === "string" &&
    typeof r.actor_type === "string" &&
    typeof r.timestamp === "string"
  );
}

export function classifyIntake(body: string): IntakeClassification {
  // `intake.audit_heading_missing` and `intake.already_in_flight` are the two
  // recorded refusals (the runtime appends a `rejection` event and therefore
  // must be able to parse the body as a L3SF ticket). The body is guaranteed
  // parseable only when `parseTicketContent` succeeds; any audit-bearing body
  // that fails that check (no `Status:` line, a non-L3SF `Status:` value, or a
  // malformed `## Audit` section) is not a L3SF ticket and refuses with
  // `intake.not_a_l3sf_ticket` — the runtime's only silent-skip.
  const lines = body.split("\n");
  const auditHeadingIndex = lines.findIndex((l) =>
    /^##\s+Audit\s*$/.test(l.trim()),
  );
  const parseableL3sfTicket = isParseableL3sfTicket(body);

  if (auditHeadingIndex < 0) {
    if (isWayfinderTicket(body)) {
      return { kind: "refusal", reason: "intake.not_a_l3sf_ticket" };
    }
    if (hasOrphanAuditEvents(body)) {
      if (parseableL3sfTicket) {
        return { kind: "refusal", reason: "intake.audit_heading_missing" };
      }
      return { kind: "refusal", reason: "intake.not_a_l3sf_ticket" };
    }
    return { kind: "ready", case: "D" };
  }

  const hasEvent = lines.slice(auditHeadingIndex + 1).some((l) => {
    const t = l.trim();
    if (!t.startsWith("{")) return false;
    try {
      return isAuditEventShape(JSON.parse(t) as Record<string, unknown>);
    } catch {
      return false;
    }
  });
  if (hasEvent) {
    if (parseableL3sfTicket) {
      return { kind: "refusal", reason: "intake.already_in_flight" };
    }
    return { kind: "refusal", reason: "intake.not_a_l3sf_ticket" };
  }
  return { kind: "ready", case: "B" };
}

function isParseableL3sfTicket(content: string): boolean {
  try {
    parseTicketContent("<intake>", content);
    return true;
  } catch {
    return false;
  }
}

export function intakeAuditEvent(opts: {
  kind: TrackerKind;
  ticketId: string;
  sourceIdentity: string;
}): AuditEvent {
  return {
    event_id: crypto.randomUUID(),
    ticket_id: opts.ticketId,
    event_type: "note",
    transition_id: "",
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "",
    reason: `intake normalized: ${opts.kind} (${opts.sourceIdentity})`,
    evidence_refs: [{ artifact_id: opts.sourceIdentity }],
    timestamp: new Date().toISOString(),
  };
}

export function intakeRefusalEvent(opts: {
  kind: TrackerKind;
  ticketId: string;
  sourceIdentity: string;
  reason: string;
}): AuditEvent {
  return {
    event_id: crypto.randomUUID(),
    ticket_id: opts.ticketId,
    event_type: "rejection",
    transition_id: "",
    from_state: "",
    to_state: "",
    actor_type: "orchestrator",
    actor_id: "l3sf-orchestrator",
    operation_id: "",
    reason: `intake refusal: ${opts.reason} (${opts.kind}, ${opts.sourceIdentity})`,
    evidence_refs: [{ artifact_id: opts.sourceIdentity }],
    timestamp: new Date().toISOString(),
  };
}

export function resolveMirrorPath(opts: {
  kind: TrackerKind;
  identity: string;
  featureSlug: string;
  nextNN: string;
  title?: string;
}): MirrorPathResolution {
  if (opts.kind === "local") {
    return {
      mirrorPath: opts.identity,
      candidateDir: pathPosix.dirname(opts.identity),
    };
  }
  if (opts.kind === "github" || opts.kind === "gitlab") {
    if (!opts.title) {
      throw new Error(
        `resolveMirrorPath: kind '${opts.kind}' requires a title for slug derivation`,
      );
    }
    const slug =
      opts.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "untitled";
    const mirrorDir = `.scratch/${opts.featureSlug}/mirrors`;
    const mirrorPath = `${mirrorDir}/${opts.nextNN}-${slug}.md`;
    return { mirrorPath, candidateDir: mirrorDir };
  }
  throw new Error(`resolveMirrorPath: kind '${opts.kind}' not yet supported`);
}

export type IntakeOutcome =
  | { kind: "ready"; case: "B" | "D"; mirrorPath: string }
  | { kind: "refusal"; reason: string };

export type IntakeDependencies = {
  fetch: () => Promise<{ body: string; sourceIdentity: string }>;
  writeMirror: (path: string, content: string) => Promise<void>;
  appendAudit: (path: string, event: AuditEvent) => Promise<void>;
};

export type IntakeOptions = IntakeDependencies & {
  featureSlug: string;
  identity: string;
  kind: TrackerKind;
};

export async function intake(opts: IntakeOptions): Promise<IntakeOutcome> {
  const { body, sourceIdentity } = await opts.fetch();
  const classification = classifyIntake(body);
  if (classification.kind === "refusal") {
    return { kind: "refusal", reason: classification.reason };
  }

  let normalized: string;
  if (classification.case === "B") {
    // Rewrite an existing Status line in place, or prepend one when the
    // body has none. Never overwrite the first non-blank line — that
    // clobbers the H1 on canonical-layout tickets and leaves a duplicate
    // Status line in the body (QA bug intake-h1-clobber).
    const lines = body.split("\n");
    const statusIdx = lines.findIndex((l) => STATUS_LINE_PATTERN.test(l));
    if (statusIdx >= 0) {
      normalized = lines
        .map((l, i) => (i === statusIdx ? "Status: needs-triage" : l))
        .join("\n");
    } else {
      let b = body;
      if (!b.endsWith("\n")) b += "\n";
      normalized = `Status: needs-triage\n\n${b}`;
    }
  } else {
    let b = body;
    if (b.startsWith("---")) {
      const end = b.indexOf("\n---", 3);
      if (end >= 0) b = b.slice(end + 4).trimStart();
    }
    if (!b.endsWith("\n")) b += "\n";
    normalized = `Status: needs-triage\n\n${b}## Audit\n`;
  }

  const mirrorPath = opts.identity;

  await opts.writeMirror(mirrorPath, normalized);
  await opts.appendAudit(
    mirrorPath,
    intakeAuditEvent({
      kind: opts.kind,
      ticketId: mirrorPath,
      sourceIdentity,
    }),
  );

  return {
    kind: "ready",
    case: classification.case,
    mirrorPath,
  };
}
