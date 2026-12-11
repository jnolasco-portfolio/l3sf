export const AUDIT_EVENT_TYPES = [
  "transition",
  "rejection",
  "note",
  // ADR-0025: emitted by the l3sf policy verb when it writes or clears a
  // ticket's Policy: field. The reason carries the directive, scope, and
  // resulting policy; evidence_refs carry the matching ticket ids.
  "policy_write",
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

export const ACTOR_TYPES = [
  "orchestrator",
  "agent",
  "human",
  "system",
] as const;

export type ActorType = (typeof ACTOR_TYPES)[number];

export interface AuditEvidenceRef {
  artifact_id: string;
}

export interface AuditEvent {
  event_id: string;
  ticket_id: string;
  event_type: AuditEventType;
  transition_id: string;
  from_state: string;
  to_state: string;
  actor_type: ActorType;
  actor_id: string;
  operation_id: string;
  reason: string;
  evidence_refs: AuditEvidenceRef[];
  timestamp: string;
  // The model that produced the dispatch. Optional, so an event written
  // before this change still parses, and a dispatch that ran against a
  // cassette records no model at all. The route is more than a model id —
  // the same checkpoint at a different quantization, or with a different
  // reasoning budget, is a different measurement — but the id is what the
  // engine can record without asking the server.
  model?: string;
}

/**
 * Canonical `ticket_id` for audit events: the workspace-relative ticket path,
 * anchored at the `.scratch/` segment.
 *
 * Before this (QA r3, Bug 06) two writers produced two shapes for the same
 * ticket. The dispatch verb recorded the issue index's `relativePath`
 * (`.scratch/<feature>/issues/<NN>-<slug>.md`) while the note and answer-gate
 * writers recorded whichever path they were handed, which was absolute
 * (`/home/.../.scratch/<feature>/issues/<NN>-<slug>.md`). Consumers joining on
 * `ticket_id` saw one logical ticket split across two ids.
 *
 * Deriving the id from the path itself makes every writer agree without
 * threading a workspace root through each call site. Paths that do not contain
 * a `.scratch/` segment are returned unchanged (with separators normalized to
 * `/`), so this is a safe identity for non-ticket paths.
 */
export function canonicalTicketId(filePath: string): string {
  const normalized = filePath.replaceAll("\\", "/");
  const marker = ".scratch/";
  const index = normalized.indexOf(marker);
  return index === -1 ? normalized : normalized.slice(index);
}

export interface ParseIssue {
  lineNumber: number;
  line: string;
  message: string;
}

export type ParseResult =
  | { ok: true; events: AuditEvent[] }
  | { ok: false; issues: ParseIssue[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isStringOrEmpty(v: unknown): v is string {
  return typeof v === "string";
}

function isEvidenceRef(v: unknown): v is AuditEvidenceRef {
  return (
    isObject(v) && isNonEmptyString(v["artifact_id"])
  );
}

export function validateAuditEvent(input: unknown): input is AuditEvent {
  if (!isObject(input)) return false;
  if (!isNonEmptyString(input["event_id"])) return false;
  if (!isNonEmptyString(input["ticket_id"])) return false;
  if (
    typeof input["event_type"] !== "string" ||
    !(AUDIT_EVENT_TYPES as readonly string[]).includes(input["event_type"])
  ) {
    return false;
  }
  if (!isStringOrEmpty(input["transition_id"])) return false;
  if (!isStringOrEmpty(input["from_state"])) return false;
  if (!isStringOrEmpty(input["to_state"])) return false;
  if (
    typeof input["actor_type"] !== "string" ||
    !(ACTOR_TYPES as readonly string[]).includes(input["actor_type"])
  ) {
    return false;
  }
  if (!isNonEmptyString(input["actor_id"])) return false;
  if (!isStringOrEmpty(input["operation_id"])) return false;
  if (!isStringOrEmpty(input["reason"])) return false;
  if (!Array.isArray(input["evidence_refs"])) return false;
  if (!input["evidence_refs"].every(isEvidenceRef)) return false;
  if (!isNonEmptyString(input["timestamp"])) return false;
  if (
    input["model"] !== undefined &&
    !isNonEmptyString(input["model"])
  ) {
    return false;
  }
  return true;
}

export function parseAuditLog(content: string): ParseResult {
  const lines = content.split(/\r?\n/);
  const events: AuditEvent[] = [];
  const issues: ParseIssue[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      issues.push({ lineNumber: i + 1, line: trimmed, message });
      continue;
    }
    if (!validateAuditEvent(parsed)) {
      issues.push({
        lineNumber: i + 1,
        line: trimmed,
        message: "line did not match the audit event schema",
      });
      continue;
    }
    events.push(parsed);
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, events };
}

export function serializeAuditEvent(event: AuditEvent): string {
  return JSON.stringify(event);
}

export function formatAuditSection(events: readonly AuditEvent[]): string {
  if (events.length === 0) {
    return "";
  }
  return `${events.map(serializeAuditEvent).join("\n")}\n`;
}

export function appendAuditEvent(
  section: string,
  event: AuditEvent,
): string {
  const serialized = serializeAuditEvent(event);
  if (section.length === 0) {
    return `${serialized}\n`;
  }
  const trimmed = section.endsWith("\n") ? section : `${section}\n`;
  return `${trimmed}${serialized}\n`;
}