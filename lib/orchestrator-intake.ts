export type TrackerKind = "local" | "github" | "gitlab" | "other";

import { posix as pathPosix } from "node:path";
import type { AuditEvent } from "./audit-log.ts";

export type IntakeClassification =
  | { kind: "refusal"; reason: string }
  | { kind: "ready"; case: "B" | "D" };

export type MirrorPathResolution = {
  mirrorPath: string;
  candidateDir: string;
};

export function parseTrackerKind(doc: string): TrackerKind {
  const firstLine = (doc.split("\n", 1)[0] ?? "").trim();
  return firstLine === "# Issue tracker: Local Markdown" ? "local" : "other";
}

export function parsePRsFlag(doc: string): boolean | null {
  const match = /\*\*\s*PRs as a request surface:\s*(yes|no)\s*\.\*\*/i.exec(
    doc,
  );
  if (!match) return null;
  return match[1]?.toLowerCase() === "yes";
}

export function isWayfinderTicket(body: string): boolean {
  const HEAD = 5;
  const allLines = body.split("\n");
  const headLines = allLines.slice(0, HEAD);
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
  if (hasOrphanAuditEvents(body)) {
    return { kind: "refusal", reason: "intake.audit_heading_missing" };
  }
  const lines = body.split("\n");
  const auditHeadingIndex = lines.findIndex((l) =>
    /^##\s+Audit\s*$/.test(l.trim()),
  );
  if (auditHeadingIndex < 0) {
    if (isWayfinderTicket(body)) {
      return { kind: "refusal", reason: "intake.not_a_dsf_ticket" };
    }
    return { kind: "ready", case: "D" };
  }
  const hasEvent = lines.slice(auditHeadingIndex + 1).some((l) => {
    const t = l.trim();
    if (!t.startsWith("{")) return false;
    try {
      const obj = JSON.parse(t) as Record<string, unknown>;
      return (
        typeof obj.event_id === "string" &&
        typeof obj.event_type === "string" &&
        typeof obj.actor_type === "string" &&
        typeof obj.timestamp === "string"
      );
    } catch {
      return false;
    }
  });
  if (hasEvent) {
    return { kind: "refusal", reason: "intake.already_in_flight" };
  }
  return { kind: "ready", case: "B" };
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
    actor_id: "dsf-orchestrator",
    operation_id: "",
    reason: `intake normalized: ${opts.kind} (${opts.sourceIdentity})`,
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
    const lines = body.split("\n");
    const idx = lines.findIndex((l) => l.trim().length > 0);
    normalized = lines
      .map((l, i) => (i === idx ? "Status: needs-triage" : l))
      .join("\n");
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
